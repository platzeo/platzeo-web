import { describe, expect, it } from "vitest";
import { vatText } from "@/lib/payments/vat";

describe("the VAT of what a guest buys", () => {
  it("is included, or not charged by a small business, in the guest's language", () => {
    const plain = (small: boolean, lang: "de" | "en") => vatText(small, lang).replace(/\u00a0/g, " ");
    expect([plain(false, "de"), plain(false, "en")]).toEqual(["inkl. MwSt.", "incl. VAT"]);
    expect(plain(true, "de")).toBe("Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.");
    expect(plain(true, "en")).toBe("No VAT is charged under § 19 of the German VAT Act.");
  });
});
