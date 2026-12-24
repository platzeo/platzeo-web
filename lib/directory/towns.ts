/**
 * Where a restaurant is, read from the two free fields of its profile.
 * Owners write "Wiesbaden" or "65185 Wiesbaden" as the town, and often the
 * whole address into the address field. Pure.
 */

export interface Place {
  address?: string | null;
  city?: string | null;
  country?: string | null;
}

export interface Town {
  name: string;
  /** For the address: /restaurants/<slug>. */
  slug: string;
}

const CODE_AND_TOWN = /(?:\b[A-Z]{1,2}-)?\b(\d{4,5})\s+(\p{L}[\p{L}\d .()/'’-]*)/u;
const GERMAN: Record<string, string> = { ä: "ae", ö: "oe", ü: "ue", ß: "ss" };

export function townSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[äöüß]/g, (c) => GERMAN[c])
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** The parts of the address, as search engines want them. */
export function postalAddress(place: Place): { street: string; postcode: string | null; town: string } {
  const address = (place.address ?? "").trim();
  const city = (place.city ?? "").trim();
  const inCity = CODE_AND_TOWN.exec(city);
  const inAddress = CODE_AND_TOWN.exec(address);
  const town = (inCity?.[2] ?? (city || inAddress?.[2]) ?? "").trim();
  const postcode = inCity?.[1] ?? inAddress?.[1] ?? null;
  // "Kirchgasse 3, 65185 Wiesbaden" → "Kirchgasse 3"; the town written behind
  // the street without a code goes as well.
  let street = inAddress ? address.slice(0, inAddress.index) : address;
  if (town && street.toLowerCase().endsWith(`, ${town.toLowerCase()}`)) street = street.slice(0, -town.length - 2);
  return { street: street.replace(/[\s,]+$/, ""), postcode, town };
}

/** The town of a restaurant, null when the profile names none. */
export function townOf(place: Place): Town | null {
  const { town } = postalAddress(place);
  const slug = townSlug(town);
  return slug ? { name: town, slug } : null;
}

/** So many restaurants make a page of a town's own. */
export const TOWN_PAGE_FROM = 3;
