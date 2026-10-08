/**
 * Where login cookies are valid.
 *
 * Production serves the root site and every tenant from `*.platzeo.de`, so
 * cookies are set for the parent domain and are Secure. That stays the
 * default for every production build.
 *
 * A production build that runs somewhere else (the local test and walkthrough
 * servers on http://localhost) sets `AUTH_COOKIE_DOMAIN=host`. Cookies are then
 * host-only, and Secure only when `AUTH_URL` is https. Without this a browser
 * on localhost drops every login cookie of a production build, and nobody can
 * sign in through the real form.
 *
 * Any other value of `AUTH_COOKIE_DOMAIN` is used as the cookie domain.
 */
const isProduction = process.env.NODE_ENV === "production";
const configured = process.env.AUTH_COOKIE_DOMAIN?.trim();
const hostOnly = configured === "host";
const httpsBase = (process.env.AUTH_URL ?? "").startsWith("https://");

/** `Domain` attribute for login cookies, or undefined for a host-only cookie. */
export const COOKIE_DOMAIN: string | undefined =
  isProduction && !hostOnly ? configured || ".platzeo.de" : undefined;

/** Whether login cookies carry `Secure` (and may use the `__Secure-` prefix). */
export const COOKIE_SECURE: boolean = isProduction && (!hostOnly || httpsBase);
