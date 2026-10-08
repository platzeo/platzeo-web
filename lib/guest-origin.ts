/**
 * Same-origin check for the guest account API (`/api/my/**`).
 *
 * The guest session cookie is valid for every name below platzeo.de, and
 * `SameSite=Lax` counts all of them as one site. So a page on a restaurant's
 * host, or any page in a browser that does not know SameSite, could send a
 * request that changes a guest account. Every route of the guest account
 * that changes something therefore asks here first.
 *
 * A request passes when
 *  - it arrives on the root host (the account pages live nowhere else;
 *    `proxy.ts` sends `/my` on a restaurant's host there), and
 *  - the browser says it comes from the same origin: `Sec-Fetch-Site` is
 *    `same-origin` (or `none`, a request the person started themselves), or,
 *    for a browser that does not send that header, `Origin` names this host.
 *
 * A request with neither header is not from a browser (curl, a script, the
 * tests) and passes: it carries no cookie that a foreign page could abuse.
 *
 * `Origin: null` alone is refused. Our own pages never cause it: the reset
 * page, whose document asks for no referrer, sets a referrer policy on its
 * request so that the browser names the origin.
 */

/** Root hosts of the main site. Keep in step with `proxy.ts`. */
const ROOT_HOSTNAMES = new Set(["platzeo.de", "www.platzeo.de", "platzeo.rbm.systems"]);
const LOCAL_ROOT_HOST = /^localhost(:\d+)?$/;

function configuredRootHost(): string | null {
  const raw = process.env.AUTH_URL || process.env.NEXT_PUBLIC_APP_URL;
  if (!raw) return null;
  try {
    return new URL(raw).host.toLowerCase();
  } catch {
    return null;
  }
}

function isRootHost(host: string): boolean {
  return ROOT_HOSTNAMES.has(host) || LOCAL_ROOT_HOST.test(host) || host === configuredRootHost();
}

/** True when the request may change a guest account. See the file comment. */
export function isSameOriginRequest(headers: Headers): boolean {
  const host = (headers.get("host") ?? "").trim().toLowerCase();
  if (!host || !isRootHost(host)) return false;

  const site = headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (site) return site === "same-origin" || site === "none";

  const origin = headers.get("origin")?.trim();
  if (!origin) return true;
  try {
    return new URL(origin).host.toLowerCase() === host;
  } catch {
    // "null" and anything else that is no origin.
    return false;
  }
}

/**
 * The 403 for a request from somewhere else, or null when the request may go
 * on. Call it first in every state-changing handler under `app/api/my`
 * (tests/unit/guest-origin.test.ts checks that each one does).
 */
export function refuseForeignOrigin(request: Request): Response | null {
  if (isSameOriginRequest(request.headers)) return null;
  return Response.json(
    { error: "forbidden_origin" },
    { status: 403, headers: { "Cache-Control": "no-store" } },
  );
}
