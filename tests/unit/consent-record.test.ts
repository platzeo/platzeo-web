/**
 * Time and sentence of the newsletter and loyalty consent (MF-13, part b,
 * migration 0069): the sentence is the one the form shows, and both reach
 * the file a restaurant hands out and the guest's own download.
 */
import { describe, expect, it } from "vitest";
import { exportAsCsv, exportAsObject, type GuestExport } from "@/app/api/admin/guests/_lib/export-format";
import { accountExportObject } from "@/app/api/my/_lib/account-export";
import { loyaltyConsentText, newsletterConsentText } from "@/lib/consent-text";

const at = (iso: string) => new Date(iso);
const NEWSLETTER = "Ja, schicken Sie mir den Hafenbrief.";
const LOYALTY = "Ich bin einverstanden, dass meine Angaben für die Treuekarte gespeichert werden.";

function sample(): GuestExport {
  return {
    exportedAt: at("2026-10-12T08:00:00Z"),
    restaurantName: "Hafenküche",
    guest: {
      firstName: "Greta",
      lastName: "Gast",
      email: "greta@example.com",
      phone: null,
      notes: null,
    vip: false,
    allergies: null,
      marketingConsent: true,
      marketingConsentAt: at("2026-10-11T17:45:00Z"),
      marketingConsentText: NEWSLETTER,
      noShowCount: 0,
      hasAccount: true,
      createdAt: at("2026-10-11T17:45:00Z"),
      updatedAt: at("2026-10-11T17:45:00Z"),
    },
    reservations: [],
    loyaltyCards: [
      {
        cardNumber: "HAFEN-0001-AB12",
        status: "active",
        mode: "stamp",
        rewardTitle: "Fischbrötchen",
        stampCount: 1,
        pointsBalance: 0,
        redeemedCount: 0,
        issuedAt: at("2026-10-11T18:00:00Z"),
        lastUsedAt: null,
        expiresAt: null,
        consentAt: at("2026-10-11T18:00:00Z"),
        consentText: LOYALTY,
        adminNotes: null,
        transactions: [],
      },
    ],
    eventSignups: [],
    resourceBookings: [],
    vouchers: [],
    withdrawals: [],
    changeRequests: [],
    waitlist: [],
    series: [],
    payments: [],
  };
}

describe("the sentence next to the box", () => {
  it("is the restaurant's own label, else the default in the form's language", () => {
    expect(newsletterConsentText(NEWSLETTER, "de")).toBe(NEWSLETTER);
    expect(newsletterConsentText("  ", "de")).toBe("Ich möchte den Newsletter erhalten");
    expect(newsletterConsentText(null, "en")).toBe("I would like to receive the newsletter");
    expect(loyaltyConsentText(LOYALTY, "en")).toBe(LOYALTY);
    expect(loyaltyConsentText(null, "en")).toBe("I agree to my details being stored to manage my loyalty card.");
  });
});

describe("the export of a guest", () => {
  it("names when and to which sentence the guest agreed (restaurant's file, JSON and CSV)", () => {
    const worded = exportAsObject(sample());
    expect(worded.gast).toMatchObject({
      newsletter: true,
      newsletterZugestimmtAm: "2026-10-11T17:45:00.000Z",
      newsletterZustimmungstext: NEWSLETTER,
    });
    expect(worded.treuekarten[0]).toMatchObject({ zugestimmtAm: "2026-10-11T18:00:00.000Z", zustimmungstext: LOYALTY });

    const csv = exportAsCsv(sample());
    expect(csv).toContain("Newsletter zugestimmt am;Newsletter-Zustimmungstext");
    expect(csv).toContain(`11.10.2026 19:45;${NEWSLETTER}`);
    expect(csv).toContain(LOYALTY);
  });

  it("is in the guest's own download, in both languages", () => {
    const account = {
      email: "greta@example.com",
      firstName: "Greta",
      lastName: "Gast",
      phone: null,
      locale: "en",
      hasPassword: true,
      emailVerifiedAt: null,
      lastLoginAt: null,
      createdAt: null,
    };
    const en = accountExportObject("en", account, [sample()], at("2026-10-12T08:00:00Z")) as unknown as {
      restaurants: { guest: Record<string, unknown>; loyaltyCards: Record<string, unknown>[] }[];
    };
    expect(en.restaurants[0].guest).toMatchObject({
      newsletterConsentGivenAt: "2026-10-11T17:45:00.000Z",
      newsletterConsentText: NEWSLETTER,
    });
    expect(en.restaurants[0].loyaltyCards[0]).toMatchObject({ consentGivenAt: "2026-10-11T18:00:00.000Z", consentText: LOYALTY });

    const de = JSON.stringify(accountExportObject("de", { ...account, locale: "de" }, [sample()], at("2026-10-12T08:00:00Z")));
    expect(de).toContain(`"newsletterZustimmungstext":"${NEWSLETTER}"`);
    expect(de).toContain(`"zustimmungstext":"${LOYALTY}"`);
  });

  it("an older consent without a time says nothing rather than something wrong", () => {
    const old = sample();
    old.guest.marketingConsentAt = null;
    old.guest.marketingConsentText = null;
    expect(exportAsObject(old).gast).toMatchObject({ newsletter: true, newsletterZugestimmtAm: null, newsletterZustimmungstext: "" });
  });
});
