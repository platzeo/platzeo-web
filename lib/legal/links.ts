/**
 * Which Impressum and which privacy notice a restaurant's guests are shown
 * (M-015). The restaurant's own link always wins. Without one:
 *  - Impressum: the page Platzeo generates from the restaurant's facts
 *    (<slug>.platzeo.de/impressum), once those facts are complete;
 *  - privacy notice: the page Platzeo generates from its template
 *    (<slug>.platzeo.de/datenschutz), but only while the template is
 *    switched on (`privacyTemplateEnabled`); until the owner has approved
 *    its text it is off, and the forms keep pointing at Platzeo's own
 *    notice as before.
 *
 * Pure and free of server imports: the booking form (a client component)
 * reads `isGeneratedPrivacyUrl` from here.
 */
import { impressumComplete, readImpressum, usableLegalUrl } from "./impressum";
import { restaurantOrigin, rootOrigin } from "@/lib/restaurant-url";

/**
 * The single switch for the generated privacy notice. Set
 * `NEXT_PUBLIC_PRIVACY_TEMPLATE=on` at build time to turn it on; it is a
 * build-time value (Next inlines it into server and browser code alike).
 * Unset, the page answers 404 and nothing links to it. Turn it on only
 * once the owner has approved the text in lib/legal/privacy-template.tsx.
 */
export function privacyTemplateEnabled(): boolean {
  return process.env.NEXT_PUBLIC_PRIVACY_TEMPLATE === "on";
}

export function generatedImpressumUrl(slug: string, origin: string = restaurantOrigin(slug)): string {
  return `${origin}/impressum`;
}

export function generatedPrivacyUrl(slug: string): string {
  return `${restaurantOrigin(slug)}/datenschutz`;
}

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

/**
 * The two links of the guest pages: the restaurant's own, else the
 * generated pages where they exist. Null where there is nothing to link.
 * `origin` is where guests find the restaurant. The privacy notice keeps the
 * platzeo address: the forms recognise by it that Platzeo wrote the notice
 * (isGeneratedPrivacyUrl).
 */
export function guestLegalLinks(r: {
  slug: string;
  impressumUrl?: string | null;
  privacyUrl?: string | null;
  impressum?: unknown;
}, origin?: string): { impressumUrl: string | null; privacyUrl: string | null } {
  const ownImprint = usableLegalUrl(r.impressumUrl);
  const ownPrivacy = usableLegalUrl(r.privacyUrl);
  // The generated notice names the restaurant as controller with the facts
  // of its Impressum, so it exists only where those are complete.
  const generatedFacts = impressumComplete(readImpressum(r.impressum));
  return {
    impressumUrl: ownImprint ?? (generatedFacts ? generatedImpressumUrl(r.slug, origin) : null),
    privacyUrl:
      ownPrivacy ?? (generatedFacts && privacyTemplateEnabled() ? generatedPrivacyUrl(r.slug) : null),
  };
}
