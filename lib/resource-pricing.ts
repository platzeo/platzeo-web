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
      // Round up to nearest 15 min so a 1h 5min booking still costs ~1h.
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

export function priceLabelFor(
  mode: ResourcePriceMode,
  cents: number,
): string | null {
  if (mode === "free" || cents === 0) return null;
  const formatted = formatPriceCents(cents);
  switch (mode) {
    case "per_hour":
      return `${formatted} / Stunde`;
    case "per_booking":
      return `${formatted} pro Buchung`;
    case "per_person":
      return `${formatted} pro Person`;
    default:
      return formatted;
  }
}
