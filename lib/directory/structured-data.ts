/**
 * A restaurant for search engines (schema.org), the same on its booking page
 * and on its page of the directory: both name the booking page as `@id`, so
 * they describe one restaurant and not two. Pure.
 *
 * What Google asks for: https://developers.google.com/search/docs/appearance/structured-data/local-business
 */
import { addDaysStr } from "@/lib/dates";
import type { DirectoryEntry } from "@/lib/directory/entry";
import { cuisineNames } from "@/lib/directory/cuisines";
import { hoursOfDay, type Opening } from "@/lib/opening-hours";
import type { GuestLang } from "@/lib/guest-language";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
/** So far ahead the days with other hours are named. Load the opening for as long. */
export const SPECIAL_DAYS_AHEAD = 30;

/** "25:30" → "01:30": closing after midnight belongs to the day it opened. */
export function clockTime(time: string): string {
  const [h, m] = time.split(":");
  return `${String(Number(h) % 24).padStart(2, "0")}:${m}`;
}

export function restaurantJsonLd({
  entry,
  origin,
  opening,
  today,
  bookable,
  lang,
}: {
  entry: DirectoryEntry;
  /** Where the booking page is (`guestOrigin`). */
  origin: string;
  opening: Opening;
  today: string;
  /** A table can be booked online. */
  bookable: boolean;
  lang: GuestLang;
}): Record<string, unknown> | null {
  // Without an address it is no place Google can use.
  if (!entry.street || !entry.town.name) return null;
  const url = `${origin}/`;
  const special = Array.from({ length: SPECIAL_DAYS_AHEAD }, (_, i) => hoursOfDay(opening, addDaysStr(today, i))).filter(
    (day) => day.exception,
  );
  return {
    "@context": "https://schema.org",
    "@type": "Restaurant",
    "@id": `${url}#restaurant`,
    name: entry.name,
    url,
    address: {
      "@type": "PostalAddress",
      streetAddress: entry.street,
      ...(entry.postcode ? { postalCode: entry.postcode } : {}),
      addressLocality: entry.town.name,
      addressCountry: entry.country,
    },
    ...(entry.text ? { description: entry.text } : {}),
    ...(entry.phone ? { telephone: entry.phone } : {}),
    ...(entry.pictures.length > 0 ? { image: entry.pictures.map((path) => new URL(path, origin).toString()) } : {}),
    ...(entry.cuisines.length > 0 ? { servesCuisine: cuisineNames(entry.cuisines, lang) } : {}),
    ...(entry.menuUrl ? { menu: entry.menuUrl } : {}),
    openingHoursSpecification: opening.shifts
      .filter((shift) => shift.isActive)
      .map((shift) => ({
        "@type": "OpeningHoursSpecification",
        dayOfWeek: DAYS[shift.dayOfWeek],
        opens: clockTime(shift.startTime),
        closes: clockTime(shift.endTime),
      })),
    ...(special.length > 0
      ? {
          specialOpeningHoursSpecification: special.flatMap((day) =>
            (day.shifts.length > 0 ? day.shifts : [{ startTime: "00:00", endTime: "00:00" }]).map((shift) => ({
              "@type": "OpeningHoursSpecification",
              validFrom: day.date,
              validThrough: day.date,
              opens: clockTime(shift.startTime),
              closes: clockTime(shift.endTime),
            })),
          ),
        }
      : {}),
    acceptsReservations: bookable,
    ...(bookable
      ? {
          potentialAction: {
            "@type": "ReserveAction",
            target: {
              "@type": "EntryPoint",
              urlTemplate: url,
              inLanguage: lang,
              actionPlatform: ["https://schema.org/DesktopWebPlatform", "https://schema.org/MobileWebPlatform"],
            },
            result: { "@type": "FoodEstablishmentReservation", name: lang === "en" ? "Table reservation" : "Tischreservierung" },
          },
        }
      : {}),
  };
}
