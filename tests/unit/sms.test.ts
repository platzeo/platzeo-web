/** Text messages: which numbers get one, under which sender, and that a text stays one message. */
import { describe, expect, it } from "vitest";
import { checkSender, defaultSender, gsmLength, gsmText, guestText, mobileNumber, wantsText, SMS_OFF, type TextFacts } from "@/lib/sms/rules";

describe("numbers", () => {
  it("takes mobile numbers of the three countries, however they are typed", () => {
    for (const typed of ["0151 23456789", "+49 151 23456789", "0049 (0)151/234567-89", "+49 (0) 151 23456789", "+49 0151 23456789"]) {
      expect(mobileNumber(typed, "DE"), typed).toEqual({ number: "4915123456789", country: "DE" });
    }
    expect(mobileNumber("0664 1234567", "AT")).toEqual({ number: "436641234567", country: "AT" });
    expect(mobileNumber("079 123 45 67", "CH")).toEqual({ number: "41791234567", country: "CH" });
    expect(mobileNumber("+41 79 123 45 67", "DE")).toEqual({ number: "41791234567", country: "CH" });
  });

  it("takes no landline, no other country and nothing that is no number", () => {
    for (const typed of ["030 1234567", "+49 5121 9570705", "+33 6 12345678", "+1 202 5550143", "15123456789", "0151 234", "0161 1234567", "0164 12345678", "0168 12345678", "0169 12345678", "+41 74 123 45 67", "+43 720 123456", "Anna", "", null]) {
      expect(mobileNumber(typed, "DE"), String(typed)).toBeNull();
    }
  });
});

describe("the sender", () => {
  it("is made of the restaurant's name and of no other", () => {
    expect(defaultSender("Zum Goldenen Löwen")).toBe("ZumGoldenen");
    expect(defaultSender("寿司")).toBe("Platzeo");
    expect(checkSender(" Goldloewen ", "Zum Goldenen Löwen")).toEqual({ sender: "Goldloewen" });
    expect(checkSender("Löwen", "Zum Goldenen Löwen")).toEqual({ sender: "Loewen" });
    expect(checkSender("Sparkasse", "Zum Goldenen Löwen")).toHaveProperty("problem");
    expect(checkSender("110", "Bar 110")).toHaveProperty("problem");
  });
});

describe("the text", () => {
  const facts: TextFacts = {
    kind: "reservation.confirmed",
    lang: "de",
    restaurantName: "Rosmarin",
    restaurantPhone: "+49 30 1234567",
    date: "2027-01-15",
    time: "19:00",
    partySize: 4,
    day: "tomorrow",
    url: "https://rosmarin.platzeo.de/r/0123456789abcdefghijkl",
  };

  it("says what stands and where to change it", () => {
    expect(guestText(facts)).toBe(
      "Rosmarin: Ihr Tisch ist reserviert: Fr, 15.1., 19:00 Uhr, 4 Personen. Ändern oder absagen: https://rosmarin.platzeo.de/r/0123456789abcdefghijkl",
    );
  });

  // Long names, a long address, letters outside the alphabet of a text.
  const long = {
    ...facts,
    restaurantName: "Wirtshaus „Zum fröhlichen Landmann“ 寿司",
    url: "https://wirtshaus-zum-froehlichen-landmann.platzeo.de/r/0123456789abcdefghijkl",
  };
  /** The texts are written out and their lengths counted by hand, so the counter is not checked with itself. */
  it.each([
    [
      { kind: "reservation.confirmed" } as const,
      "Ihr Tisch ist reserviert: Fr, 15.1., 19:00 Uhr, 4 Personen. Ändern oder absagen: https://wirtshaus-zum-froehlichen-landmann.platzeo.de/r/0123456789abcdefghijkl",
      159,
    ],
    [
      { kind: "reservation.cancelled", url: null } as const,
      "Wirtshaus \"Zum fröhlichen Landmann\": Ihre Reservierung am Fr, 15.1., 19:00 Uhr ist storniert. Fragen: +49 30 1234567",
      116,
    ],
    [
      { kind: "reservation.changed", lang: "en" } as const,
      "Your reservation has changed. Now: Fri 15 Jan, 19:00, 4 guests. Change or cancel: https://wirtshaus-zum-froehlichen-landmann.platzeo.de/r/0123456789abcdefghijkl",
      160,
    ],
  ])("fit into one message with the facts and the link whole: %o", (part, text, length) => {
    expect([...text]).toHaveLength(length);
    expect(guestText({ ...long, ...part })).toBe(text);
  });

  it("counts characters that take two places, and no others, twice", () => {
    expect(gsmLength("Grüße")).toBe(5);
    expect(gsmLength("[5 €]")).toBe(8);
    expect(gsmText("„Ça va“ – 寿司…")).toBe('"Ça va" - ...');
  });
});

it("sends changes as a text only when the visit is today or tomorrow", () => {
  const now = new Date("2027-01-14T12:00:00Z");
  const on = { ...SMS_OFF, changes: true };
  expect(wantsText(on, "reservation.cancelled", "2027-01-15", now)).toBe(true);
  expect(wantsText(on, "reservation.changed", "2027-01-16", now)).toBe(false);
  expect(wantsText(on, "reservation.confirmed", "2027-01-15", now)).toBe(false);
});
