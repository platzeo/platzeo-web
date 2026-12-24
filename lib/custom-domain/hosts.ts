/**
 * Whose name is this? The rules by which proxy.ts sorts a Host header that is
 * not one of Platzeo's own.
 */
import { hostNameOf } from "@/lib/tenant-host";

export interface ServedName {
  slug: string;
  /**
   * False for a name that worked once and was given up. It leads to the
   * platzeo address.
   */
  serves: boolean;
}

export type ForeignSite =
  | { kind: "restaurant"; slug: string }
  /** The same page under another name; `name` null is the platzeo address. */
  | { kind: "moved"; slug: string; name: string | null }
  | { kind: "unknown" };

export function foreignSite(host: string | null | undefined, names: ReadonlyMap<string, ServedName>): ForeignSite {
  const asked = hostNameOf(host);
  const exact = names.get(asked);
  if (exact) {
    return exact.serves ? { kind: "restaurant", slug: exact.slug } : { kind: "moved", slug: exact.slug, name: null };
  }
  // www in front of a name the restaurant entered without it.
  if (asked.startsWith("www.")) {
    const name = asked.slice(4);
    const bare = names.get(name);
    if (bare) return { kind: "moved", slug: bare.slug, name: bare.serves ? name : null };
  }
  return { kind: "unknown" };
}

/**
 * The parts of the API the guest pages of one restaurant use. Nothing else
 * below /api answers under a foreign name: no login, no admin, no guest
 * account, no other restaurant.
 */
export function guestApiPath(pathname: string, slug: string): boolean {
  return (
    pathname === "/api/client-errors" ||
    [`/api/booking/${slug}`, `/api/${slug}/loyalty`].some((own) => pathname === own || pathname.startsWith(`${own}/`))
  );
}

/** The slug in the address of a wallet button, as card mails carry it. */
export function walletLinkSlug(pathname: string): string | null {
  return /^\/api\/([^/]+)\/loyalty\/cards\/[^/]+\/(?:apple\.pkpass|google-save)$/.exec(pathname)?.[1] ?? null;
}
