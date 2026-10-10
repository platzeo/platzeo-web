import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { revokedSessions, users, userRestaurants } from "@/lib/db/schema";
import { createHmac, randomUUID, timingSafeEqual } from "crypto";
import { asc, eq, lt, sql } from "drizzle-orm";
import { clientIp, isClientAddressKnown } from "@/lib/security";
import { loginAttemptLimit, rateLimitDb, rememberLoginAddress } from "@/lib/api-rate-limit";
import { STAFF_LOGIN_SCOPE, requestLoginAddressConfirmation } from "@/lib/login-address";
import { COOKIE_DOMAIN, COOKIE_SECURE } from "@/lib/cookie-scope";
import { personName } from "@/lib/events/actor";
import { recordEvent } from "@/lib/events/record";
import { consumeLoginCode, consumeLoginTicket, markEmailVerified } from "@/lib/sign-in-links";
import { googleSignInEnabled, rememberGoogleIdentity } from "@/lib/google-signup";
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
      sessionVersion: number;
    };
  }

  interface User {
    id: string;
    email: string;
    role: string;
    firstName: string;
    lastName: string;
    restaurantId: string | null;
    sessionVersion: number;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id: string;
    role: string;
    firstName: string;
    lastName: string;
    restaurantId: string | null;
    sessionVersion?: number;
    /** Id of this one session; a logout revokes it (table revoked_sessions). */
    sid?: string;
    freshUntil?: number;
  }
}

const JWT_FRESHNESS_MS = 5 * 60 * 1000;

/** How long a browser session lasts without being used, in seconds. */
const SESSION_MAX_AGE_S = 30 * 24 * 60 * 60;

/**
 * What the session carries, and what it does not:
 *
 *  - `role` is the ACCOUNT role. It only decides which area a page belongs to
 *    (proxy.ts: /platform or /admin). It is not the role inside a restaurant.
 *  - `restaurantId` is the oldest membership, kept for old clients. The active
 *    restaurant and the permissions in it are resolved per request in
 *    lib/permissions (authorize()), never from this token.
 *  - `sessionVersion` ties the session to the password it was created with.
 */
/**
 * Proof that a session-version update comes from this server. A browser can
 * call next-auth's `update()` with any payload; without the proof such a
 * payload is ignored, so a session that was ended by a password change
 * cannot bring itself back.
 */
function sessionVersionProof(userId: string, version: number): string | null {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) return null;
  return createHmac("sha256", secret).update(`session-version:${userId}:${version}`).digest("hex");
}

function provenSessionVersion(userId: string, payload: unknown): number | null {
  if (!payload || typeof payload !== "object") return null;
  const { sessionVersion, sessionVersionProof: proof } = payload as {
    sessionVersion?: unknown;
    sessionVersionProof?: unknown;
  };
  if (typeof sessionVersion !== "number" || typeof proof !== "string") return null;
  const expected = sessionVersionProof(userId, sessionVersion);
  if (!expected) return null;
  const a = Buffer.from(proof);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b) ? sessionVersion : null;
}

type SessionState = {
  role: string;
  firstName: string;
  lastName: string;
  sessionVersion: number;
  revoked: boolean;
};

/**
 * What the database says about a session: the account's current role, name
 * and session version, and whether this session was logged out. null: the
 * account is gone. "unknown": the database could not be asked.
 */
async function sessionState(userId: string, sid: string): Promise<SessionState | null | "unknown"> {
  const account = {
    role: users.role,
    firstName: users.firstName,
    lastName: users.lastName,
    sessionVersion: users.sessionVersion,
  };
  try {
    const [row] = await db
      .select({
        ...account,
        revoked: sql<boolean>`exists (select 1 from ${revokedSessions} where ${revokedSessions.sid} = ${sid})`,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return row ?? null;
  } catch (err) {
    console.error("[auth] session check failed:", err);
  }
  // Without the table (the build runs before migration 0053) the account is
  // still checked, so a password change keeps ending sessions.
  try {
    const [row] = await db.select(account).from(users).where(eq(users.id, userId)).limit(1);
    return row ? { ...row, revoked: false } : null;
  } catch {
    return "unknown";
  }
}

/**
 * Logout: remember the session's id as revoked for as long as a copy of its
 * token could still be valid. A session from before ids existed has none;
 * for it every session of the account ends, as after a password change.
 */
async function endSession(token: { id?: string; sid?: string } | null | undefined): Promise<void> {
  if (!token?.id) return;
  // Event streams that are open for this person end now. They carry no
  // session id, so all of the person's streams are closed; those of another
  // browser reconnect at once and are authorised again (finding MA-18: a
  // stream kept delivering events for up to 15 minutes after the logout).
  await recordEvent(
    { user: { id: token.id } },
    {
      action: "auth.login",
      audit: false,
      realtime: false,
      restaurantId: null,
      reauthorize: { userId: token.id },
    },
  );
  try {
    if (typeof token.sid === "string" && token.sid.length > 0 && token.sid.length <= 64) {
      await db
        .insert(revokedSessions)
        .values({
          sid: token.sid,
          userId: token.id,
          expiresAt: new Date(Date.now() + SESSION_MAX_AGE_S * 1000),
        })
        .onConflictDoNothing();
      // Rows nobody can need any more. Logouts are rare enough to do this here.
      await db.delete(revokedSessions).where(lt(revokedSessions.expiresAt, new Date()));
    } else {
      await db
        .update(users)
        .set({ sessionVersion: sql`${users.sessionVersion} + 1` })
        .where(eq(users.id, token.id));
    }
  } catch (err) {
    console.error("[auth] could not end the session on the server:", err);
  }
}

async function defaultRestaurantId(userId: string): Promise<string | null> {
  const [assignment] = await db
    .select({ restaurantId: userRestaurants.restaurantId })
    .from(userRestaurants)
    .where(eq(userRestaurants.userId, userId))
    .orderBy(asc(userRestaurants.createdAt), asc(userRestaurants.restaurantId))
    .limit(1);
  return assignment?.restaurantId ?? null;
}

/**
 * Thrown by `authorize` when a login is refused by the rate limit, whether
 * or not the password was right. The login page reads the code and tells the
 * person to wait; without it the refusal looks like a wrong password. The
 * limits are counted before the account is looked up, so the code says
 * nothing about whether the address has an account.
 */
class TooManyLoginAttempts extends CredentialsSignin {
  constructor(retryAfterSeconds: number) {
    super();
    // Ends up in the redirect URL: `?error=CredentialsSignin&code=rate_limited_<minutes>`.
    this.code = `rate_limited_${Math.max(1, Math.ceil(retryAfterSeconds / 60))}`;
  }
}

/**
 * Thrown by `authorize` when the account's login ceiling is reached and the
 * request comes from a client address the account has not signed in from:
 * the same answer for a right and a wrong password, and for an address
 * without an account. With the right password a confirmation link went to
 * the account (lib/login-address.ts); the login page says so conditionally.
 */
class ConfirmLoginByMail extends CredentialsSignin {
  constructor() {
    super();
    this.code = "confirm_by_mail";
  }
}

type AccountRow = typeof users.$inferSelect;

/**
 * Everything a successful sign-in does, whichever way it came (password,
 * ticket, login code, Google): note the time, write the audit entry and
 * build what the session carries.
 */
async function signedInAs(user: AccountRow) {
  // Best-effort: record the login so admins can see account activity.
  db.update(users)
    .set({ lastLoginAt: new Date() })
    .where(eq(users.id, user.id))
    .catch((err) => console.error("[auth] lastLoginAt update failed:", err));

  await recordEvent(
    {
      user: {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
      },
    },
    {
      action: "auth.login",
      restaurantId: null,
      organisationId: user.orgId,
      entity: { type: "user", id: user.id, label: personName(user) },
    },
  );

  return {
    id: user.id,
    email: user.email,
    role: user.role,
    firstName: user.firstName,
    lastName: user.lastName,
    restaurantId: await defaultRestaurantId(user.id),
    sessionVersion: user.sessionVersion,
  };
}

async function accountByEmail(email: string): Promise<AccountRow | null> {
  const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  return user ?? null;
}

async function accountById(id: string): Promise<AccountRow | null> {
  const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return user ?? null;
}

/**
 * A password hash nobody knows the password of, made once per process. A
 * held-up login for an address without an account is compared against it, so
 * it takes as long as one for an account.
 */
let decoyHash: Promise<string> | null = null;
function decoyPasswordHash(): Promise<string> {
  decoyHash ??= bcrypt.hash(randomUUID(), 12);
  return decoyHash;
}

export const { handlers, signIn, signOut, auth, unstable_update } = NextAuth({
  // A wrong password or a limit that was reached is an everyday answer, not
  // a fault: one line in the log, without the stack the library prints for
  // every error (117 of them in one afternoon, finding MA-23). Everything
  // else keeps its stack.
  logger: {
    error(error) {
      if (error instanceof CredentialsSignin) {
        console.warn(`[auth] sign-in refused (${error.code ?? "credentials"})`);
        return;
      }
      console.error(`[auth][error] ${error.name}: ${error.message}`);
      const cause = (error as { cause?: { err?: unknown } }).cause?.err;
      console.error(cause instanceof Error ? (cause.stack ?? cause.message) : (error.stack ?? ""));
    },
  },
  pages: {
    signIn: "/login",
    // An unknown login route or a broken callback ends on our own login
    // page, not on the library's English error page.
    error: "/login",
  },
  cookies: {
    sessionToken: {
      name: COOKIE_SECURE ? "__Secure-authjs.session-token" : "authjs.session-token",
      options: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: COOKIE_SECURE,
        domain: COOKIE_DOMAIN,
      },
    },
  },
  session: {
    strategy: "jwt",
    maxAge: SESSION_MAX_AGE_S,
  },
  providers: [
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials, request) {
        if (!credentials?.email || !credentials?.password) return null;

        const email = (credentials.email as string).trim().toLowerCase();
        const password = credentials.password as string;

        // Throttle guessing. Counted in Postgres, so it holds across
        // restarts and processes. Three limits:
        //  - the address the request comes from, whatever account it tries
        //    (one address trying many accounts);
        //  - this account from this address (guessing one password), tight;
        //  - this account from anywhere, loose, and fed by each address only
        //    up to a tenth of it (`loginAttemptLimit`). Before, every
        //    refused attempt of one address still counted against the
        //    account, so a hundred wrong passwords from anywhere locked the
        //    owner out for an hour, and could be repeated every hour (VG-02).
        //    When this ceiling is reached, an address the account signed in
        //    from before still gets in, and any other address is asked to
        //    confirm by mail, whatever its password (V2M-D2).
        //
        // The two limits per address only apply when the address names one
        // client. Without a proxy in front (development, the test server)
        // every request arrives from loopback; counting those together
        // would let one person's typos lock everybody on the machine out.
        const ip = request ? clientIp(request) : "unknown";
        const rlIp = isClientAddressKnown(ip)
          ? await rateLimitDb(`login:ip:${ip}`, 30, 15 * 60_000)
          : { ok: true, retryAfter: 0 };
        if (!rlIp.ok) throw new TooManyLoginAttempts(rlIp.retryAfter);
        const attempt = await loginAttemptLimit(STAFF_LOGIN_SCOPE, email, ip, {
          perAddress: [10, 15 * 60_000],
          ceiling: [100, 60 * 60_000],
          share: 10,
        });
        if (attempt.state === "wait") throw new TooManyLoginAttempts(attempt.retryAfter);
        // Held up: the password is still checked, but the answer is the same
        // whatever comes out.
        const heldUp = attempt.state === "confirm";

        const [user] = await db
          .select()
          .from(users)
          .where(eq(users.email, email))
          .limit(1);

        if (!user) {
          // Compare against a decoy in both cases, so that an address without
          // an account takes as long to refuse as one with (S2LO-3).
          await bcrypt.compare(password, await decoyPasswordHash());
          if (!heldUp) return null;
          throw new ConfirmLoginByMail();
        }

        const passwordMatch = await bcrypt.compare(password, user.passwordHash);
        if (!passwordMatch) {
          // A wrong password for an existing account goes to the audit log, at
          // most five entries per account and hour so an attack cannot flood
          // it. Not awaited: a known and an unknown address answer equally
          // fast. Neither the password nor the address typed is stored.
          // Counted in the database like every other limit, so a restart or
          // a second server process does not start the count again.
          void rateLimitDb(`audit-login-failed:${user.id}`, 5, 3_600_000)
            .then((limit) => {
              if (!limit.ok) return;
              return recordEvent(
                { unknown: true },
                {
                  action: "auth.login_failed",
                  restaurantId: null,
                  organisationId: user.orgId,
                  entity: { type: "user", id: user.id, label: personName(user) },
                  summary: "Anmeldung fehlgeschlagen: falsches Passwort",
                },
              );
            })
            .catch((err) => console.error("[auth] could not record a failed sign-in:", err));
          if (heldUp) throw new ConfirmLoginByMail();
          return null;
        }

        if (heldUp) {
          // The right password from an address the account does not know,
          // while the account is under a flood of attempts: the link in the
          // mail makes this address known, then the login goes through. Not
          // awaited, so the answer is as fast as for a wrong password.
          void requestLoginAddressConfirmation(user, ip).catch((err) =>
            console.error("[auth] could not send a login confirmation:", err),
          );
          throw new ConfirmLoginByMail();
        }
        // From here on this address is known for the account for 90 days.
        await rememberLoginAddress(STAFF_LOGIN_SCOPE, email, ip);
        return signedInAs(user);
      },
    }),
    // One sign-in right after the person set a password on a page that
    // checked a link from their mailbox (lib/sign-in-links.ts). Saves typing
    // the same password into the login form a few seconds later.
    Credentials({
      id: "ticket",
      name: "ticket",
      credentials: { ticket: { type: "text" } },
      async authorize(credentials, request) {
        const ticket = typeof credentials?.ticket === "string" ? credentials.ticket : "";
        if (!ticket) return null;
        const ip = request ? clientIp(request) : "unknown";
        if (isClientAddressKnown(ip)) {
          const limit = await rateLimitDb(`login-ticket:ip:${ip}`, 30, 15 * 60_000);
          if (!limit.ok) throw new TooManyLoginAttempts(limit.retryAfter);
        }
        const userId = await consumeLoginTicket(ticket);
        const user = userId ? await accountById(userId) : null;
        if (!user) return null;
        await rememberLoginAddress(STAFF_LOGIN_SCOPE, user.email, ip);
        return signedInAs(user);
      },
    }),
    // "Code per E-Mail": six digits from POST /api/auth/login-code. Five
    // tries per address in ten minutes, then the person waits; a code
    // lives ten minutes, so guessing one of a million is hopeless.
    Credentials({
      id: "email-code",
      name: "email-code",
      credentials: { email: { type: "email" }, code: { type: "text" } },
      async authorize(credentials, request) {
        const email = typeof credentials?.email === "string" ? credentials.email.trim().toLowerCase() : "";
        const code = typeof credentials?.code === "string" ? credentials.code.replace(/\s+/g, "") : "";
        if (!email || !code) return null;
        const ip = request ? clientIp(request) : "unknown";
        if (isClientAddressKnown(ip)) {
          const rlIp = await rateLimitDb(`login-code:try:ip:${ip}`, 30, 15 * 60_000);
          if (!rlIp.ok) throw new TooManyLoginAttempts(rlIp.retryAfter);
        }
        const rl = await rateLimitDb(`login-code:try:${email}`, 5, 10 * 60_000);
        if (!rl.ok) throw new TooManyLoginAttempts(rl.retryAfter);
        const user = await accountByEmail(email);
        if (!user || !(await consumeLoginCode(user.id, code))) return null;
        // The code came to the mailbox: the address is confirmed, and this
        // network is known for the account from now on.
        await markEmailVerified(user.id);
        await rememberLoginAddress(STAFF_LOGIN_SCOPE, email, ip);
        return signedInAs(user);
      },
    }),
    // Only an account that exists signs in with Google, matched by the
    // address Google confirmed. An unknown address goes on to /signup.
    ...(googleSignInEnabled() ? [Google] : []),
  ],
  callbacks: {
    async signIn({ account, profile }) {
      if (account?.provider !== "google") return true;
      const email = typeof profile?.email === "string" ? profile.email.trim().toLowerCase() : "";
      if (!email || profile?.email_verified !== true) return "/login?error=GoogleUnverified";
      const user = await accountByEmail(email);
      if (!user) {
        await rememberGoogleIdentity({
          email,
          firstName: typeof profile.given_name === "string" ? profile.given_name : "",
          lastName: typeof profile.family_name === "string" ? profile.family_name : "",
        });
        return "/signup?google=1";
      }
      await markEmailVerified(user.id);
      return true;
    },
    async jwt({ token, user, account, trigger, session }) {
      if (user && account?.provider === "google") {
        // `user` is Google's idea of the person; the session is our account.
        const own = user.email ? await accountByEmail(user.email.toLowerCase()) : null;
        if (!own) return null;
        user = await signedInAs(own);
      }
      if (user) {
        // Sign-in.
        token.id = user.id!;
        token.role = user.role;
        token.firstName = user.firstName;
        token.lastName = user.lastName;
        token.restaurantId = user.restaurantId;
        token.sessionVersion = user.sessionVersion;
        token.sid = randomUUID();
        token.freshUntil = Date.now() + JWT_FRESHNESS_MS;
        return token;
      }

      // A cookie with nobody behind it. Returning null deletes it.
      if (!token.id) return null;

      // The signed-in person just changed their own password: this session
      // moves on to the new version, all the others are left behind.
      const proven = trigger === "update" ? provenSessionVersion(token.id, session) : null;
      if (proven !== null) token.sessionVersion = proven;

      // Sessions from before logouts were recorded carry no id yet. They get
      // one the first time a page request passes proxy.ts, which stores the
      // token again.
      if (!token.sid) token.sid = randomUUID();

      // Checked on every request, so a logout, a password change or a deleted
      // account ends the session at once, for pages (proxy.ts) and API calls
      // alike. One indexed read.
      const state = await sessionState(token.id, token.sid);
      // The database did not answer: decide nothing. Every route needs the
      // database itself, and deleting everybody's cookie over a hiccup would
      // sign the whole team out.
      if (state === "unknown") return token;
      if (
        state === null ||
        state.revoked ||
        state.sessionVersion !== (token.sessionVersion ?? 0)
      ) {
        return null;
      }
      // Role and name follow the account, so a changed role applies at once.
      token.role = state.role;
      token.firstName = state.firstName;
      token.lastName = state.lastName;
      if (!token.freshUntil || token.freshUntil < Date.now()) {
        token.restaurantId = await defaultRestaurantId(token.id);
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
      session.user.sessionVersion = token.sessionVersion ?? 0;
      return session;
    },
  },
  events: {
    async signOut(message) {
      // End this session on the server. Deleting the cookie alone left every
      // copy of it valid until it expired.
      await endSession("token" in message ? message.token : null);

      // Forget the chosen restaurant and any platform entry, so the next
      // person on this browser starts from their own default.
      try {
        const { cookies } = await import("next/headers");
        const cookieStore = await cookies();
        // Match the domain/path used when setting them (see
        // lib/permissions/selection.ts), or the domain-scoped production
        // cookies are not cleared.
        for (const name of [
          "platzeo_restaurant",
          "platzeo_entry",
          "platform_restaurant_override",
        ]) {
          cookieStore.delete({
            name,
            path: "/",
            domain: COOKIE_DOMAIN,
          });
        }
      } catch {
        // Called from contexts without cookie access (e.g. on the edge at
        // sign-in time) - ignore and rely on natural cookie expiry.
      }
    },
  },
});

/**
 * After a person changed their OWN password: move the session of this request
 * on to the new version, so they stay signed in here while every other
 * session of the account ends. Call it from the route that made the change.
 */
export async function keepCurrentSession(userId: string, sessionVersion: number): Promise<void> {
  const proof = sessionVersionProof(userId, sessionVersion);
  if (!proof) return;
  try {
    await unstable_update({ sessionVersion, sessionVersionProof: proof } as never);
  } catch (err) {
    // Not fatal: the person signs in again with the new password.
    console.error("[auth] could not carry the session over a password change:", err);
  }
}
