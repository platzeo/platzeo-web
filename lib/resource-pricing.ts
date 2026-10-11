/**
 * Resource pricing helpers — shared between API (authoritative price stored
 * on bookings) and UI (live preview during slot selection).
 */

export type ResourcePriceMode = "free" | "per_hour" | "per_booking" | "per_person";

export function computeResourcePriceCents(args: {
  priceMode: ResourcePriceMode;
  priceCents: number;
  durationMinutes: number;
  partySize: number;
}): number {
  const { priceMode, priceCents, durationMinutes, partySize } = args;
  switch (priceMode) {
    case "free":
      return 0;
    case "per_booking":
      return priceCents;
    case "per_person":
      return priceCents * Math.max(1, partySize);
    case "per_hour": {
      // Exact minutes, no rounding up: the guest never pays for minutes not
      // booked (1 h 5 min costs 65/60 of the hourly price). Only the cents
      // are rounded (TT-006).
      const hours = durationMinutes / 60;
      return Math.round(priceCents * hours);
    }
    default:
      return 0;
  }
}

export function formatPriceCents(
  cents: number,
  locale = "de-DE",
  currency = "EUR",
): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(
    cents / 100,
  );
}

export type PriceLabelLang = "de" | "en";

const PRICE_LABEL_SUFFIX: Record<
  PriceLabelLang,
  Record<Exclude<ResourcePriceMode, "free">, string>
> = {
  de: {
    per_hour: " / Stunde",
    per_booking: " pro Buchung",
    per_person: " pro Person",
  },
  en: {
    per_hour: " / hour",
    per_booking: " per booking",
    per_person: " per person",
  },
};

export function priceLabelFor(
  mode: ResourcePriceMode,
  cents: number,
  lang: PriceLabelLang = "de",
): string | null {
  if (mode === "free" || cents === 0) return null;
  const formatted = formatPriceCents(cents, lang === "en" ? "en-GB" : "de-DE");
  const suffix = PRICE_LABEL_SUFFIX[lang][mode];
  return suffix ? `${formatted}${suffix}` : formatted;
}
