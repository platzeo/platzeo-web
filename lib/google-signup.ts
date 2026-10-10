/**
 * "Mit Google fortfahren" for an address that has no account yet. Google has
 * confirmed the address, but a signup also needs a restaurant: the sign-in
 * is refused, the confirmed name and address are kept in a signed cookie
 * for 30 minutes, and /signup fills the form from it. The signup then needs
 * no password and no confirmation mail.
 */
import { createHmac, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";
import { COOKIE_SECURE } from "@/lib/cookie-scope";

const COOKIE = "platzeo_google_signup";
const TTL_S = 30 * 60;

export type GoogleIdentity = { email: string; firstName: string; lastName: string };

/** Whether "Mit Google" is offered: only with a client id and secret. */
export function googleSignInEnabled(): boolean {
  return !!(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET);
}

function sign(payload: string): string | null {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) return null;
  return createHmac("sha256", secret).update(`google-signup:${payload}`).digest("base64url");
}

/** Keep a Google-confirmed identity for the signup form. */
export async function rememberGoogleIdentity(identity: GoogleIdentity): Promise<void> {
  const payload = Buffer.from(
    JSON.stringify({ ...identity, exp: Math.floor(Date.now() / 1000) + TTL_S }),
  ).toString("base64url");
  const mac = sign(payload);
  if (!mac) return;
  (await cookies()).set(COOKIE, `${payload}.${mac}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: COOKIE_SECURE,
    path: "/",
    maxAge: TTL_S,
  });
}

/** The identity Google confirmed in this browser, or null. */
export async function googleIdentity(): Promise<GoogleIdentity | null> {
  const raw = (await cookies()).get(COOKIE)?.value;
  if (!raw) return null;
  const [payload, mac] = raw.split(".");
  const expected = payload ? sign(payload) : null;
  if (!payload || !mac || !expected) return null;
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<
      GoogleIdentity & { exp: number }
    >;
    if (typeof data.exp !== "number" || data.exp < Date.now() / 1000) return null;
    if (typeof data.email !== "string" || !data.email) return null;
    return {
      email: data.email,
      firstName: typeof data.firstName === "string" ? data.firstName : "",
      lastName: typeof data.lastName === "string" ? data.lastName : "",
    };
  } catch {
    return null;
  }
}

/** Forget the identity once the account exists. */
export async function forgetGoogleIdentity(): Promise<void> {
  (await cookies()).delete({ name: COOKIE, path: "/" });
}
