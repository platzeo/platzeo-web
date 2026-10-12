/**
 * Session 3, fixer "rest2":
 *  - S3CE-04: after "von" the unit takes the dative, at the till and on the
 *    guest's card ("8 von 10 Mühlrädern"), with the rule of S2SS-03;
 *  - S3CF-02: a day from the embed's address outside the booking window is
 *    dropped before the form asks for its slots.
 */
import { describe, expect, it } from "vitest";
import { unitsDative } from "@/app/admin/loyalty/_components/shared";
import { selectionDayInWindow } from "@/lib/booking-selection";
import { getLoyaltyStrings, guestUnitNames } from "@/lib/loyalty/guest-i18n";

const mills = { mode: "stamp" as const, unitNameSingular: "Mühlrad", unitNamePlural: "Mühlräder" };
const stamps = { mode: "stamp" as const, unitNameSingular: null, unitNamePlural: null };
const points = { mode: "points" as const, unitNameSingular: null, unitNamePlural: null };
const miles = { mode: "points" as const, unitNameSingular: "Seemeile", unitNamePlural: "Seemeilen" };

describe("the count after von (S3CE-04)", () => {
  it("is in the dative at the till", () => {
    expect(`8 von ${unitsDative(mills, 10)}`).toBe("8 von 10 Mühlrädern");
    expect(`3 von ${unitsDative(stamps, 10)}`).toBe("3 von 10 Stempeln");
    expect(`40 von ${unitsDative(points, 100)}`).toBe("40 von 100 Punkten");
    expect(`40 von ${unitsDative(miles, 100)}`).toBe("40 von 100 Seemeilen");
    expect(`0 von ${unitsDative(mills, 1)}`).toBe("0 von 1 Mühlrad");
  });

  it("is in the dative on the guest's card", () => {
    const de = getLoyaltyStrings("de");
    expect(de.ofTarget(8, 10, guestUnitNames(mills, "de"))).toBe("8 von 10 Mühlrädern");
    expect(de.ofTarget(3, 10, guestUnitNames(stamps, "de"))).toBe("3 von 10 Stempeln");
    expect(de.ofTarget(40, 100, guestUnitNames(miles, "de"))).toBe("40 von 100 Seemeilen");
    expect(de.ofTarget(0, 1, guestUnitNames(mills, "de"))).toBe("0 von 1 Mühlrad");
    // English has no case: unchanged.
    expect(getLoyaltyStrings("en").ofTarget(3, 10, guestUnitNames(stamps, "en"))).toBe("3 of 10 stamps");
  });
});

describe("a day from the embed's address (S3CF-02)", () => {
  const today = "2026-10-12";
  it("is kept from today to the end of the booking window", () => {
    expect(selectionDayInWindow("2026-10-12", 60, today)).toBe(true);
    expect(selectionDayInWindow("2026-12-11", 60, today)).toBe(true);
    expect(selectionDayInWindow("2027-06-01", null, today)).toBe(true);
  });

  it("is dropped before today or past the window", () => {
    expect(selectionDayInWindow("2026-10-09", 60, today)).toBe(false);
    expect(selectionDayInWindow("2026-12-12", 60, today)).toBe(false);
  });
});
