/**
 * The table pickers called a table for 6 to 8 guests "Überdimensioniert für
 * 6P": they compared the party with the table's maximum instead of with the
 * range the restaurant gave it.
 */
import { describe, expect, it } from "vitest";
import { tableFit, tableFitNote } from "@/lib/table-fit";

describe("how a table's capacity relates to a party", () => {
  it("a party inside the table's own range fits, at either end of it", () => {
    expect(tableFit(6, 8, 6)).toBe("fits");
    expect(tableFit(6, 8, 7)).toBe("fits");
    expect(tableFit(6, 8, 8)).toBe("fits");
    expect(tableFit(2, 4, 2)).toBe("fits");
    expect(tableFit(4, 4, 4)).toBe("fits");
  });

  it("a party below the table's minimum makes the table too large", () => {
    expect(tableFit(6, 8, 5)).toBe("too_large");
    expect(tableFit(4, 6, 1)).toBe("too_large");
  });

  it("a party above the table's maximum makes the table too small", () => {
    expect(tableFit(6, 8, 9)).toBe("too_small");
    expect(tableFit(2, 2, 3)).toBe("too_small");
  });

  it("without a party size nothing is judged", () => {
    expect(tableFit(6, 8, 0)).toBe("fits");
    expect(tableFit(6, 8, Number.NaN)).toBe("fits");
  });

  it("only a table that does not fit gets a hint", () => {
    expect(tableFitNote("fits", 6)).toBeNull();
    expect(tableFitNote("too_large", 2)).toBe("Zu groß für 2P");
    expect(tableFitNote("too_small", 9)).toBe("Zu klein für 9P");
  });
});
