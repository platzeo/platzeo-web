/**
 * M-015: the Impressum Platzeo generates from a restaurant's facts, the
 * rule that going live needs an Impressum, and the switch that keeps the
 * generated privacy notice hidden until the owner approves its text.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  compactImpressum,
  hasImprint,
  impressumComplete,
  impressumFromProfile,
  impressumMissing,
  impressumSchema,
  type ImpressumData,
} from "@/lib/legal/impressum";
import { isGeneratedPrivacyUrl } from "@/lib/legal/generated-privacy";
import { guestLegalLinks, privacyTemplateEnabled } from "@/lib/legal/links";
import { goLiveProblem, guideSteps, openSetupSteps, statusAfterUnlock } from "@/lib/organisation/setup";
import { PrivacyNote } from "@/components/booking/privacy-note";
import { restaurantUpdateSchema } from "@/lib/validations";

const soleTrader: ImpressumData = {
  legalName: "Maria Muster",
  legalForm: "einzelunternehmen",
  street: "Hauptstraße 1",
  postalCode: "31134",
  city: "Hildesheim",
  phone: "+49 5121 123456",
  email: "kontakt@linde.example",
};

const gmbh: ImpressumData = {
  ...soleTrader,
  legalName: "Linde Gastro GmbH",
  legalForm: "gmbh",
  representative: "Geschäftsführerin Maria Muster",
  registerCourt: "Amtsgericht Hildesheim",
  registerNumber: "HRB 12345",
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("generated Impressum: what a complete one needs (§ 5 DDG)", () => {
  it("is complete for a sole trader with name, form, address, phone and e-mail", () => {
    expect(impressumMissing(soleTrader)).toEqual([]);
    expect(impressumComplete(soleTrader)).toBe(true);
  });

  it("names every missing required field, in form order", () => {
    expect(impressumMissing(null)).toEqual(["legalName", "legalForm", "street", "postalCode", "city", "phone", "email"]);
    expect(impressumMissing({ ...soleTrader, email: " " })).toEqual(["email"]);
  });

  it("asks a company for its representative and its register entry", () => {
    expect(impressumMissing(gmbh)).toEqual([]);
    expect(impressumMissing({ ...gmbh, representative: "" })).toEqual(["representative"]);
    expect(impressumMissing({ ...gmbh, registerCourt: "", registerNumber: "" })).toEqual(["registerCourt", "registerNumber"]);
    // A GbR is not registered, but a half register entry is completed.
    expect(impressumMissing({ ...soleTrader, legalForm: "gbr", representative: "Anna und Ben Muster" })).toEqual([]);
    expect(impressumMissing({ ...soleTrader, registerNumber: "HRA 1" })).toEqual(["registerCourt"]);
  });

  it("refuses malformed values and unknown keys, accepts empty ones", () => {
    expect(impressumSchema.safeParse({ email: "kein-at" }).success).toBe(false);
    expect(impressumSchema.safeParse({ vatId: "123" }).success).toBe(false);
    expect(impressumSchema.safeParse({ legalForm: "plc" }).success).toBe(false);
    expect(impressumSchema.safeParse({ ...soleTrader, extra: "x" }).success).toBe(false);
    expect(impressumSchema.safeParse({ email: "", vatId: "", legalForm: "" }).success).toBe(true);
    expect(restaurantUpdateSchema.safeParse({ impressum: gmbh }).success).toBe(true);
    expect(restaurantUpdateSchema.safeParse({ impressum: null }).success).toBe(true);
  });

  it("stores no empty strings, and an emptied form clears the column", () => {
    expect(compactImpressum({ ...soleTrader, vatId: " ", country: "" })).toEqual(soleTrader);
    expect(compactImpressum({ legalName: " ", email: "" })).toBeNull();
  });

  it("counts an own link or complete facts as an Impressum", () => {
    expect(hasImprint({ impressumUrl: "https://linde.example/impressum" })).toBe(true);
    expect(hasImprint({ impressumUrl: "linde.example/impressum" })).toBe(false);
    expect(hasImprint({ impressum: soleTrader })).toBe(true);
    expect(hasImprint({ impressum: { ...soleTrader, phone: "" } })).toBe(false);
    expect(hasImprint({ impressum: { legalName: 5 } })).toBe(false);
  });
});

describe("going live needs an Impressum", () => {
  const ready = { status: "setup", hasHours: true, hasTables: true, bookingPageActive: false };

  it("refuses without one and names it", () => {
    const problem = goLiveProblem({ ...ready, hasImprint: false });
    expect(problem?.missing).toEqual(["imprint"]);
    expect(problem?.message).toMatch(/^Vor dem Einschalten fehlt noch: ein Impressum/);
    expect(goLiveProblem({ ...ready, hasHours: false, hasTables: false, hasImprint: false })?.message).toMatch(
      /^Vor dem Einschalten fehlen noch: Öffnungszeiten, mindestens ein Tisch und ein Impressum/,
    );
    expect(goLiveProblem({ ...ready, hasImprint: true })).toBeNull();
  });

  it("is a step of the guide in setup, and only there", () => {
    expect(guideSteps({ ...ready, hasImprint: false })?.map((s) => s.id)).toEqual(["hours", "tables", "imprint", "bookingPage"]);
    expect(guideSteps({ ...ready, status: "active", bookingPageActive: true, hasImprint: false })).toBeNull();
    expect(openSetupSteps({ ...ready, hasImprint: false })).toEqual(["imprint", "bookingPage"]);
  });

  it("does not hold back a restaurant whose lock is lifted", () => {
    expect(statusAfterUnlock(null, { hasHours: true, hasTables: true })).toBe("active");
  });
});

describe("links of the guest pages", () => {
  const base = { slug: "linde", impressumUrl: null, privacyUrl: null };

  it("prefer the restaurant's own links", () => {
    vi.stubEnv("NEXT_PUBLIC_PRIVACY_TEMPLATE", "on");
    expect(
      guestLegalLinks({ ...base, impressum: soleTrader, impressumUrl: "https://linde.example/i", privacyUrl: "https://linde.example/p" }),
    ).toEqual({ impressumUrl: "https://linde.example/i", privacyUrl: "https://linde.example/p" });
  });

  it("link the generated Impressum once its facts are complete", () => {
    expect(guestLegalLinks({ ...base, impressum: soleTrader }).impressumUrl).toMatch(/^https?:\/\/linde\.[^/]+\/impressum$/);
    expect(guestLegalLinks({ ...base, impressum: { ...soleTrader, city: "" } }).impressumUrl).toBeNull();
  });

  it("hide the generated privacy notice while the switch is off", () => {
    vi.stubEnv("NEXT_PUBLIC_PRIVACY_TEMPLATE", "");
    expect(privacyTemplateEnabled()).toBe(false);
    expect(guestLegalLinks({ ...base, impressum: soleTrader }).privacyUrl).toBeNull();
    vi.stubEnv("NEXT_PUBLIC_PRIVACY_TEMPLATE", "on");
    expect(guestLegalLinks({ ...base, impressum: soleTrader }).privacyUrl).toMatch(/^https?:\/\/linde\.[^/]+\/datenschutz$/);
    // Without the facts the notice could not name the controller.
    expect(guestLegalLinks({ ...base, impressum: null }).privacyUrl).toBeNull();
  });
});

describe("the booking form's sentence stays true with the generated notice", () => {
  const html = (privacyUrl: string | null) =>
    renderToStaticMarkup(createElement(PrivacyNote, { lang: "de", purpose: "reservation", restaurantName: "Linde", privacyUrl }));

  it("keeps saying that Platzeo processes on the restaurant's behalf and links the restaurant's notice", () => {
    vi.stubEnv("NEXT_PUBLIC_PRIVACY_TEMPLATE", "on");
    const url = guestLegalLinks({ slug: "linde", impressum: soleTrader }).privacyUrl!;
    expect(isGeneratedPrivacyUrl(url)).toBe(true);
    const out = html(url);
    expect(out).toContain("Ihre Angaben erhält Linde, um Ihre Reservierung zu bearbeiten.");
    expect(out).toContain("verarbeitet die Angaben im Auftrag des Restaurants");
    expect(out).toContain(`href="${url}"`);
    expect(out).toContain('data-privacy-note="generated"');
    // An English guest gets the English notice.
    const en = renderToStaticMarkup(createElement(PrivacyNote, { lang: "en", purpose: "reservation", restaurantName: "Linde", privacyUrl: url }));
    expect(en).toContain(`href="${url}?lang=en"`);
  });

  it("treats a restaurant's own page as its own policy, whatever its path", () => {
    expect(isGeneratedPrivacyUrl("https://linde.example/datenschutz")).toBe(false);
    expect(html("https://linde.example/datenschutz")).toContain('data-privacy-note="restaurant"');
  });
});

describe("the profile fills the Impressum", () => {
  it.each([
    [{ address: "Kirchgasse 3, 65185 Wiesbaden", city: "Wiesbaden" }],
    [{ address: "Kirchgasse 3", city: "65185 Wiesbaden" }],
    [{ address: "Kirchgasse 3 65185", city: "Wiesbaden" }],
  ])("finds street, postcode and town in %o", (profile) => {
    expect(impressumFromProfile(profile)).toMatchObject({ street: "Kirchgasse 3", postalCode: "65185", city: "Wiesbaden" });
  });

  it("makes nothing up", () => {
    expect(impressumFromProfile({ address: "Am Markt 12", city: "Ulm" })).toMatchObject({ street: "Am Markt 12", postalCode: "", city: "Ulm" });
  });
});
