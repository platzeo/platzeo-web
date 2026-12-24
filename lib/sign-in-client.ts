import { signIn } from "next-auth/react";
import { safeRedirectTarget } from "@/lib/safe-redirect";

/** The login page, asking for the second step of a login that has begun. */
export const SECOND_STEP_PATH = "/login?step=code";

/**
 * Signs in with a ticket from a route that just set a password or created
 * the account (lib/sign-in-links.ts). Resolves to the page to go on to (see
 * `goToStartPage`): with a two-factor login that is the second step, and
 * nobody is signed in yet. Null when it did not work; the page then sends
 * the person to the login form.
 */
export async function signInWithTicket(ticket: unknown): Promise<string | null> {
  if (typeof ticket !== "string" || !ticket) return null;
  try {
    const result = await signIn("ticket", { ticket, redirect: false });
    if (result?.code === "second_step") return SECOND_STEP_PATH;
    return result && !result.error ? "/login" : null;
  } catch {
    return null;
  }
}

/**
 * Where to go after login. Only our own site: see lib/safe-redirect.ts for
 * why this parses the value instead of looking at the raw string.
 */
export function safeClientCallback(raw: string | null): string | null {
  return safeRedirectTarget(raw, window.location.origin, { allowSiblingHosts: true });
}

/** What to say when lib/auth.ts refused an attempt by its rate limit, or null. */
export function signInWaitText(code: string | undefined): string | null {
  const wait = /^rate_limited_(\d+)$/.exec(code ?? "");
  if (!wait) return null;
  const minutes = Number(wait[1]);
  if (minutes > 90) {
    return `Zu viele Anmeldeversuche. Bitte versuchen Sie es in ${Math.ceil(minutes / 60)} Stunden erneut.`;
  }
  return minutes <= 1
    ? "Zu viele Anmeldeversuche. Bitte versuchen Sie es in einer Minute erneut."
    : `Zu viele Anmeldeversuche. Bitte versuchen Sie es in ${minutes} Minuten erneut.`;
}

/**
 * Where a person goes once signed in: /login sends a session on to the
 * start page of its account (proxy.ts), so the rule lives in one place.
 */
export function goToStartPage(path = "/login"): void {
  // A full load: the new session cookie must reach the server-side redirect.
  window.location.assign(path);
}
