/**
 * The privacy sentence under the guest forms of a booking page (finding
 * M-015): it names the restaurant, links the restaurant's own privacy policy
 * when there is one and Platzeo's notice when there is none, in German and
 * English.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PrivacyNote, usablePrivacyUrl } from "@/components/booking/privacy-note";

const html = (props: Parameters<typeof PrivacyNote>[0]) => renderToStaticMarkup(createElement(PrivacyNote, props));

describe("PrivacyNote", () => {
  it("links the restaurant's own privacy policy when one is set", () => {
    const out = html({ lang: "de", purpose: "reservation", restaurantName: "Alte Mühle", privacyUrl: " https://alte-muehle.test/datenschutz " });
    expect(out).toContain("Ihre Angaben erhält Alte Mühle, um Ihre Reservierung zu bearbeiten.");
    expect(out).toContain('href="https://alte-muehle.test/datenschutz"');
    expect(out).not.toContain("Platzeo");
  });

  it("names Platzeo as the processor and links its notice for a restaurant without a link", () => {
    for (const privacyUrl of [null, undefined, "", "alte-muehle.test/datenschutz", "javascript:alert(1)"]) {
      const out = html({ lang: "de", purpose: "reservation", restaurantName: "Neue Stube", privacyUrl });
      expect(out).toContain("Ihre Angaben erhält Neue Stube, um Ihre Reservierung zu bearbeiten.");
      expect(out).toContain("im Auftrag des Restaurants");
      expect(out).toMatch(/href="[^"]+\/datenschutz"[^>]*>Datenschutzhinweise von Platzeo</);
      expect(out).not.toContain("javascript:");
    }
  });

  it("speaks English on an English page and has a sentence for each form", () => {
    expect(html({ lang: "en", purpose: "reservation", restaurantName: "The Green Fork" })).toContain(
      "Your details go to The Green Fork to handle your reservation. Platzeo provides this form",
    );
    expect(html({ lang: "en", purpose: "signup", restaurantName: "The Green Fork" })).toContain("to handle your sign-up.");
    expect(html({ lang: "de", purpose: "signup", restaurantName: "Linde" })).toContain("um Ihre Anmeldung zu bearbeiten.");
    expect(html({ lang: "de", purpose: "booking", restaurantName: "Linde" })).toContain("um Ihre Buchung zu bearbeiten.");
  });

  it("falls back to 'das Restaurant' without a name", () => {
    expect(html({ lang: "de", purpose: "booking", restaurantName: "  " })).toContain("Ihre Angaben erhält das Restaurant,");
    expect(html({ lang: "en", purpose: "booking" })).toContain("Your details go to the restaurant ");
  });

  it("accepts only http and https addresses", () => {
    expect(usablePrivacyUrl("https://a.test/x")).toBe("https://a.test/x");
    expect(usablePrivacyUrl("ftp://a.test/x")).toBeNull();
    expect(usablePrivacyUrl("https://a.test/x y")).toBeNull();
  });
});
