import { type NextRequest } from "next/server";
import { cookies } from "next/headers";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { guestAccounts } from "@/lib/db/schema";
import {
  GUEST_SESSION_COOKIE,
  createGuestSession,
  findOrCreateGuestAccount,
  guestCookieOptions,
  issueMagicLinkToken,
} from "@/lib/guest-auth";
import { sendGuestMagicLinkEmail } from "@/lib/email";

const signupSchema = z.object({
  email: z.string().email(),
  firstName: z.string().trim().min(1),
  lastName: z.string().trim().min(1),
  phone: z.string().trim().optional(),
  password: z.string().min(8).optional(),
});

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = signupSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "validation_failed" },
      { status: 400 },
    );
  }

  const data = parsed.data;
  const email = data.email.trim().toLowerCase();

  // If an account with this email already exists AND has a password,
  // refuse to create one silently - tell the caller to log in instead.
  const [existing] = await db
    .select({ id: guestAccounts.id, passwordHash: guestAccounts.passwordHash })
    .from(guestAccounts)
    .where(eq(guestAccounts.email, email))
    .limit(1);

  if (existing?.passwordHash) {
    return Response.json({ error: "email_taken" }, { status: 409 });
  }

  const { id: accountId } = await findOrCreateGuestAccount({
    email,
    firstName: data.firstName,
    lastName: data.lastName,
    phone: data.phone,
  });

  // Backfill name/phone if the account already existed (magic-link-only flow)
  // and attach a password hash if provided.
  const patch: {
    firstName?: string;
    lastName?: string;
    phone?: string;
    passwordHash?: string;
  } = {};
  if (data.firstName) patch.firstName = data.firstName.trim();
  if (data.lastName) patch.lastName = data.lastName.trim();
  if (data.phone) patch.phone = data.phone.trim();
  if (data.password) {
    patch.passwordHash = await bcrypt.hash(data.password, 10);
  }
  if (Object.keys(patch).length > 0) {
    await db.update(guestAccounts).set(patch).where(eq(guestAccounts.id, accountId));
  }

  // Send email verification magic link (purpose=verify) - fire and forget.
  try {
    const verifyToken = await issueMagicLinkToken(accountId, "verify");
    const baseUrl = process.env.AUTH_URL || "http://localhost:3000";
    const loginUrl = `${baseUrl}/my/magic/${verifyToken}`;
    sendGuestMagicLinkEmail({
      email,
      firstName: data.firstName,
      loginUrl,
    }).catch((err) =>
      console.error("[guest signup] magic-link send failed:", err),
    );
  } catch (err) {
    console.error("[guest signup] issue verify token failed:", err);
  }

  const userAgent = request.headers.get("user-agent") ?? undefined;
  const sessionToken = await createGuestSession(accountId, userAgent);

  const cookieStore = await cookies();
  cookieStore.set(
    GUEST_SESSION_COOKIE,
    sessionToken,
    guestCookieOptions(30 * 24 * 60 * 60),
  );

  return Response.json({ ok: true });
}
