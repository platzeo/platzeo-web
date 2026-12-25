import { rootOrigin } from "@/lib/restaurant-url";

/**
 * True for the address of a privacy notice Platzeo generated, as the public
 * payload hands it to the forms: a restaurant subdomain of this site, path
 * /datenschutz. The forms then keep the sentence that Platzeo processes
 * the details on the restaurant's behalf.
 */
export function isGeneratedPrivacyUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    const root = new URL(rootOrigin());
    return u.pathname === "/datenschutz" && u.host.endsWith(`.${root.host}`) && u.protocol === root.protocol;
  } catch {
    return false;
  }
}
