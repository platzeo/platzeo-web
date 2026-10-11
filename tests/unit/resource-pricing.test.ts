import { describe, expect, it } from "vitest";
import {
  computeResourcePriceCents,
  formatPriceCents,
  priceLabelFor,
  type ResourcePriceMode,
} from "@/lib/resource-pricing";

// Intl puts a no-break space between amount and currency; compare without it.
const plain = (s: string | null) => (s ?? "").replace(/[  ]/g, " ");

const price = (
  priceMode: ResourcePriceMode,
  priceCents: number,
  durationMinutes = 60,
  partySize = 2,
) => computeResourcePriceCents({ priceMode, priceCents, durationMinutes, partySize });

describe("computeResourcePriceCents", () => {
  it("charges nothing for a free resource", () => {
    expect(price("free", 2500, 120, 6)).toBe(0);
  });

  it("charges the flat price per booking, whatever the duration or party", () => {
    expect(price("per_booking", 2500, 30, 1)).toBe(2500);
    expect(price("per_booking", 2500, 240, 12)).toBe(2500);
  });

  it("multiplies by the party size per person", () => {
    expect(price("per_person", 800, 60, 1)).toBe(800);
    expect(price("per_person", 800, 60, 5)).toBe(4000);
  });

  it("charges at least one person", () => {
    expect(price("per_person", 800, 60, 0)).toBe(800);
    expect(price("per_person", 800, 60, -3)).toBe(800);
  });

  it("charges per hour in proportion to the duration", () => {
    expect(price("per_hour", 1200, 60)).toBe(1200);
    expect(price("per_hour", 1200, 30)).toBe(600);
    expect(price("per_hour", 1200, 90)).toBe(1800);
    expect(price("per_hour", 1200, 15)).toBe(300);
    expect(price("per_hour", 1200, 240)).toBe(4800);
  });

  it("rounds an hourly price to whole cents", () => {
    expect(price("per_hour", 1000, 20)).toBe(333);
    expect(price("per_hour", 1000, 40)).toBe(667);
    expect(Number.isInteger(price("per_hour", 999, 45))).toBe(true);
  });

  // TT-006, decided: exact minutes. A guest never pays for minutes not
  // booked, so nothing is rounded up to a quarter hour (65 minutes would
  // otherwise cost 75, 61 minutes 75 as well).
  it("bills odd durations by the exact minute, never rounded up", () => {
    expect(price("per_hour", 1200, 65)).toBe(1300);
    expect(price("per_hour", 1200, 61)).toBe(1220);
    expect(price("per_hour", 1200, 74)).toBe(1480);
    expect(price("per_hour", 6000, 1)).toBe(100);
  });

  it("does not depend on the party size per hour", () => {
    expect(price("per_hour", 1200, 60, 1)).toBe(price("per_hour", 1200, 60, 8));
  });

  it("charges nothing for an unknown mode", () => {
    expect(price("weekly" as ResourcePriceMode, 2500)).toBe(0);
  });
});

describe("formatPriceCents", () => {
  it("formats euro amounts the German way by default", () => {
    expect(plain(formatPriceCents(1250))).toBe("12,50 €");
    expect(plain(formatPriceCents(0))).toBe("0,00 €");
    expect(plain(formatPriceCents(123456))).toBe("1.234,56 €");
  });

  it("formats for English guests", () => {
    expect(plain(formatPriceCents(1250, "en-GB"))).toBe("€12.50");
  });
});

describe("priceLabelFor", () => {
  it("has no label for free resources or a zero price", () => {
    expect(priceLabelFor("free", 2500)).toBeNull();
    expect(priceLabelFor("per_hour", 0)).toBeNull();
  });

  it("names the unit in German", () => {
    expect(plain(priceLabelFor("per_hour", 1200))).toBe("12,00 € / Stunde");
    expect(plain(priceLabelFor("per_booking", 2500))).toBe("25,00 € pro Buchung");
    expect(plain(priceLabelFor("per_person", 800))).toBe("8,00 € pro Person");
  });

  it("names the unit in English", () => {
    expect(plain(priceLabelFor("per_hour", 1200, "en"))).toBe("€12.00 / hour");
    expect(plain(priceLabelFor("per_booking", 2500, "en"))).toBe("€25.00 per booking");
    expect(plain(priceLabelFor("per_person", 800, "en"))).toBe("€8.00 per person");
  });
});
