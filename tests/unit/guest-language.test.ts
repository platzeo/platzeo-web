/**
 * The language of one booking (lib/guest-language.ts, findings WP-S1 and
 * S2ML-01): a booking that was made in the other language of the form keeps
 * it, a booking without one follows the restaurant, and the field stays
 * inside: a webhook does not carry it.
 */
import { describe, expect, it } from "vitest";
import { guestLangOf, storedGuestLang, withGuestLang } from "@/lib/guest-language";
import { eventSignupSchema, resourceBookingPublicSchema } from "@/lib/validations";
import { reservationPayload } from "@/lib/webhook-payloads";

describe("the language of a booking", () => {
  it("is the booking's own, else the restaurant's, else German", () => {
    expect(guestLangOf({ lang: "en" }, "de")).toBe("en");
    expect(guestLangOf({ lang: "de" }, "en")).toBe("de");
    expect(guestLangOf({ lang: null }, "en")).toBe("en");
    expect(guestLangOf({}, "en")).toBe("en");
    expect(guestLangOf(null, "de")).toBe("de");
    expect(guestLangOf(undefined, null)).toBe("de");
    // Something else in the column counts as nothing.
    expect(guestLangOf({ lang: "fr" }, "en")).toBe("en");
    expect(guestLangOf({ lang: "" }, undefined)).toBe("de");
  });

  it("knows two languages", () => {
    expect(storedGuestLang("en")).toBe("en");
    expect(storedGuestLang("de")).toBe("de");
    for (const value of ["EN", "fr", "", null, undefined, 1, ["en"]]) expect(storedGuestLang(value)).toBeNull();
  });

  it("goes into a link only when the booking has one", () => {
    const link = "https://linde.platzeo.test/manage?token=abc";
    expect(withGuestLang(link, { lang: "en" })).toBe(`${link}&lang=en`);
    expect(withGuestLang(link, { lang: "de" })).toBe(`${link}&lang=de`);
    expect(withGuestLang(link, { lang: null })).toBe(link);
    expect(withGuestLang(link, { lang: "fr" })).toBe(link);
    expect(withGuestLang(link, null)).toBe(link);
    expect(withGuestLang("https://linde.platzeo.test/manage", { lang: "en" })).toBe(
      "https://linde.platzeo.test/manage?lang=en",
    );
    // No link (a sign-up on a server without a secret): still none.
    expect(withGuestLang(null, { lang: "en" })).toBeNull();
    expect(withGuestLang(undefined, { lang: "en" })).toBeUndefined();
  });
});

describe("the forms for sign-ups and activities send their language (S2ML-01)", () => {
  const signup = (extra: Record<string, unknown> = {}) => ({
    firstName: "Emma",
    lastName: "Guest",
    email: "emma@example.com",
    partySize: 2,
    ...extra,
  });
  const booking = (extra: Record<string, unknown> = {}) => ({
    resourceId: "3f0c9c0e-6c64-4c58-9f0e-4a2f6f3b1a11",
    startsAt: "2026-11-11T17:00:00.000Z",
    endsAt: "2026-11-11T18:00:00.000Z",
    partySize: 2,
    firstName: "Emma",
    lastName: "Guest",
    email: "emma@example.com",
    ...extra,
  });

  it("takes de and en, and treats anything else as not sent instead of refusing", () => {
    expect(eventSignupSchema.parse(signup({ lang: "en" })).lang).toBe("en");
    expect(eventSignupSchema.parse(signup()).lang).toBeUndefined();
    expect(resourceBookingPublicSchema.parse(booking({ lang: "de" })).lang).toBe("de");
    expect(resourceBookingPublicSchema.parse(booking()).lang).toBeUndefined();
    for (const lang of ["fr", "EN", "", null, 7, ["en"]]) {
      const s = eventSignupSchema.safeParse(signup({ lang }));
      expect(s.success, String(lang)).toBe(true);
      expect(s.data?.lang, String(lang)).toBeUndefined();
      const b = resourceBookingPublicSchema.safeParse(booking({ lang }));
      expect(b.success, String(lang)).toBe(true);
      expect(b.data?.lang, String(lang)).toBeUndefined();
    }
  });
});

describe("what leaves the house", () => {
  it("a webhook does not carry the language of a reservation", () => {
    const payload = reservationPayload({
      id: "r1",
      status: "confirmed",
      date: "2026-11-11",
      time: "19:00:00",
      partySize: 2,
      durationMinutes: 90,
      source: "online",
      lang: "en",
    });
    expect(payload).not.toHaveProperty("lang");
    expect(Object.keys(payload).sort()).toEqual(
      [
        "id",
        "revision",
        "status",
        "date",
        "time",
        "partySize",
        "durationMinutes",
        "tables",
        "source",
        "occasion",
        "notes",
        "customFields",
        "createdAt",
        "updatedAt",
      ].sort(),
    );
  });
});
