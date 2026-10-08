import { type NextRequest } from "next/server";
import { cookies } from "next/headers";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { guestAccounts } from "@/lib/db/schema";
import {
  GUEST_SIGNUP_COOKIE,
  GUEST_SIGNUP_COOKIE_MAX_AGE,
  findOrCreateGuestAccount,
  guestCookieOptions,
  guestSignupProof,
  issueMagicLinkToken,
} from "@/lib/guest-auth";
import { sendGuestMagicLinkEmail } from "@/lib/email";
import { clientIp } from "@/lib/security";
import { rateLimitDb } from "@/lib/api-rate-limit";

const signupSchema = z.object({
  email: z.string().email(),
  firstName: z.string().trim().min(1),
  lastName: z.string().trim().min(1),
  phone: z.string().trim().optional(),
  password: z.string().min(8).optional(),
});

export async function POST(request: NextRequest) {
  const ip = clientIp(request);
  const rl = await rateLimitDb(`my:signup:ip:${ip}`, 10, 60 * 60_000);
  if (!rl.ok) {
    return Response.json(
      { error: "too_many_requests" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfter) } }
    );
  }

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
  // Postgres refuses a NUL byte in text; answer it like any other bad value.
  if (Object.values(data).some((v) => typeof v === "string" && v.includes("\u0000"))) {
    return Response.json({ error: "validation_failed" }, { status: 400 });
  }
  const email = data.email.trim().toLowerCase();

  // If any account already exists for this email, refuse. Silent hijack of
  // a magic-link-only row by a third party posting a password used to be
  // possible - require the real owner to use the magic-link / reset flow.
  const [existing] = await db
    .select({ id: guestAccounts.id })
    .from(guestAccounts)
    .where(eq(guestAccounts.email, email))
    .limit(1);

  if (existing) {
    return Response.json({ error: "email_taken" }, { status: 409 });
  }

  const { id: accountId } = await findOrCreateGuestAccount({
    email,
    firstName: data.firstName,
    lastName: data.lastName,
    phone: data.phone,
  });

  if (data.password) {
    const passwordHash = await bcrypt.hash(data.password, 12);
    await db
      .update(guestAccounts)
      .set({ passwordHash })
      .where(eq(guestAccounts.id, accountId));

    // The password only survives the verification when the link is opened
    // in this browser (markEmailProven in lib/guest-auth.ts).
    const cookieStore = await cookies();
    cookieStore.set(
      GUEST_SIGNUP_COOKIE,
      guestSignupProof(accountId, passwordHash),
      guestCookieOptions(GUEST_SIGNUP_COOKIE_MAX_AGE),
    );
  }

  // Send email verification magic link. We deliberately do NOT issue a
  // session cookie here - the caller must click the link to prove they
  // own the address before being logged in. Until then the password does
  // not work either (login route).
  try {
    const verifyToken = await issueMagicLinkToken(accountId, "verify");
    const baseUrl = process.env.AUTH_URL || "http://localhost:3000";
    const loginUrl = `${baseUrl}/my/magic/${verifyToken}?purpose=verify`;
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

  return Response.json({ ok: true, verificationRequired: true });
}
