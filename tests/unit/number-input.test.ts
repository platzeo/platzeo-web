/**
 * The rule for number fields of the admin (AC-119, AC-122, V2G-203): what was
 * typed is read as it stands or refused with a sentence. Nothing is dropped,
 * clamped or replaced by a default.
 */
import { describe, expect, it } from "vitest";
import { formatNumberDe, numberProblem, numberToText, numberValue, parseNumberInput } from "@/lib/number-input";

const value = (text: string, rule = {}) => {
  const parsed = parseNumberInput(text, rule);
  return parsed.ok ? parsed.value : `refused:${parsed.problem}`;
};

describe("whole-number fields", () => {
  it("reads digits, with blanks around them", () => {
    expect(value("120")).toBe(120);
    expect(value("  7 ")).toBe(7);
    expect(value("007")).toBe(7);
    expect(value("0")).toBe(0);
  });

  it("reads German grouping points", () => {
    expect(value("1.000")).toBe(1000);
    expect(value("1.000.000")).toBe(1_000_000);
    expect(value("12.345")).toBe(12345);
  });

  it("refuses a sign instead of dropping it", () => {
    // The old field turned "-5" into 5 and added five points.
    expect(value("-5", { min: 0 })).toBe("refused:sign");
    expect(value("-5")).toBe("refused:sign");
    expect(value("+5", { min: 1 })).toBe("refused:sign");
    expect(value("−5", { min: 0 })).toBe("refused:sign");
    expect(numberProblem("-5", { min: 1, max: 100 })).toBe(
      "Bitte eine Zahl ohne Vorzeichen eingeben. Negative Werte sind hier nicht möglich.",
    );
  });

  it("refuses a decimal instead of gluing the digits together", () => {
    // The old field turned "2,7" and "2.7" into 27 and "5,5" into 55.
    expect(value("2,7")).toBe("refused:decimal");
    expect(value("2.7")).toBe("refused:decimal");
    expect(value("5,5", { min: 0, max: 1_000_000 })).toBe("refused:decimal");
    expect(value("1,0")).toBe("refused:decimal");
    expect(numberProblem("2,7")).toBe("Bitte eine ganze Zahl eingeben, ohne Komma.");
  });

  it("refuses what is not a number", () => {
    for (const text of ["abc", "12a", "1e3", "0x10", "1 000", "1,2,3", "1..2", ".", ",", "-", "1.00.000", "٣"]) {
      expect(value(text), text).toMatch(/^refused:(format|sign)$/);
    }
    expect(numberProblem("12a")).toBe("Bitte eine ganze Zahl nur aus Ziffern eingeben.");
  });

  it("refuses a value outside the range instead of moving it to the limit", () => {
    // 150 % was saved as 100 %, 2000000 as 1000000, 5000 as 1000.
    expect(value("150", { min: 1, max: 100 })).toBe("refused:max");
    expect(value("2000000", { min: 0, max: 1_000_000 })).toBe("refused:max");
    expect(value("5000", { min: 0, max: 1000 })).toBe("refused:max");
    expect(value("0", { min: 1, max: 100 })).toBe("refused:min");
    expect(value("100", { min: 1, max: 100 })).toBe(100);
    expect(value("1", { min: 1, max: 100 })).toBe(1);
    expect(numberProblem("150", { min: 1, max: 100 })).toBe("Bitte eine Zahl von 1 bis 100 eingeben.");
    expect(numberProblem("2000000", { min: 0, max: 1_000_000 })).toBe("Bitte eine Zahl von 0 bis 1.000.000 eingeben.");
    expect(numberProblem("0", { min: 1 })).toBe("Bitte mindestens 1 eingeben.");
    expect(numberProblem("11", { max: 10 })).toBe("Bitte höchstens 10 eingeben.");
  });

  it("refuses a number too long to be exact", () => {
    expect(value("99999999999999999999")).toBe("refused:max");
    expect(value("99999999999999999999", { max: 10 })).toBe("refused:max");
  });

  it("keeps an empty field empty, or refuses it where a value is required", () => {
    // An emptied "Punkte pro Besuch" was saved as 1.
    expect(value("")).toBeNull();
    expect(value("   ")).toBeNull();
    expect(value("", { required: true })).toBe("refused:empty");
    expect(numberProblem("", { required: true })).toBe("Bitte eine Zahl eingeben.");
  });

  it("takes a minus where the field goes below zero", () => {
    expect(value("-5", { min: -10, max: 10 })).toBe(-5);
    expect(value("−5", { min: -10 })).toBe(-5);
    expect(value("-11", { min: -10, max: 10 })).toBe("refused:min");
    expect(value("+5", { min: -10 })).toBe("refused:sign");
    expect(Object.is(value("-0", { min: -10 }), 0)).toBe(true);
  });

  it("checks steps where the field has them", () => {
    expect(value("45", { min: 15, max: 720, step: 15 })).toBe(45);
    expect(value("50", { min: 15, max: 720, step: 15 })).toBe("refused:step");
    expect(numberProblem("50", { step: 15 })).toBe("Bitte in Schritten von 15 eingeben.");
  });
});

describe("fields with decimals", () => {
  const euro = { min: 0, max: 10_000, decimals: 2 };

  it("reads the German comma", () => {
    expect(value("12,5", euro)).toBe(12.5);
    expect(value("12,50", euro)).toBe(12.5);
    expect(value("0,05", euro)).toBe(0.05);
    expect(value("7", euro)).toBe(7);
    expect(value("1.250,50", euro)).toBe(1250.5);
  });

  it("reads a point that cannot be a grouping point", () => {
    expect(value("12.5", euro)).toBe(12.5);
    expect(value("12.50", euro)).toBe(12.5);
    expect(value("0.5", euro)).toBe(0.5);
  });

  it("asks instead of guessing when a point can mean both", () => {
    expect(value("1.500", euro)).toBe("refused:ambiguous");
    expect(numberProblem("1.500", euro)).toBe("„1.500“ ist nicht eindeutig. Bitte schreiben Sie 1500 oder 1,5.");
    // Two points can only group.
    expect(value("1.500.000", { decimals: 2 })).toBe(1_500_000);
  });

  it("refuses more decimals than the field takes instead of rounding", () => {
    expect(value("12,505", euro)).toBe("refused:decimals");
    expect(value("0.500", euro)).toBe("refused:decimals");
    expect(numberProblem("12,505", euro)).toBe("Bitte höchstens 2 Stellen nach dem Komma eingeben.");
    expect(numberProblem("1,25", { decimals: 1 })).toBe("Bitte höchstens eine Stelle nach dem Komma eingeben.");
  });

  it("refuses broken spellings", () => {
    for (const text of ["12,", ",5", "1,2,3", "1,250.50", "12,5.0", "1.25,5", "12 €"]) {
      expect(value(text, euro), text).toBe("refused:format");
    }
    expect(numberProblem("12,", euro)).toBe("Bitte eine Zahl eingeben, zum Beispiel 12,50.");
  });

  it("refuses a sign and a value outside the range", () => {
    expect(value("-1,50", euro)).toBe("refused:sign");
    expect(value("10000,01", euro)).toBe("refused:max");
    expect(numberProblem("10000,01", euro)).toBe("Bitte eine Zahl von 0 bis 10.000 eingeben.");
  });
});

describe("helpers", () => {
  it("numberValue gives the value or null", () => {
    expect(numberValue("12", { min: 1 })).toBe(12);
    expect(numberValue("0", { min: 1 })).toBeNull();
    expect(numberValue("")).toBeNull();
  });

  it("writes a stored value the way the field reads it", () => {
    expect(numberToText(1000)).toBe("1000");
    expect(numberToText(null)).toBe("");
    expect(numberToText(12.5, 2)).toBe("12,50");
    expect(value(numberToText(12.5, 2), { decimals: 2 })).toBe(12.5);
    expect(formatNumberDe(1_000_000)).toBe("1.000.000");
  });
});
