import { describe, expect, it } from "vitest";
import { matchesSearch, parseSearch, phoneDigits } from "@/lib/search";
import {
  WALKIN_GUEST_EMAIL,
  displayEmail,
  isPlaceholderEmail,
  isWalkInEmail,
  phoneOnlyGuestEmail,
} from "@/lib/guest-placeholder";

// AO-26: the spellings staff actually type.
describe("matchesSearch", () => {
  const mueller = ["Jürgen", "Weißmüller", "juergen.weissmueller@example.com"];
  const oeztuerk = ["Çağla", "Öztürk", "cagla.oeztuerk@example.com"];
  const oconnor = ["Zoë", "O'Connor", "zoe.oconnor@example.com"];
  const anna = ["Anna", "Schmidt", "anna.schmidt@example.com"];

  it("finds umlauts typed without dots or as ae, oe, ue, ss", () => {
    expect(matchesSearch("weissmuller", mueller)).toBe(true);
    expect(matchesSearch("weissmueller", mueller)).toBe(true);
    expect(matchesSearch("Weißmüller", mueller)).toBe(true);
    expect(matchesSearch("muller", ["Thomas", "Müller"])).toBe(true);
    expect(matchesSearch("mueller", ["Thomas", "Müller"])).toBe(true);
    expect(matchesSearch("ozturk", oeztuerk)).toBe(true);
    expect(matchesSearch("cagla", oeztuerk)).toBe(true);
    expect(matchesSearch("lukasz", ["Łukasz", "Wójcik"])).toBe(true);
  });

  it("does not care which apostrophe the keyboard produced", () => {
    expect(matchesSearch("O’Connor", oconnor)).toBe(true);
    expect(matchesSearch("o'connor", oconnor)).toBe(true);
    expect(matchesSearch("oconnor", oconnor)).toBe(true);
    expect(matchesSearch("zoe", oconnor)).toBe(true);
  });

  it("takes the words in any order and ignores spaces around them", () => {
    expect(matchesSearch("schmidt anna", anna)).toBe(true);
    expect(matchesSearch(" anna ", anna)).toBe(true);
    expect(matchesSearch("anna schmitt", anna)).toBe(false);
    expect(matchesSearch("", anna)).toBe(true);
  });

  it("finds a phone number in any notation", () => {
    const phone = "+49 176 20000013";
    expect(matchesSearch("+4917620000013", anna, phone)).toBe(true);
    expect(matchesSearch("0176", anna, phone)).toBe(true);
    expect(matchesSearch("0176 2000", anna, phone)).toBe(true);
    expect(matchesSearch("017620000013", anna, phone)).toBe(true);
    expect(matchesSearch("0171", anna, phone)).toBe(false);
    expect(matchesSearch("0176", anna, "")).toBe(false);
  });

  it("normalises the country prefix", () => {
    expect(phoneDigits("+49 (176) 2000-0013")).toBe("017620000013");
    expect(phoneDigits("0049 176 20000013")).toBe("017620000013");
    expect(phoneDigits("0176/20000013")).toBe("017620000013");
    expect(parseSearch("0176").phone).toBe("0176");
    expect(parseSearch("anna").phone).toBeNull();
  });
});

// AO-08, AO-37: guests without an address.
describe("placeholder addresses", () => {
  it("recognises them, old walk-in addresses included", () => {
    expect(isPlaceholderEmail(WALKIN_GUEST_EMAIL)).toBe(true);
    expect(isPlaceholderEmail("1791416700001@walkin.platzeo.de")).toBe(true);
    expect(isPlaceholderEmail("tel-069123456-meier-anna@platzeo.invalid")).toBe(true);
    expect(isPlaceholderEmail("")).toBe(true);
    expect(isPlaceholderEmail("anna.schmidt@example.com")).toBe(false);
    expect(isWalkInEmail("1791416700001@walkin.platzeo.de")).toBe(true);
    expect(isWalkInEmail("tel-069123456-meier-anna@platzeo.invalid")).toBe(false);
    expect(displayEmail(WALKIN_GUEST_EMAIL)).toBe("");
    expect(displayEmail("anna.schmidt@example.com")).toBe("anna.schmidt@example.com");
  });

  it("keys a caller by number and name", () => {
    const a = phoneOnlyGuestEmail("+49 69 123456", "Anna", "Meier");
    expect(a).toBe("tel-069123456-meier-anna@platzeo.invalid");
    expect(phoneOnlyGuestEmail("069 / 12 34 56", "anna", "MEIER")).toBe(a);
    expect(phoneOnlyGuestEmail("069 123456", "Bernd", "Schulz")).not.toBe(a);
    expect(phoneOnlyGuestEmail("12", "Anna", "Meier")).toBeNull();
    expect(phoneOnlyGuestEmail("", "Anna", "Meier")).toBeNull();
  });
});
