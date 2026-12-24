/**
 * What a restaurant tells the directory about itself, and what is missing
 * until it can be shown there.
 *
 * Pure: the settings page, the API and the directory use it.
 */
import type { GuestLang } from "@/lib/guest-language";
import { restaurantImagePath } from "@/lib/restaurant-image";
import { postalAddress, townOf } from "@/lib/directory/towns";

/** The kitchens to choose from. The key is stored and never changes. */
const CUISINES = {
  german: { de: "Deutsch", en: "German" },
  regional: { de: "Regional", en: "Regional" },
  italian: { de: "Italienisch", en: "Italian" },
  pizza: { de: "Pizza", en: "Pizza" },
  french: { de: "Französisch", en: "French" },
  spanish: { de: "Spanisch", en: "Spanish" },
  greek: { de: "Griechisch", en: "Greek" },
  balkan: { de: "Balkan", en: "Balkan" },
  turkish: { de: "Türkisch", en: "Turkish" },
  oriental: { de: "Orientalisch", en: "Middle Eastern" },
  indian: { de: "Indisch", en: "Indian" },
  chinese: { de: "Chinesisch", en: "Chinese" },
  japanese: { de: "Japanisch", en: "Japanese" },
  sushi: { de: "Sushi", en: "Sushi" },
  thai: { de: "Thailändisch", en: "Thai" },
  vietnamese: { de: "Vietnamesisch", en: "Vietnamese" },
  korean: { de: "Koreanisch", en: "Korean" },
  african: { de: "Afrikanisch", en: "African" },
  mexican: { de: "Mexikanisch", en: "Mexican" },
  american: { de: "Amerikanisch", en: "American" },
  burger: { de: "Burger", en: "Burgers" },
  steak: { de: "Steak und Grill", en: "Steak and grill" },
  fish: { de: "Fisch", en: "Fish" },
  mediterranean: { de: "Mediterran", en: "Mediterranean" },
  international: { de: "International", en: "International" },
  fine_dining: { de: "Gehobene Küche", en: "Fine dining" },
  vegetarian: { de: "Vegetarisch", en: "Vegetarian" },
  vegan: { de: "Vegan", en: "Vegan" },
  cafe: { de: "Café und Frühstück", en: "Café and breakfast" },
  bar: { de: "Bar und Weinbar", en: "Bar and wine bar" },
} as const satisfies Record<string, Record<GuestLang, string>>;

export type Cuisine = keyof typeof CUISINES;

export const CUISINE_KEYS = Object.keys(CUISINES) as [Cuisine, ...Cuisine[]];

export const DIRECTORY_LIMITS = { cuisines: 3, pictures: 5, text: 200 } as const;

const isCuisine = (key: unknown): key is Cuisine => typeof key === "string" && Object.hasOwn(CUISINES, key);

/** The names of the stored kitchens; a key nobody knows is left out. */
export function cuisineNames(keys: readonly string[] | null | undefined, lang: GuestLang): string[] {
  return (keys ?? []).filter(isCuisine).map((key) => CUISINES[key][lang]);
}

export interface DirectoryProfile {
  id: string;
  address?: string | null;
  city?: string | null;
  cuisines?: readonly string[] | null;
  directoryImages?: readonly string[] | null;
  heroImageUrl?: string | null;
}

/** The pictures of the entry: the ones chosen for it, else the one of the booking page. */
export function directoryPictures(r: DirectoryProfile): string[] {
  const own = (r.directoryImages ?? []).flatMap((url) => restaurantImagePath(url, r.id) ?? []);
  const hero = restaurantImagePath(r.heroImageUrl, r.id);
  return (own.length > 0 ? own : hero ? [hero] : []).slice(0, DIRECTORY_LIMITS.pictures);
}

export type MissingForDirectory = "address" | "postcode" | "town" | "cuisine" | "picture";

/** What an entry cannot do without. Empty: it can be shown. */
export function missingForDirectory(r: DirectoryProfile): MissingForDirectory[] {
  const missing: MissingForDirectory[] = [];
  if (!(r.address ?? "").trim()) missing.push("address");
  // It keeps two towns of the same name apart (`withOwnTowns`).
  else if (!postalAddress(r).postcode) missing.push("postcode");
  if (!townOf(r)) missing.push("town");
  if (cuisineNames(r.cuisines, "de").length === 0) missing.push("cuisine");
  if (directoryPictures(r).length === 0) missing.push("picture");
  return missing;
}
