import { describe, expect, it } from "vitest";
import { splitGuestText } from "@/lib/guest-text";

describe("splitGuestText", () => {
  it.each([
    ["Anna Schmidt", "Anna Schmidt", ""],
    ["Anna Schmidt 0611 123 45", "Anna Schmidt", "0611 123 45"],
    ["+49 (0)611 / 12345 Schmidt", "Schmidt", "+49 (0)611 / 12345"],
    ["0611", "", "0611"],
    // Too short for a number, and digits inside an address.
    ["Tisch 7", "Tisch 7", ""],
    ["anna1987@example.de", "anna1987@example.de", ""],
  ])("%s", (text, name, phone) => {
    expect(splitGuestText(text)).toEqual({ name, phone });
  });
});
