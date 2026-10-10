import { signIn } from "next-auth/react";

/**
 * Signs in with a ticket from a route that just set a password or created
 * the account (lib/sign-in-links.ts). Resolves to whether it worked; a page
 * that gets false sends the person to the login form as before.
 */
export async function signInWithTicket(ticket: unknown): Promise<boolean> {
  if (typeof ticket !== "string" || !ticket) return false;
  try {
    const result = await signIn("ticket", { ticket, redirect: false });
    return !!result && !result.error;
  } catch {
    return false;
  }
}

/**
 * Where a person goes once signed in: /login sends a session on to the
 * start page of its account (proxy.ts), so the rule lives in one place.
 */
export function goToStartPage(): void {
  // A full load: the new session cookie must reach the server-side redirect.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign("/login");
}
