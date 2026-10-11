/**
 * The terms under a reward at the till and in the staff app (S2SS-03):
 * "Ab 100 Punkten", not "Ab 100 Punkte". The count after "ab" takes the
 * dative; a unit of the restaurant's own that ends in -n or -s already
 * stays as it is.
 */
import { describe, expect, it } from "vitest";
import { rewardTermsText } from "@/lib/loyalty/redeem";
import { formatUnitsDative, unitLabelDative } from "@/lib/loyalty/units";

const points = { mode: "points" as const, unitNameSingular: null, unitNamePlural: null };
const stamps = { mode: "stamp" as const, unitNameSingular: null, unitNamePlural: null };
const miles = { mode: "points" as const, unitNameSingular: "Seemeile", unitNamePlural: "Seemeilen" };
const stars = { mode: "points" as const, unitNameSingular: "Stern", unitNamePlural: "Sterne" };
const coins = { mode: "points" as const, unitNameSingular: "Coin", unitNamePlural: "Coins" };

describe("reward terms after ab (S2SS-03)", () => {
  it("puts the unit in the dative", () => {
    expect(rewardTermsText(points, { kind: "main", cost: 100, deducts: 0 })).toBe("Ab 100 Punkten, das Guthaben bleibt");
    expect(rewardTermsText(points, { kind: "threshold", cost: 50, deducts: 0 })).toBe("Stufe ab 50 Punkten, kostet nichts");
    expect(rewardTermsText(stamps, { kind: "main", cost: 10, deducts: 0 })).toBe("Ab 10 Stempeln, das Guthaben bleibt");
    expect(rewardTermsText(stars, { kind: "main", cost: 20, deducts: 0 })).toBe("Ab 20 Sternen, das Guthaben bleibt");
  });

  it("keeps the singular and a plural that is a dative already", () => {
    expect(rewardTermsText(points, { kind: "main", cost: 1, deducts: 0 })).toBe("Ab 1 Punkt, das Guthaben bleibt");
    expect(rewardTermsText(miles, { kind: "main", cost: 100, deducts: 0 })).toBe("Ab 100 Seemeilen, das Guthaben bleibt");
    expect(formatUnitsDative(coins, 5)).toBe("5 Coins");
    expect(unitLabelDative(miles, 1)).toBe("Seemeile");
  });

  it("leaves the sentences without ab alone", () => {
    expect(rewardTermsText(points, { kind: "points_cost", cost: 100, deducts: 100 })).toBe("Kostet 100 Punkte");
    expect(rewardTermsText(stamps, { kind: "main", cost: 10, deducts: 10 })).toBe("Volle Karte (10 Stempel), danach beginnt sie neu");
  });
});
