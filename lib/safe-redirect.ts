/**
 * Decides where a user-supplied "go here after login" value may lead.
 * No imports: used by client pages and by server code alike.
 *
 * The earlier checks looked at the raw string (`startsWith("/")`, not `//`).
 * A browser removes tabs and line breaks from a URL before it parses it, so
 * `/<tab>/evil.example/x` passed as a path and then loaded
 * `//evil.example/x`. This parses first and judges the result.
 */

export interface SafeRedirectOptions {
  /** Only accept same-origin paths at or below this prefix, e.g. "/my". */
  pathPrefix?: string;
  /**
   * Also accept the sibling hosts of the main site: `www.` and `oauth.`
   * (the OAuth consent screen sends people to the login and back).
   */
  allowSiblingHosts?: boolean;
}

// C0 controls, DEL and backslash never belong in a redirect target. Browsers
// drop some of them silently and treat `\` like `/`.
const UNSAFE_CHARS = /[\u0000-\u001f\u007f\\]/;

/**
 * Returns a target that stays on our own site, or null.
 * Same-origin targets come back as path + query + hash; an accepted sibling
 * host comes back as an absolute URL.
 */
export function safeRedirectTarget(
  raw: string | null | undefined,
  origin: string,
  options: SafeRedirectOptions = {},
): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value || UNSAFE_CHARS.test(value)) return null;

  let base: URL;
  let target: URL;
  try {
    base = new URL(origin);
    target = new URL(value, base);
  } catch {
    return null;
  }

  if (target.protocol !== "http:" && target.protocol !== "https:") return null;
  if (target.username || target.password) return null;

  if (target.origin === base.origin) {
    const prefix = options.pathPrefix;
    if (prefix && target.pathname !== prefix && !target.pathname.startsWith(`${prefix}/`)) {
      return null;
    }
    return target.pathname + target.search + target.hash;
  }

  if (options.allowSiblingHosts && !options.pathPrefix && target.protocol === base.protocol) {
    const root = base.hostname.toLowerCase().replace(/^www\./, "");
    const host = target.hostname.toLowerCase();
    if ((host === root || host === `www.${root}` || host === `oauth.${root}`) && target.port === base.port) {
      return target.toString();
    }
  }

  return null;
}
