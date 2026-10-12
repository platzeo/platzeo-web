import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/booking-styling";
import { PLATZEO_MAIL_GREEN, applyMailBrand, mailAccentColor, mailLogoUrl } from "@/lib/email/brand";
import { bookingConfirmedHtml } from "@/lib/email/templates";

const BASE = "https://platzeo.de";

const mail = () =>
  bookingConfirmedHtml({
    lang: "de",
    guestName: "Greta Gast",
    restaurantName: "Hafenküche",
    restaurantAddress: "Am Kai 1, 20457 Hamburg",
    restaurantPhone: "+49 40 123456",
    date: "Freitag, 16. Oktober 2026",
    time: "19:00",
    partySize: 2,
    manageUrl: "https://hafenkueche.platzeo.de/manage?token=abc",
  });

describe("the restaurant's colour in a mail", () => {
  it("is used as it is when white text can be read on it", () => {
    for (const colour of ["#14422b", "#0f4c5c", "#7a4a21", "#000000"]) {
      expect(mailAccentColor(colour), colour).toBe(colour);
    }
    expect(mailAccentColor("#0F4C5C")).toBe("#0f4c5c");
  });

  it("is darkened until headline, links and the button's white text have 4.5:1", () => {
    for (const colour of ["#d9477a", "#b8860b", "#ffd400", "#ffffff", "#c2553f", "#7fd1ae"]) {
      const accent = mailAccentColor(colour)!;
      expect(contrastRatio(accent, "#ffffff"), `${colour} -> ${accent}`).toBeGreaterThanOrEqual(4.5);
    }
    // No more than needed: a colour just below the mark stays close to itself.
    expect(mailAccentColor("#c2553f")).not.toBe("#000000");
  });

  it("is nothing for a value that is no colour", () => {
    for (const value of [null, undefined, "", "red", "#fff", "#12345g", "javascript:alert(1)"]) {
      expect(mailAccentColor(value), String(value)).toBeNull();
    }
  });
});

describe("the restaurant's logo in a mail", () => {
  it("is an uploaded raster image of this app, with its full address", () => {
    // An uploaded logo is WebP; the mail takes its PNG copy (LG-05).
    expect(mailLogoUrl("/uploads/abc/logo.webp", BASE, "abc")).toBe("https://platzeo.de/uploads/abc/logo.mail.png");
    expect(mailLogoUrl("/uploads/abc/logo.webp?v=17", BASE, "abc")).toBe("https://platzeo.de/uploads/abc/logo.mail.png?v=17");
    expect(mailLogoUrl("/uploads/abc/logo.png", BASE, "abc")).toBe("https://platzeo.de/uploads/abc/logo.png");
    expect(mailLogoUrl("/uploads/abc/logo.jpeg", "http://localhost:3000", "abc")).toBe("http://localhost:3000/uploads/abc/logo.jpeg");
    expect(mailLogoUrl("/logos/platzeo-header.png", BASE, "abc")).toBe("https://platzeo.de/logos/platzeo-header.png");
  });

  it("is never an SVG, an address of another server or something that is no address", () => {
    for (const value of [null, "", "/logos/platzeo-icon-green.svg", "https://cdn.example/logo.svg", "https://cdn.example/logo.png", "http://cdn.example/logo.png", "//cdn.example/logo.png", "/uploads/../admin/logo.png", "/elsewhere/logo.png", "javascript:alert(1)", "data:image/png;base64,AAAA", "logo"]) {
      expect(mailLogoUrl(value, BASE, "abc"), String(value)).toBeNull();
    }
  });

  it("is never an upload of another restaurant, even when the row still holds one (S3CE-03)", () => {
    for (const value of ["/uploads/other/logo.webp", "/uploads/other/logo.webp?v=3", "/uploads/abcd/logo.png", "/uploads/other/abc/logo.png"]) {
      expect(mailLogoUrl(value, BASE, "abc"), value).toBeNull();
    }
  });
});

describe("a guest mail in the restaurant's look", () => {
  it("keeps the platzeo look without a restaurant", () => {
    const html = mail();
    expect(applyMailBrand(html, null, BASE)).toBe(html);
    expect(html).toContain("/logos/platzeo-header.png");
    expect(html.toLowerCase()).toContain(PLATZEO_MAIL_GREEN);
  });

  it("takes the colour for headline, button and links", () => {
    const html = applyMailBrand(mail(), { restaurantId: "r1", name: "Hafenküche", primaryColor: "#0f4c5c", logoUrl: null }, BASE);
    expect(html.toLowerCase()).not.toContain(PLATZEO_MAIL_GREEN);
    expect(html).toContain("background-color:#0f4c5c");
    // No logo a mail client can show: the header stays as it is.
    expect(html).toContain("/logos/platzeo-header.png");
  });

  it("shows the logo with the name when there is one a mail client can show", () => {
    const html = applyMailBrand(mail(), { restaurantId: "r1", name: "Hafen & Küche <b>", primaryColor: "#0f4c5c", logoUrl: "/uploads/r1/logo.webp" }, BASE);
    expect(html).not.toContain("/logos/platzeo-header.png");
    expect(html).toContain('src="https://platzeo.de/uploads/r1/logo.mail.png"');
    expect(html).not.toContain("logo.webp");
    expect(html).toContain("Hafen &amp; Küche &lt;b&gt;");
    // The footer still says who runs the service.
    expect(html).toContain("platzeo.de");
  });

  it("keeps the platzeo header when the logo is another restaurant's upload (S3CE-03)", () => {
    const html = applyMailBrand(mail(), { restaurantId: "r1", name: "Hafenküche", primaryColor: null, logoUrl: "/uploads/r2/logo.webp?v=9" }, BASE);
    expect(html).not.toContain("/uploads/r2/");
    expect(html).toBe(mail());
  });

  it("keeps the header for an SVG logo and the green for a broken colour", () => {
    const html = applyMailBrand(mail(), { restaurantId: "r1", name: "Alte Mühle", primaryColor: "braun", logoUrl: "/logos/platzeo-icon-green.svg" }, BASE);
    expect(html).toBe(mail());
  });
});
