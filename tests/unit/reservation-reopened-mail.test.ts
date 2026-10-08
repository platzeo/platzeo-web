/**
 * "Ihre Anfrage ist wieder offen" takes back what the guest holds: a
 * refusal, the guest's own cancellation, or the notice that the request ran
 * out (finding S2CH-2). It used to speak of a refusal in all three cases.
 */
import { describe, expect, it } from "vitest";
import { htmlToText } from "@/lib/email/text";
import { reservationReopenedHtml, type ReservationReopenedMail } from "@/lib/email/reservation-reopened";

const mail: ReservationReopenedMail = {
  restaurantId: "00000000-0000-4000-8000-000000000001",
  guestEmail: "gisela@platzeo-test.example",
  guestFirstName: "Gisela",
  guestLastName: "Gast",
  restaurantName: "Neue Stube",
  date: "2026-10-16",
  time: "19:00:00",
  partySize: 4,
};

const REFUSAL = /Absage|could not be accepted/;

describe("the mail about a reopened request", () => {
  it("speaks of the refusal only when the restaurant had declined", () => {
    for (const lang of ["de", "en"]) {
      expect(htmlToText(reservationReopenedHtml({ ...mail, lang })), lang).toMatch(REFUSAL);
      expect(htmlToText(reservationReopenedHtml({ ...mail, lang, ending: "declined" })), lang).toMatch(REFUSAL);
      for (const ending of ["guest", "expired"] as const) {
        expect(htmlToText(reservationReopenedHtml({ ...mail, lang, ending })), `${lang} ${ending}`).not.toMatch(REFUSAL);
      }
    }
  });

  it("names the guest's own cancellation and the expiry, in German and in English", () => {
    const text = (lang: string, ending: "guest" | "expired") => htmlToText(reservationReopenedHtml({ ...mail, lang, ending }));
    expect(text("de", "guest")).toContain("Ihre Stornierung der Anfrage gilt damit nicht mehr.");
    expect(text("en", "guest")).toContain("Your cancellation of the request no longer applies.");
    expect(text("de", "expired")).toContain("Die Nachricht, dass Ihre Anfrage verfallen ist, gilt nicht mehr.");
    expect(text("en", "expired")).toContain("The message that your request had expired no longer applies.");
    // Every variant still says that the table is not reserved yet.
    expect(text("de", "guest")).toContain("Der Tisch ist damit noch nicht reserviert.");
    expect(text("en", "expired")).toContain("This does not reserve the table yet.");
  });
});
