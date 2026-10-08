import { describe, expect, it } from "vitest";
import {
  BOOKING_FIELD_LIMITS,
  BOOKING_RULE_BOUNDS,
  BOOKING_TEXT_LIMITS,
  answerableCustomFields,
  matchCustomFieldAnswers,
  newCustomFieldId,
  usableOptions,
  withCustomFieldIds,
  type CustomFieldConfig,
} from "@/lib/booking-fields";
import {
  bookingReserveApiSchema,
  restaurantUpdateSchema,
  shiftsUpdateSchema,
  zodFieldErrors,
} from "@/lib/validations";

// What the booking form sends for a given configuration: one answer per
// field, by id, with the longest value a field allows.
function requestFor(fields: CustomFieldConfig[], value = "x") {
  return {
    date: "2026-07-03",
    time: "19:00",
    partySize: 2,
    firstName: "Anna",
    lastName: "Schmidt",
    email: "anna.schmidt@example.com",
    customFields: answerableCustomFields(fields).map((f) => ({ id: f.id, value })),
  };
}

const text = (label: string, extra: Partial<CustomFieldConfig> = {}): CustomFieldConfig => ({
  label,
  type: "text",
  required: false,
  ...extra,
});

describe("the admin cannot store what the guest route refuses (AC-003)", () => {
  const LONG = "Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz-Kenntnisnachweis vorhanden und mitgebracht?";

  it("refuses a custom field label over the shared limit, with a German reason", () => {
    expect(LONG.length).toBeGreaterThan(BOOKING_FIELD_LIMITS.customFieldLabel);
    const res = restaurantUpdateSchema.safeParse({ customFields: [text(LONG)] });
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(zodFieldErrors(res.error).customFields).toMatch(/höchstens 100 Zeichen/);
    }
    const atLimit = "a".repeat(BOOKING_FIELD_LIMITS.customFieldLabel);
    expect(restaurantUpdateSchema.safeParse({ customFields: [text(atLimit)] }).success).toBe(true);
  });

  it("accepts on the guest side everything the admin side accepts", () => {
    // The largest configuration the admin schema lets through …
    const fields: CustomFieldConfig[] = [
      text("a".repeat(BOOKING_FIELD_LIMITS.customFieldLabel), { id: "cf_one" }),
      text("Firma", { id: "cf_two" }),
      {
        id: "cf_three",
        label: "Anfahrt",
        type: "select",
        required: true,
        options: Array.from({ length: BOOKING_FIELD_LIMITS.options }, (_, i) =>
          `${i}`.padEnd(BOOKING_FIELD_LIMITS.optionLength, "o"),
        ),
      },
    ];
    const occasionOptions = Array.from({ length: BOOKING_FIELD_LIMITS.options }, (_, i) =>
      `${i}`.padEnd(BOOKING_FIELD_LIMITS.optionLength, "a"),
    );
    const config = { customFields: fields, occasionOptions, maxPartySize: BOOKING_RULE_BOUNDS.maxPartySize.max };
    expect(restaurantUpdateSchema.safeParse(config).success).toBe(true);

    // … leads to requests the guest schema lets through.
    const request = {
      ...requestFor(fields, fields[2].options![0]),
      occasion: occasionOptions[0],
      partySize: config.maxPartySize,
    };
    expect(bookingReserveApiSchema.safeParse(request).success).toBe(true);
    const long = { ...requestFor(fields, "v".repeat(BOOKING_FIELD_LIMITS.customFieldValue)) };
    expect(bookingReserveApiSchema.safeParse(long).success).toBe(true);
  });

  it("refuses on the admin side what would be too much for the guest side", () => {
    const cases: Record<string, unknown>[] = [
      { occasionOptions: ["x".repeat(BOOKING_FIELD_LIMITS.optionLength + 1)] },
      { occasionOptions: Array.from({ length: BOOKING_FIELD_LIMITS.options + 1 }, (_, i) => `Anlass ${i}`) },
      { customFields: [{ label: "Wahl", type: "select", required: false, options: ["x".repeat(BOOKING_FIELD_LIMITS.optionLength + 1)] }] },
      { customFields: [text("a"), text("b"), text("c"), text("d")] },
      { maxPartySize: BOOKING_FIELD_LIMITS.partySize + 1 },
    ];
    for (const body of cases) {
      expect(restaurantUpdateSchema.safeParse(body).success, JSON.stringify(body).slice(0, 60)).toBe(false);
    }
  });

  // A value stored before the limit existed must not fail every booking.
  it("keeps bookings working with a stored label that is far too long", () => {
    const stored = [text(LONG.repeat(20), { required: true })];
    const request = requestFor(stored, "Ja");
    // The form sends the id, not the label, so the label length is no issue.
    expect(request.customFields).toEqual([{ id: "legacy-1", value: "Ja" }]);
    expect(bookingReserveApiSchema.safeParse(request).success).toBe(true);
    const match = matchCustomFieldAnswers(stored, request.customFields);
    expect(match.ok && match.answers[0].value).toBe("Ja");
  });

  it("drops stored options a guest could not send", () => {
    const tooLong = "x".repeat(BOOKING_FIELD_LIMITS.optionLength + 1);
    expect(usableOptions([" Geburtstag ", "", tooLong, "Geburtstag", "Jubiläum", null, 7])).toEqual(["Geburtstag", "Jubiläum"]);
    expect(usableOptions(Array.from({ length: 50 }, (_, i) => `Option ${i}`))).toHaveLength(BOOKING_FIELD_LIMITS.options);
    expect(usableOptions(null)).toEqual([]);
  });

  it("never makes a field required that cannot be answered", () => {
    const fields: CustomFieldConfig[] = [
      { label: "Wahl", type: "select", required: true, options: ["", "  "] },
      text("   ", { required: true }),
      text("Firma"),
    ];
    expect(answerableCustomFields(fields).map((f) => f.label)).toEqual(["Firma"]);
    expect(matchCustomFieldAnswers(fields, []).ok).toBe(true);
    // The admin is told to add an option instead.
    expect(restaurantUpdateSchema.safeParse({ customFields: [fields[0]] }).success).toBe(false);
  });
});

describe("custom fields keep their own answer (AC-004)", () => {
  const twoFirma: CustomFieldConfig[] = [
    text("Firma", { id: "cf_a" }),
    text("Firma", { id: "cf_b" }),
    text("Kurz", { id: "cf_c" }),
  ];

  it("matches answers by id", () => {
    const match = matchCustomFieldAnswers(twoFirma, [
      { id: "cf_b", value: "ZWEITE-FIRMA" },
      { id: "cf_a", value: "ERSTE-FIRMA" },
      { id: "cf_c", value: " kurz " },
    ]);
    expect(match).toEqual({
      ok: true,
      answers: [
        { id: "cf_a", label: "Firma", value: "ERSTE-FIRMA" },
        { id: "cf_b", label: "Firma", value: "ZWEITE-FIRMA" },
        { id: "cf_c", label: "Kurz", value: "kurz" },
      ],
    });
  });

  // Clients without ids (older widget builds, the WordPress plugin) send the
  // label. The second "Firma" used to get the first one's value.
  it("takes same-label answers in order when a client sends labels only", () => {
    const match = matchCustomFieldAnswers(twoFirma, [
      { label: "Firma", value: "ERSTE-FIRMA" },
      { label: "Firma", value: "ZWEITE-FIRMA" },
      { label: "Kurz", value: "k" },
    ]);
    expect(match.ok && match.answers.map((a) => a.value)).toEqual(["ERSTE-FIRMA", "ZWEITE-FIRMA", "k"]);
  });

  it("drops answers to fields that are not configured and empty answers", () => {
    const match = matchCustomFieldAnswers(twoFirma, [
      { id: "cf_zzz", value: "fremd" },
      { label: "Unbekannt", value: "fremd" },
      { id: "cf_a", value: "   " },
    ]);
    expect(match).toEqual({ ok: true, answers: [] });
  });

  it("reports the first required field without a value", () => {
    const fields = [text("Firma", { id: "cf_a" }), text("Allergien", { id: "cf_b", required: true })];
    const match = matchCustomFieldAnswers(fields, [{ id: "cf_a", value: "ACME" }]);
    expect(match.ok).toBe(false);
    if (!match.ok) expect(match.missing.label).toBe("Allergien");
  });

  it("gives fields saved without ids the same id on every read", () => {
    const legacy = [text("Firma"), text("Firma"), text("Kurz")];
    const ids = withCustomFieldIds(legacy).map((f) => f.id);
    expect(ids).toEqual(["legacy-1", "legacy-2", "legacy-3"]);
    expect(withCustomFieldIds(legacy).map((f) => f.id)).toEqual(ids);
    // Existing ids are kept, repeated or malformed ones replaced.
    expect(withCustomFieldIds([text("a", { id: "cf_x" }), text("b", { id: "cf_x" }), text("c", { id: "no spaces" })]).map((f) => f.id)).toEqual(["cf_x", "legacy-2", "legacy-3"]);
    expect(withCustomFieldIds(null)).toEqual([]);
  });

  it("stores reservations made before ids in a shape that is still readable", () => {
    // Old rows are { label, value }; new ones add `id`. Readers (mail, admin
    // detail view, manage page, staff app payload) only use label and value.
    const match = matchCustomFieldAnswers(twoFirma, [{ id: "cf_a", value: "ACME" }]);
    expect(match.ok && Object.keys(match.answers[0]).sort()).toEqual(["id", "label", "value"]);
  });

  it("refuses two fields with the same id on save and makes usable new ids", () => {
    expect(restaurantUpdateSchema.safeParse({ customFields: [text("a", { id: "cf_x" }), text("b", { id: "cf_x" })] }).success).toBe(false);
    expect(restaurantUpdateSchema.safeParse({ customFields: [text("a", { id: "has space" })] }).success).toBe(false);
    const a = newCustomFieldId();
    const b = newCustomFieldId();
    expect(a).toMatch(/^cf_[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
    expect(restaurantUpdateSchema.safeParse({ customFields: [text("a", { id: a }), text("b", { id: b })] }).success).toBe(true);
  });
});

describe("booking rules and texts stay inside what the database holds (AC-013)", () => {
  it("answers out-of-range numbers with a German range instead of a 500", () => {
    for (const [key, { min, max }] of Object.entries(BOOKING_RULE_BOUNDS)) {
      expect(restaurantUpdateSchema.safeParse({ [key]: min }).success, `${key} min`).toBe(true);
      expect(restaurantUpdateSchema.safeParse({ [key]: max }).success, `${key} max`).toBe(true);
      for (const bad of [min - 1, max + 1, 100000, 1.5]) {
        const res = restaurantUpdateSchema.safeParse({ [key]: bad });
        expect(res.success, `${key} ${bad}`).toBe(false);
        if (!res.success) {
          expect(zodFieldErrors(res.error)[key], `${key} ${bad}`).toBe(`Bitte eine ganze Zahl von ${min} bis ${max} eingeben`);
        }
      }
    }
  });

  it("checks request mode and stay per party size (AC-008)", () => {
    expect(restaurantUpdateSchema.safeParse({ requestModeAbovePartySize: 8 }).success).toBe(true);
    expect(restaurantUpdateSchema.safeParse({ requestModeAbovePartySize: null }).success).toBe(true);
    expect(restaurantUpdateSchema.safeParse({ requestModeAbovePartySize: 0 }).success).toBe(false);
    expect(restaurantUpdateSchema.safeParse({ turnoverByPartySize: { "2": 90, "6": 150 } }).success).toBe(true);
    expect(restaurantUpdateSchema.safeParse({ turnoverByPartySize: {} }).success).toBe(true);
    for (const bad of [{ "2": 10 }, { "0": 90 }, { "sechs": 90 }, { "201": 90 }, { "2": 100000 }]) {
      expect(restaurantUpdateSchema.safeParse({ turnoverByPartySize: bad }).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("caps texts and names", () => {
    for (const [key, max] of Object.entries(BOOKING_TEXT_LIMITS)) {
      if (key === "stepLabel") continue;
      expect(restaurantUpdateSchema.safeParse({ [key]: "x".repeat(max) }).success, key).toBe(true);
      expect(restaurantUpdateSchema.safeParse({ [key]: "x".repeat(max + 1) }).success, key).toBe(false);
    }
    expect(restaurantUpdateSchema.safeParse({ stepLabels: { step1: "x".repeat(BOOKING_TEXT_LIMITS.stepLabel + 1) } }).success).toBe(false);
    expect(restaurantUpdateSchema.safeParse({ name: "x".repeat(5000) }).success).toBe(false);
  });

  it("takes a phone number or nothing as the restaurant's phone (AC-022)", () => {
    for (const phone of ["", "0611 123456", "+49 (611) 12 34-56", "06111/23456", "040.123456"]) {
      expect(restaurantUpdateSchema.safeParse({ phone }).success, phone).toBe(true);
    }
    for (const phone of ["abc", "ruf an", "12", "+"]) {
      expect(restaurantUpdateSchema.safeParse({ phone }).success, phone).toBe(false);
    }
  });

  it("tells the owner to put https:// in front of a legal link (AC-012)", () => {
    const res = restaurantUpdateSchema.safeParse({ impressumUrl: "www.example.com/impressum" });
    expect(res.success).toBe(false);
    if (!res.success) expect(zodFieldErrors(res.error).impressumUrl).toMatch(/mit https:\/\/ angeben/);
  });

  it("names the problem of the custom CSS (AC-012)", () => {
    const res = restaurantUpdateSchema.safeParse({ customCss: "color: ;;; {{{ nonsense" });
    expect(res.success).toBe(false);
    if (!res.success) expect(zodFieldErrors(res.error).customCss).toMatch(/schließende Klammer/);
    expect(restaurantUpdateSchema.safeParse({ customCss: "background-image: url(https://example.com/track.png);" }).success).toBe(false);
    expect(restaurantUpdateSchema.safeParse({ customCss: "letter-spacing: 0.02em;" }).success).toBe(true);
    expect(restaurantUpdateSchema.safeParse({ customCss: null }).success).toBe(true);
  });
});

describe("shifts the API takes are shifts the editor takes (AC-025)", () => {
  const shift = { dayOfWeek: 0, name: "Abend", startTime: "18:00", endTime: "22:00", capacity: 40 };

  it("refuses an end at or before the start", () => {
    for (const endTime of ["18:00", "12:00"]) {
      const res = shiftsUpdateSchema.safeParse({ shifts: [{ ...shift, endTime }] });
      expect(res.success, endTime).toBe(false);
    }
    expect(shiftsUpdateSchema.safeParse({ shifts: [{ ...shift, endTime: "25:00" }] }).success).toBe(true);
  });

  it("refuses overlapping shifts on one day and a name longer than the column", () => {
    const overlap = { ...shift, name: "Spät", startTime: "21:00", endTime: "23:30" };
    const res = shiftsUpdateSchema.safeParse({ shifts: [shift, overlap] });
    expect(res.success).toBe(false);
    if (!res.success) expect(zodFieldErrors(res.error).shifts).toMatch(/überschneiden sich/);
    expect(shiftsUpdateSchema.safeParse({ shifts: [shift, { ...overlap, dayOfWeek: 1 }] }).success).toBe(true);
    expect(shiftsUpdateSchema.safeParse({ shifts: [shift, { ...overlap, startTime: "22:00" }] }).success).toBe(true);
    expect(shiftsUpdateSchema.safeParse({ shifts: [{ ...shift, name: "x".repeat(5000) }] }).success).toBe(false);
  });
});
