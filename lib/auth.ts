import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { users, userRestaurants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { rateLimit } from "@/lib/security";
// Type-only import so "next-auth/jwt" is part of the program and the JWT
// augmentation below is applied (augmentations alone do not load a module).
import type {} from "next-auth/jwt";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      email: string;
      role: string;
      firstName: string;
      lastName: string;
      restaurantId: string | null;
    };
  }

  interface User {
    id: string;
    email: string;
    role: string;
    firstName: string;
    lastName: string;
    restaurantId: string | null;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id: string;
    role: string;
    firstName: string;
    lastName: string;
    restaurantId: string | null;
    freshUntil?: number;
  }
}

const JWT_FRESHNESS_MS = 5 * 60 * 1000;

const isProduction = process.env.NODE_ENV === "production";

export const { handlers, signIn, signOut, auth } = NextAuth({
  pages: {
    signIn: "/login",
  },
  cookies: {
    sessionToken: {
      name: isProduction ? "__Secure-authjs.session-token" : "authjs.session-token",
      options: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: isProduction,
        domain: isProduction ? ".platzeo.de" : undefined,
      },
    },
  },
  session: {
    strategy: "jwt",
  },
  providers: [
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null;

        const email = (credentials.email as string).trim().toLowerCase();
        const password = credentials.password as string;

        // Per-account throttle to blunt credential-stuffing. We cannot see the
        // client IP reliably from inside authorize(), so key on the email -
        // which is what attackers would pivot on anyway.
        const rl = rateLimit(`login:${email}`, 10, 60_000);
        if (!rl.ok) return null;

        const [user] = await db
          .select()
          .from(users)
          .where(eq(users.email, email))
          .limit(1);

        if (!user) return null;

        const passwordMatch = await bcrypt.compare(password, user.passwordHash);
        if (!passwordMatch) return null;

        // Best-effort: record the login so admins can see account activity.
        db.update(users)
          .set({ lastLoginAt: new Date() })
          .where(eq(users.id, user.id))
          .catch((err) => console.error("[auth] lastLoginAt update failed:", err));

        // Get the user's first restaurant assignment
        const [assignment] = await db
          .select()
          .from(userRestaurants)
          .where(eq(userRestaurants.userId, user.id))
          .limit(1);

        return {
          id: user.id,
          email: user.email,
          role: user.role,
          firstName: user.firstName,
          lastName: user.lastName,
          restaurantId: assignment?.restaurantId ?? null,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id!;
        token.role = user.role;
        token.firstName = user.firstName;
        token.lastName = user.lastName;
        token.restaurantId = user.restaurantId;
        token.freshUntil = Date.now() + JWT_FRESHNESS_MS;
      } else if (
        token.id &&
        (!token.freshUntil || token.freshUntil < Date.now())
      ) {
        // Re-sync role/restaurantId from the DB periodically so a revoked
        // admin cannot keep operating as one until the JWT naturally expires.
        const [fresh] = await db
          .select({
            id: users.id,
            role: users.role,
            firstName: users.firstName,
            lastName: users.lastName,
          })
          .from(users)
          .where(eq(users.id, token.id))
          .limit(1);
        if (!fresh) return {} as typeof token;
        token.role = fresh.role;
        token.firstName = fresh.firstName;
        token.lastName = fresh.lastName;
        const [assignment] = await db
          .select({ restaurantId: userRestaurants.restaurantId })
          .from(userRestaurants)
          .where(eq(userRestaurants.userId, token.id))
          .limit(1);
        token.restaurantId = assignment?.restaurantId ?? null;
        token.freshUntil = Date.now() + JWT_FRESHNESS_MS;
      }
      return token;
    },
    async session({ session, token }) {
      session.user.id = token.id;
      session.user.role = token.role;
      session.user.firstName = token.firstName;
      session.user.lastName = token.lastName;
      session.user.restaurantId = token.restaurantId;
      return session;
    },
  },
  events: {
    async signOut() {
      // Ensure an impersonating platform admin does not leave a lingering
      // restaurant override behind when they sign out.
      try {
        const { cookies } = await import("next/headers");
        const cookieStore = await cookies();
        // Match the domain/path used when setting it (see the impersonate
        // route), or the domain-scoped prod cookie won't be cleared.
        cookieStore.delete({
          name: "platform_restaurant_override",
          path: "/",
          domain: isProduction ? ".platzeo.de" : undefined,
        });
      } catch {
        // Called from contexts without cookie access (e.g. on the edge at
        // sign-in time) - ignore and rely on natural cookie expiry.
      }
    },
  },
});
