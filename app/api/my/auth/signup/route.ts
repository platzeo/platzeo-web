import { type NextRequest } from "next/server";
import { randomBytes } from "crypto";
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
  guestAccountIsVerified,
  guestCookieOptions,
  guestSignupProof,
} from "@/lib/guest-auth";
import { queueAccountMail } from "@/lib/events/mail/guest-queue";
import { clientIp } from "@/lib/security";
import { guestLangFromHeader } from "@/lib/loyalty/guest-i18n";
import { GUEST_PASSWORD_MAX, GUEST_PASSWORD_MIN } from "@/lib/guest-account-texts";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { SIGNUP_FLOOR_MS, answerFloor } from "@/lib/answer-floor";
import { refuseForeignOrigin } from "@/lib/guest-origin";

const signupSchema = z.object({
  email: z.string().trim().email().max(255),
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  phone: z.string().trim().max(50).optional(),
  password: z.string().min(GUEST_PASSWORD_MIN).max(GUEST_PASSWORD_MAX).optional(),
});

export async function POST(request: NextRequest) {
  const foreign = refuseForeignOrigin(request);
  if (foreign) return foreign;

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

  // From here on an address with an account and a new one do different
  // work: one floor under both answers (S2CG-1).
  const hold = answerFloor(SIGNUP_FLOOR_MS);

  const data = parsed.data;
  // Postgres refuses a NUL byte in text; answer it like any other bad value.
  if (Object.values(data).some((v) => typeof v === "string" && v.includes("\u0000"))) {
    return Response.json({ error: "validation_failed" }, { status: 400 });
  }
  const email = data.email.trim().toLowerCase();

  // The language of the pages the guest is using, kept with the account.
  const lang = guestLangFromHeader(request.headers.get("accept-language"));

  // An account with this address exists already. Nothing about it is
  // changed: a third party posting a password must not take over a
  // magic-link-only account. The answer is the same as for a new account,
  // so the form does not tell who has an account; the owner of the address
  // gets a sign-in link instead of a verification link.
  const [existing] = await db
    .select({
      id: guestAccounts.id,
      firstName: guestAccounts.firstName,
      locale: guestAccounts.locale,
      passwordHash: guestAccounts.passwordHash,
      emailVerifiedAt: guestAccounts.emailVerifiedAt,
    })
    .from(guestAccounts)
    .where(eq(guestAccounts.email, email))
    .limit(1);

  if (existing) {
    // The answer for a new address carries the cookie that marks this
    // browser as the one that chose the password. A known address gets a
    // cookie of the same name and length, after the same work on the
    // password, so neither the headers nor the time tell the two apart
    // (G-35). The value is random and proves nothing, with one exception:
    // the account was never confirmed and the password is the one it was
    // registered with. That is the guest who signs up a second time
    // because the first mail never came; the confirmation link they get
    // below keeps their password, as after the first sign-up.
    if (data.password) {
      let proof = randomBytes(32).toString("base64url");
      if (existing.passwordHash) {
        const same = await bcrypt.compare(data.password, existing.passwordHash);
        if (same && !guestAccountIsVerified(existing)) {
          proof = guestSignupProof(existing.id, existing.passwordHash);
        }
      } else {
        await bcrypt.hash(data.password, 12);
      }
      (await cookies()).set(GUEST_SIGNUP_COOKIE, proof, guestCookieOptions(GUEST_SIGNUP_COOKIE_MAX_AGE));
    }

    const verified = guestAccountIsVerified(existing);
    const rlEmail = await rateLimitDb(`my:magic:email:${email}`, 3, 60 * 60_000);
    if (rlEmail.ok) {
      try {
        await queueAccountMail(db, "account.link", existing.id, { purpose: verified ? "magic" : "verify" });
      } catch (err) {
        console.error("[guest signup] sign-in mail failed:", err);
      }
    }
    await hold();
    return Response.json({ ok: true, verificationRequired: true });
  }

  // The account and the mail that confirms its address, together. We
  // deliberately do NOT issue a session cookie here - the caller must click
  // the link to prove they own the address before being logged in. Until
  // then the password does not work either (login route).
  const passwordHash = data.password ? await bcrypt.hash(data.password, 12) : null;
  const accountId = await db.transaction(async (tx) => {
    const { id } = await findOrCreateGuestAccount(
      { email, firstName: data.firstName, lastName: data.lastName, phone: data.phone },
      tx,
    );
    await tx
      .update(guestAccounts)
      .set({ locale: lang, ...(passwordHash ? { passwordHash } : {}) })
      .where(eq(guestAccounts.id, id));
    await queueAccountMail(tx, "account.link", id, { purpose: "verify" });
    return id;
  });

  if (passwordHash) {
    // The password only survives the verification when the link is opened
    // in this browser (markEmailProven in lib/guest-auth.ts).
    const cookieStore = await cookies();
    cookieStore.set(
      GUEST_SIGNUP_COOKIE,
      guestSignupProof(accountId, passwordHash),
      guestCookieOptions(GUEST_SIGNUP_COOKIE_MAX_AGE),
    );
  }

  await hold();
  return Response.json({ ok: true, verificationRequired: true });
}
