import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { CUSTOM_CSS_MAX_LENGTH } from "@/lib/booking-styling";
import {
  USER_ROLE_VALUES,
  accountUpdateApiSchema,
  adminReservationApiSchema,
  adminReservationSchema,
  bookingReservationSchema,
  bookingReserveApiSchema,
  changePasswordApiSchema,
  eventCreateSchema,
  eventSignupSchema,
  guestSchema,
  isPhoneNumber,
  loginSchema,
  membershipCreateApiSchema,
  passwordField,
  resourceBlockSchema,
  resourceBookingPublicSchema,
  resourceCategorySchema,
  resourceOpeningHoursUpdateSchema,
  resourceSchema,
  resourceUpdateSchema,
  restaurantCreateApiSchema,
  restaurantCreateSchema,
  restaurantUpdateSchema,
  setPasswordApiSchema,
  shiftSchema,
  shiftsUpdateSchema,
  tableSchema,
  tableUpdateSchema,
  userInviteApiSchema,
  userUpdateApiSchema,
  zodFieldErrors,
} from "@/lib/validations";
import { bookingFieldErrors } from "@/lib/booking-errors";
import { userRoleEnum } from "@/lib/db/schema";

const UUID = "3f2b8c1e-5d4a-4f6b-9a7c-1e2d3c4b5a69";

const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;

/** Field names that a schema rejects in `value`. */
function rejected(schema: z.ZodType, value: unknown): string[] {
  const res = schema.safeParse(value);
  return res.success ? [] : Object.keys(zodFieldErrors(res.error)).sort();
}

const booking = (overrides: Record<string, unknown> = {}) => ({
  date: "2026-07-03",
  time: "19:00",
  partySize: 2,
  firstName: "Jonas",
  lastName: "Becker",
  email: "jonas@example.com",
  ...overrides,
});

describe("public booking request", () => {
  it("accepts a complete request and the optional fields", () => {
    expect(ok(bookingReserveApiSchema, booking())).toBe(true);
    expect(
      ok(
        bookingReserveApiSchema,
        booking({
          phone: "+49 151 2345678",
          occasion: "Geburtstag",
          notes: "Kinderstuhl",
          newsletterOptIn: true,
          customFields: [{ label: "Allergien", value: "Nüsse" }],
        }),
      ),
    ).toBe(true);
  });

  it("requires date, time, party size, name and address", () => {
    expect(rejected(bookingReserveApiSchema, {})).toEqual([
      "date", "email", "firstName", "lastName", "partySize", "time",
    ]);
  });

  it.each(["00:00", "09:05", "19:00", "23:59"])("accepts the time %s", (time) => {
    expect(ok(bookingReserveApiSchema, booking({ time }))).toBe(true);
  });

  it.each(["24:00", "25:30", "19:60", "7:30", "19:0", "19:00:00", "19.00", "abends", ""])(
    "rejects the time %s",
    (time) => {
      expect(rejected(bookingReserveApiSchema, booking({ time }))).toEqual(["time"]);
    },
  );

  it.each(["03.07.2026", "2026-7-3", "2026/07/03", "20260703", "morgen", ""])(
    "rejects the date %s",
    (date) => {
      expect(rejected(bookingReserveApiSchema, booking({ date }))).toEqual(["date"]);
    },
  );

  // TT-011: the shape alone let such a date through; it was read as a day in
  // the following month and then failed in Postgres with a 500.
  it("rejects calendar dates that do not exist", () => {
    for (const date of ["2026-02-30", "2026-11-31", "2026-13-01", "2026-00-10", "2026-07-00"]) {
      expect(ok(bookingReserveApiSchema, booking({ date })), date).toBe(false);
    }
  });

  // G-25
  it("rejects names made of spaces and trims the rest", () => {
    expect(rejected(bookingReserveApiSchema, booking({ firstName: " ", lastName: "\t" }))).toEqual([
      "firstName",
      "lastName",
    ]);
    const parsed = bookingReserveApiSchema.parse(booking({ firstName: "  Jonas ", email: " jonas@example.com " }));
    expect(parsed.firstName).toBe("Jonas");
    expect(parsed.email).toBe("jonas@example.com");
  });

  it.each(["+49 151 2345678", "030 / 123 45-67", "(030) 12345", "0171.2345678", ""])(
    "accepts the phone number %s",
    (phone) => {
      expect(ok(bookingReserveApiSchema, booking({ phone }))).toBe(true);
      expect(isPhoneNumber(phone)).toBe(true);
    },
  );

  it.each(["abc!!! keine nummer", "1234", "12+345678", "ruf mich an 030123456", "0".repeat(51)])(
    "rejects the phone number %s",
    (phone) => {
      expect(rejected(bookingReserveApiSchema, booking({ phone }))).toEqual(["phone"]);
    },
  );

  // G-11: what a guest is told about a wrong field comes from a code, in
  // the language of the booking page, never from the validation library.
  it("turns problems into field codes and messages in German and English", () => {
    const res = bookingReserveApiSchema.safeParse(
      booking({
        firstName: "x".repeat(140),
        lastName: "",
        email: "nope",
        phone: "abc",
        date: "2026-11-31",
        time: "25:00",
        partySize: 0,
        notes: "n".repeat(1400),
      }),
    );
    expect(res.success).toBe(false);
    if (res.success) return;
    const de = bookingFieldErrors(res.error, "de");
    expect(de.fieldErrors).toEqual({
      firstName: { code: "TOO_LONG", params: { max: 100 } },
      lastName: { code: "REQUIRED" },
      email: { code: "INVALID_EMAIL" },
      phone: { code: "INVALID_PHONE" },
      date: { code: "INVALID_DATE" },
      time: { code: "INVALID_TIME" },
      partySize: { code: "TOO_SMALL", params: { min: 1 } },
      notes: { code: "TOO_LONG", params: { max: 1000 } },
    });
    expect(de.errors.firstName).toBe("Höchstens 100 Zeichen");
    expect(de.errors.lastName).toBe("Bitte füllen Sie dieses Feld aus");
    const en = bookingFieldErrors(res.error, "en");
    expect(en.errors.firstName).toBe("No more than 100 characters");
    expect(en.errors.email).toBe("Please enter a valid e-mail address");
    for (const text of [...Object.values(de.errors), ...Object.values(en.errors)]) {
      expect(text).not.toMatch(/expected|Too big|Too small|Invalid input|is required/);
    }
  });

  it("reports a missing field as required", () => {
    const res = bookingReserveApiSchema.safeParse({});
    expect(res.success).toBe(false);
    if (res.success) return;
    const { fieldErrors } = bookingFieldErrors(res.error, "de");
    expect(fieldErrors.firstName).toEqual({ code: "REQUIRED" });
    expect(fieldErrors.email).toEqual({ code: "REQUIRED" });
    expect(fieldErrors.partySize).toEqual({ code: "REQUIRED" });
  });

  it("wants a whole party of 1 to 200", () => {
    for (const partySize of [0, -2, 2.5, 201, "2", null]) {
      expect(rejected(bookingReserveApiSchema, booking({ partySize })), String(partySize)).toEqual(["partySize"]);
    }
    expect(ok(bookingReserveApiSchema, booking({ partySize: 1 }))).toBe(true);
    expect(ok(bookingReserveApiSchema, booking({ partySize: 200 }))).toBe(true);
  });

  it("limits the length of free text", () => {
    expect(rejected(bookingReserveApiSchema, booking({ firstName: "x".repeat(101) }))).toEqual(["firstName"]);
    expect(rejected(bookingReserveApiSchema, booking({ notes: "x".repeat(1001) }))).toEqual(["notes"]);
    expect(rejected(bookingReserveApiSchema, booking({ phone: "1".repeat(51) }))).toEqual(["phone"]);
    expect(rejected(bookingReserveApiSchema, booking({ email: `${"a".repeat(250)}@example.com` }))).toEqual(["email"]);
  });

  it.each(["keine-adresse", "a@b", "a b@example.com", "@example.com", ""])("rejects the address %s", (email) => {
    expect(rejected(bookingReserveApiSchema, booking({ email }))).toEqual(["email"]);
  });

  it("takes at most three custom field answers", () => {
    const answer = { label: "Frage", value: "Antwort" };
    expect(ok(bookingReserveApiSchema, booking({ customFields: [answer, answer, answer] }))).toBe(true);
    expect(rejected(bookingReserveApiSchema, booking({ customFields: [answer, answer, answer, answer] }))).toEqual(["customFields"]);
    // Answers are matched by field id; a label is optional (tests/unit/booking-fields.test.ts).
    expect(ok(bookingReserveApiSchema, booking({ customFields: [{ id: "cf_a", value: "x" }] }))).toBe(true);
    expect(rejected(bookingReserveApiSchema, booking({ customFields: [{ id: "cf_a", value: "x".repeat(501) }] }))).toEqual(["customFields"]);
  });

  it("drops fields the form does not have", () => {
    const parsed = bookingReserveApiSchema.parse(booking({ status: "confirmed", tableId: UUID }));
    expect(parsed).not.toHaveProperty("status");
    expect(parsed).not.toHaveProperty("tableId");
  });

  it("takes the language of the form, and treats an unknown one as not sent (WP-S1)", () => {
    expect(bookingReserveApiSchema.parse(booking({ lang: "en" })).lang).toBe("en");
    expect(bookingReserveApiSchema.parse(booking({ lang: "de" })).lang).toBe("de");
    expect(bookingReserveApiSchema.parse(booking()).lang).toBeUndefined();
    for (const lang of ["fr", "EN", "", null, 7, ["en"]]) {
      const parsed = bookingReserveApiSchema.safeParse(booking({ lang }));
      expect(parsed.success, String(lang)).toBe(true);
      expect(parsed.data?.lang, String(lang)).toBeUndefined();
    }
  });
});

describe("booking and guest forms", () => {
  it("the public form does not require a phone number, the guest form does", () => {
    expect(ok(bookingReservationSchema, booking())).toBe(true);
    expect(rejected(guestSchema, { firstName: "A", lastName: "B", email: "a@example.com", phone: "" })).toEqual(["phone"]);
  });

  // AO-08: a caller is entered with a name and one way to reach them.
  it("the admin form asks for an e-mail address or a phone number, not for both", () => {
    const base = { ...booking(), source: "phone", status: "confirmed" };
    expect(ok(adminReservationSchema, { ...base, phone: "" })).toBe(true);
    expect(ok(adminReservationSchema, { ...base, email: "", phone: "069 123456" })).toBe(true);
    expect(rejected(adminReservationSchema, { ...base, email: "", phone: "" }).sort()).toEqual(["email", "phone"]);
    expect(rejected(adminReservationSchema, { ...base, email: "", phone: "12" }).sort()).toEqual(["email", "phone"]);
    expect(rejected(adminReservationSchema, { ...base, email: "kein-at", phone: "069 123456" })).toEqual(["email"]);
  });

  it("the admin form limits source and status to what staff may set", () => {
    const base = { ...booking(), phone: "030 1234", source: "phone", status: "confirmed" };
    expect(ok(adminReservationSchema, base)).toBe(true);
    expect(rejected(adminReservationSchema, { ...base, source: "google" })).toEqual(["source"]);
    expect(rejected(adminReservationSchema, { ...base, status: "cancelled" })).toEqual(["status"]);
  });

  it("names German messages for the form", () => {
    const res = bookingReservationSchema.safeParse(booking({ firstName: "", email: "x" }));
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(zodFieldErrors(res.error)).toEqual({
        firstName: "Vorname ist erforderlich",
        email: "E-Mail-Adresse ist ungültig",
      });
    }
  });
});

describe("admin reservation API", () => {
  const base = {
    date: "2026-07-03",
    time: "19:00",
    partySize: 4,
    guestEmail: "gast@example.com",
    guestFirstName: "Anna",
    guestLastName: "Schmidt",
  };

  it("accepts the minimum and every documented option", () => {
    expect(ok(adminReservationApiSchema, base)).toBe(true);
    expect(
      ok(adminReservationApiSchema, {
        ...base,
        tableId: UUID,
        combinedTableIds: [UUID],
        requiredTagIds: [UUID],
        durationMinutes: 120,
        bufferMinutes: 0,
        status: "seated",
        source: "walkin",
      }),
    ).toBe(true);
  });

  // AO-08, AO-37: no address for a caller with a phone number or a walk-in.
  it("does not need an e-mail address", () => {
    const { guestEmail: _unused, ...withoutEmail } = base;
    void _unused;
    expect(ok(adminReservationApiSchema, { ...withoutEmail, guestPhone: "069 123456" })).toBe(true);
    expect(ok(adminReservationApiSchema, { ...base, guestEmail: "" })).toBe(true);
    expect(rejected(adminReservationApiSchema, { ...base, guestEmail: "kein-at" })).toEqual(["guestEmail"]);
    expect(rejected(adminReservationApiSchema, { ...base, partySize: 201 })).toEqual(["partySize"]);
  });

  it("rejects unknown states and nonsense numbers", () => {
    expect(rejected(adminReservationApiSchema, { ...base, status: "arrived" })).toEqual(["status"]);
    expect(rejected(adminReservationApiSchema, { ...base, source: "fax" })).toEqual(["source"]);
    expect(rejected(adminReservationApiSchema, { ...base, durationMinutes: 0 })).toEqual(["durationMinutes"]);
    expect(rejected(adminReservationApiSchema, { ...base, bufferMinutes: -5 })).toEqual(["bufferMinutes"]);
    expect(rejected(adminReservationApiSchema, { ...base, requiredTagIds: ["kein-uuid"] })).toEqual(["requiredTagIds"]);
    expect(rejected(adminReservationApiSchema, { ...base, partySize: 0 })).toEqual(["partySize"]);
  });
});

describe("restaurant slug", () => {
  const create = (slug: string) => ({
    name: "Bella Italia",
    slug,
    city: "Berlin",
    country: "DE",
    ownerFirstName: "Maria",
    ownerLastName: "Müller",
    ownerEmail: "maria@example.com",
    plan: "starter",
  });

  it.each(["bella", "bella-italia", "bella-italia-2", "24h", "a"])("accepts %s", (slug) => {
    expect(ok(restaurantCreateSchema, create(slug))).toBe(true);
    expect(ok(restaurantCreateApiSchema, { name: "x", slug })).toBe(true);
    expect(ok(restaurantUpdateSchema, { slug })).toBe(true);
  });

  it.each(["Bella", "bella italia", "bella_italia", "-bella", "bella-", "bella--italia", "bäcker", "a/b", "a.b", ""])(
    "rejects %s",
    (slug) => {
      expect(rejected(restaurantCreateSchema, create(slug))).toEqual(["slug"]);
      expect(rejected(restaurantCreateApiSchema, { name: "x", slug })).toEqual(["slug"]);
      expect(ok(restaurantUpdateSchema, { slug })).toBe(false);
    },
  );

  it("knows three plans", () => {
    for (const plan of ["starter", "pro", "kette"]) expect(ok(restaurantCreateSchema, { ...create("a"), plan })).toBe(true);
    expect(rejected(restaurantCreateSchema, { ...create("a"), plan: "gratis" })).toEqual(["plan"]);
  });
});

describe("restaurant settings", () => {
  it("rejects an empty update", () => {
    expect(ok(restaurantUpdateSchema, {})).toBe(false);
  });

  it("accepts single settings", () => {
    for (const update of [
      { name: "Neuer Name" },
      { minAdvanceHours: 0 },
      { maxAdvanceDays: 365 },
      { bookingPageActive: false },
      { requestModeAbovePartySize: null },
      { themeMode: "auto" },
      { bookingLanguage: "en" },
      { sameDayCutoff: "17:00" },
      { turnoverByPartySize: { "2": 75, "6": 150 } },
    ]) {
      expect(ok(restaurantUpdateSchema, update), JSON.stringify(update)).toBe(true);
    }
  });

  it("keeps booking rules within sensible bounds", () => {
    for (const update of [
      { name: "" },
      { minAdvanceHours: -1 },
      { maxAdvanceDays: 0 },
      { slotIntervalMinutes: 4 },
      { defaultTurnoverMinutes: 10 },
      { bufferMinutes: -1 },
      { maxPartySize: 0 },
      { minAdvanceHours: 1.5 },
      { cornerRadius: 25 },
      { themeMode: "neon" },
      { bookingLanguage: "fr" },
      { confirmationMode: "auto" },
      { buttonStyle: "3d" },
    ]) {
      expect(ok(restaurantUpdateSchema, update), JSON.stringify(update)).toBe(false);
    }
  });

  it("accepts a #rrggbb colour or none", () => {
    expect(ok(restaurantUpdateSchema, { primaryColor: "#14422b" })).toBe(true);
    expect(ok(restaurantUpdateSchema, { primaryColor: "#14422B" })).toBe(true);
    expect(ok(restaurantUpdateSchema, { primaryColor: "" })).toBe(true);
    for (const primaryColor of ["14422b", "#fff", "red", "#14422b;}", "#14422g"]) {
      expect(ok(restaurantUpdateSchema, { primaryColor }), primaryColor).toBe(false);
    }
  });

  it("accepts harmless custom CSS and rejects what the sanitizer rejects", () => {
    expect(ok(restaurantUpdateSchema, { customCss: "h1 { letter-spacing: 1px }" })).toBe(true);
    expect(ok(restaurantUpdateSchema, { customCss: "" })).toBe(true);
    expect(ok(restaurantUpdateSchema, { customCss: null })).toBe(true);
    expect(ok(restaurantUpdateSchema, { customCss: "</style><script>alert(1)</script>" })).toBe(false);
    expect(ok(restaurantUpdateSchema, { customCss: "@import url(https://evil.example/x.css);" })).toBe(false);
    expect(ok(restaurantUpdateSchema, { customCss: "} body { display: none } .x {" })).toBe(false);
    expect(ok(restaurantUpdateSchema, { customCss: "a".repeat(CUSTOM_CSS_MAX_LENGTH + 1) })).toBe(false);
  });

  it("accepts only http and https links for terms, imprint and privacy", () => {
    for (const field of ["termsUrl", "impressumUrl", "privacyUrl"]) {
      expect(ok(restaurantUpdateSchema, { [field]: "https://example.com/agb" }), field).toBe(true);
      expect(ok(restaurantUpdateSchema, { [field]: "http://example.com" }), field).toBe(true);
      expect(ok(restaurantUpdateSchema, { [field]: "" }), field).toBe(true);
      expect(ok(restaurantUpdateSchema, { [field]: null }), field).toBe(true);
      for (const url of ["javascript:alert(1)", "data:text/html,x", "example.com", "//example.com", "https://a b.com", "mailto:a@b.de"]) {
        expect(ok(restaurantUpdateSchema, { [field]: url }), `${field} ${url}`).toBe(false);
      }
    }
  });

  it("allows up to three custom fields with a label", () => {
    const field = { label: "Allergien", type: "text", required: false };
    expect(ok(restaurantUpdateSchema, { customFields: [field, field, field] })).toBe(true);
    expect(ok(restaurantUpdateSchema, { customFields: [field, field, field, field] })).toBe(false);
    expect(ok(restaurantUpdateSchema, { customFields: [{ ...field, label: "" }] })).toBe(false);
    expect(ok(restaurantUpdateSchema, { customFields: [{ ...field, type: "checkbox" }] })).toBe(false);
    expect(ok(restaurantUpdateSchema, { customFields: null })).toBe(true);
  });

  it("accepts every floor plan element type", () => {
    const elements = [
      { id: "w1", type: "wall", points: [{ x: 0, y: 0 }, { x: 10, y: 0 }], thickness: 2 },
      { id: "d1", type: "divider", points: [{ x: 0, y: 0 }, { x: 0, y: 5 }] },
      { id: "t1", type: "door", x: 3, y: 0, width: 1, angle: 90 },
      { id: "l1", type: "label", x: 1, y: 1, text: "Terrasse", fontSize: 14 },
      { id: "a1", type: "areaShape", areaId: UUID, points: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }] },
      { id: "old", type: "wall", x1: 0, y1: 0, x2: 4, y2: 0 },
    ];
    expect(ok(restaurantUpdateSchema, { floorPlanElements: elements })).toBe(true);
    expect(ok(restaurantUpdateSchema, { floorPlanElements: [{ id: "w", type: "wall", points: [{ x: 0, y: 0 }] }] })).toBe(false);
    expect(ok(restaurantUpdateSchema, { floorPlanElements: [{ id: "x", type: "window", x: 0, y: 0 }] })).toBe(false);
  });

  // The font name ends up inside a <style> element on the public booking
  // page (see the buildScopedBookingCss test). Any string is accepted here.
  it("accepts only the fonts the design settings offer", () => {
    expect(ok(restaurantUpdateSchema, { fontFamily: "Playfair Display" })).toBe(true);
    expect(ok(restaurantUpdateSchema, { fontFamily: 'x"}</style><script>alert(1)</script>' })).toBe(false);
  });

  // A negative or fractional turnover time is stored and used as the length
  // of a reservation; a negative threshold puts every booking in request mode.
  it("rejects turnover times and thresholds that make no sense", () => {
    expect(ok(restaurantUpdateSchema, { turnoverByPartySize: { "2": -30 } })).toBe(false);
    expect(ok(restaurantUpdateSchema, { turnoverByPartySize: { "2": 12.5 } })).toBe(false);
    expect(ok(restaurantUpdateSchema, { requestModeAbovePartySize: -1 })).toBe(false);
  });
});

describe("tables", () => {
  const table = { name: "T1", minCapacity: 2, maxCapacity: 4 };

  it("accepts a table and its placement", () => {
    expect(ok(tableSchema, table)).toBe(true);
    expect(
      ok(tableSchema, {
        ...table,
        areaId: null,
        posX: -500,
        posY: 500,
        rotation: 359,
        shape: "round",
        size: "lg",
        seatLayout: { top: 2, bottom: 2, left: 0, right: 0 },
        tags: [UUID],
        combiSeatsLost: { [UUID]: 1 },
      }),
    ).toBe(true);
  });

  it("requires maximum capacity at or above the minimum", () => {
    expect(rejected(tableSchema, { ...table, minCapacity: 5, maxCapacity: 4 })).toEqual(["maxCapacity"]);
    expect(ok(tableSchema, { ...table, minCapacity: 4, maxCapacity: 4 })).toBe(true);
  });

  it("rejects capacities below one and placements off the plan", () => {
    expect(rejected(tableSchema, { ...table, minCapacity: 0 })).toEqual(["minCapacity"]);
    expect(rejected(tableSchema, { ...table, posX: 501 })).toEqual(["posX"]);
    expect(rejected(tableSchema, { ...table, rotation: 360 })).toEqual(["rotation"]);
    expect(rejected(tableSchema, { ...table, name: "" })).toEqual(["name"]);
    expect(rejected(tableSchema, { ...table, status: "broken" })).toEqual(["status"]);
    expect(rejected(tableSchema, { ...table, tags: ["vip"] })).toEqual(["tags"]);
  });

  it("lets an update change single fields", () => {
    expect(ok(tableUpdateSchema, { status: "maintenance" })).toBe(true);
    expect(ok(tableUpdateSchema, { maxCapacity: 6 })).toBe(true);
    expect(ok(tableUpdateSchema, { maxCapacity: 0 })).toBe(false);
  });
});

describe("staff accounts", () => {
  it("login needs an address and a password", () => {
    expect(ok(loginSchema, { email: "a@example.com", password: "x" })).toBe(true);
    expect(rejected(loginSchema, { email: "a@example.com", password: "" })).toEqual(["password"]);
    expect(rejected(loginSchema, { email: "", password: "x" })).toEqual(["email"]);
  });

  it("passwords have 8 to 200 characters", () => {
    expect(ok(passwordField, "1234567")).toBe(false);
    expect(ok(passwordField, "12345678")).toBe(true);
    expect(ok(passwordField, "x".repeat(200))).toBe(true);
    expect(ok(passwordField, "x".repeat(201))).toBe(false);
    expect(ok(setPasswordApiSchema, { newPassword: "kurz" })).toBe(false);
    expect(rejected(changePasswordApiSchema, { currentPassword: "", newPassword: "12345678" })).toEqual(["currentPassword"]);
  });

  // No default role in the schema any more: the route gives an invitation
  // into a restaurant the role "Empfang" and never copies an account role.
  it("an invite trims names, lower-cases the address and names no role by itself", () => {
    const parsed = userInviteApiSchema.parse({
      firstName: "  Anna ",
      lastName: " Schmidt",
      email: "  Anna.Schmidt@Example.COM ",
      orgId: "",
      restaurantId: UUID,
    });
    expect(parsed).toEqual({
      firstName: "Anna",
      lastName: "Schmidt",
      email: "anna.schmidt@example.com",
      orgId: null,
      restaurantId: UUID,
    });
  });

  it("an invite rejects unknown roles, bad ids and blank names", () => {
    const base = { firstName: "Anna", lastName: "Schmidt", email: "anna@example.com" };
    expect(rejected(userInviteApiSchema, { ...base, role: "superuser" })).toEqual(["role"]);
    expect(rejected(userInviteApiSchema, { ...base, restaurantId: "42" })).toEqual(["restaurantId"]);
    expect(rejected(userInviteApiSchema, { ...base, firstName: "   " })).toEqual(["firstName"]);
    expect(rejected(userInviteApiSchema, { ...base, email: "anna" })).toEqual(["email"]);
  });

  it("knows exactly the roles of the database enum", () => {
    expect([...USER_ROLE_VALUES].sort()).toEqual([...userRoleEnum.enumValues].sort());
  });

  it("updates need at least one field", () => {
    expect(ok(userUpdateApiSchema, {})).toBe(false);
    expect(ok(accountUpdateApiSchema, {})).toBe(false);
    expect(ok(userUpdateApiSchema, { role: "manager" })).toBe(true);
    expect(accountUpdateApiSchema.parse({ email: " NEU@Example.com " })).toEqual({ email: "neu@example.com" });
  });

  it("a membership needs a restaurant id", () => {
    expect(ok(membershipCreateApiSchema, { restaurantId: UUID })).toBe(true);
    expect(rejected(membershipCreateApiSchema, { restaurantId: "x" })).toEqual(["restaurantId"]);
  });
});

describe("shifts", () => {
  const shift = { dayOfWeek: 4, name: "Abend", startTime: "18:00", endTime: "22:00" };

  it("accepts a shift, also one that ends after midnight", () => {
    expect(ok(shiftSchema, shift)).toBe(true);
    expect(ok(shiftSchema, { ...shift, endTime: "25:30" })).toBe(true);
    expect(ok(shiftSchema, { ...shift, endTime: "47:59" })).toBe(true);
    expect(ok(shiftsUpdateSchema, { shifts: [shift, { ...shift, dayOfWeek: 5 }] })).toBe(true);
    expect(ok(shiftsUpdateSchema, { shifts: [] })).toBe(true);
    expect(ok(shiftSchema, { ...shift, name: "" })).toBe(true);
    expect(ok(shiftSchema, { ...shift, name: undefined })).toBe(true);
  });

  it("rejects days outside Monday to Sunday and impossible times", () => {
    expect(rejected(shiftSchema, { ...shift, dayOfWeek: 7 })).toEqual(["dayOfWeek"]);
    expect(rejected(shiftSchema, { ...shift, dayOfWeek: -1 })).toEqual(["dayOfWeek"]);
    expect(rejected(shiftSchema, { ...shift, startTime: "24:00" })).toEqual(["startTime"]);
    expect(rejected(shiftSchema, { ...shift, endTime: "48:00" })).toEqual(["endTime"]);
    expect(rejected(shiftSchema, { ...shift, endTime: "22:60" })).toEqual(["endTime"]);
    expect(rejected(shiftSchema, { ...shift, guestsPerStart: 0 })).toEqual(["guestsPerStart"]);
  });

  // Such a shift is saved and never offers a slot, so the restaurant looks
  // closed that day without any hint why.
  it("rejects a shift that ends before it starts", () => {
    expect(ok(shiftSchema, { ...shift, startTime: "18:00", endTime: "12:00" })).toBe(false);
    expect(ok(shiftSchema, { ...shift, startTime: "18:00", endTime: "18:00" })).toBe(false);
  });
});

describe("events", () => {
  const event = {
    title: "Weinabend",
    slug: "weinabend",
    startsAt: "2026-07-03T19:00:00+02:00",
    endsAt: "2026-07-03T23:00:00+02:00",
  };

  it("accepts an event and fills the defaults", () => {
    expect(eventCreateSchema.parse(event)).toMatchObject({
      description: "",
      published: false,
      signupEnabled: false,
      blockEnabled: false,
      blockWholeHouse: false,
      blockedTableIds: [],
    });
  });

  it("accepts the local date-time format of a browser input", () => {
    expect(ok(eventCreateSchema, { ...event, startsAt: "2026-07-03T19:00", endsAt: "2026-07-03T23:00" })).toBe(true);
  });

  it("requires the end after the start", () => {
    expect(rejected(eventCreateSchema, { ...event, endsAt: event.startsAt })).toEqual(["endsAt"]);
    expect(rejected(eventCreateSchema, { ...event, endsAt: "2026-07-03T18:00:00+02:00" })).toEqual(["endsAt"]);
  });

  it("rejects a bad slug, a missing title and impossible sign-up settings", () => {
    expect(rejected(eventCreateSchema, { ...event, slug: "Wein Abend" })).toEqual(["slug"]);
    expect(rejected(eventCreateSchema, { ...event, title: "" })).toEqual(["title"]);
    expect(rejected(eventCreateSchema, { ...event, signupCapacity: 0 })).toEqual(["signupCapacity"]);
    expect(rejected(eventCreateSchema, { ...event, signupPriceCents: -1 })).toEqual(["signupPriceCents"]);
    expect(rejected(eventCreateSchema, { ...event, blockedTableIds: ["t1"] })).toEqual(["blockedTableIds"]);
    expect(rejected(eventCreateSchema, { ...event, startsAt: "nächsten Freitag" })).toEqual(["startsAt"]);
  });

  it("a sign-up defaults to one person and takes at most fifty", () => {
    const signup = { firstName: "Anna", lastName: "Schmidt", email: "anna@example.com" };
    expect(eventSignupSchema.parse(signup).partySize).toBe(1);
    expect(ok(eventSignupSchema, { ...signup, partySize: 50 })).toBe(true);
    expect(rejected(eventSignupSchema, { ...signup, partySize: 51 })).toEqual(["partySize"]);
    expect(rejected(eventSignupSchema, { ...signup, email: "anna" })).toEqual(["email"]);
  });
});

describe("resources", () => {
  it("accepts a resource with its pricing", () => {
    expect(ok(resourceSchema, { name: "Kegelbahn" })).toBe(true);
    expect(
      ok(resourceSchema, {
        name: "Kegelbahn",
        quantity: 2,
        minDurationMinutes: 60,
        maxDurationMinutes: 180,
        slotIntervalMinutes: 30,
        priceMode: "per_hour",
        priceCents: 2400,
        bufferMinutes: 15,
      }),
    ).toBe(true);
  });

  it("requires the longest duration at or above the shortest, on create and on update", () => {
    const bad = { minDurationMinutes: 120, maxDurationMinutes: 60 };
    expect(rejected(resourceSchema, { name: "Kegelbahn", ...bad })).toEqual(["maxDurationMinutes"]);
    expect(rejected(resourceUpdateSchema, bad)).toEqual(["maxDurationMinutes"]);
    expect(ok(resourceUpdateSchema, { minDurationMinutes: 120 })).toBe(true);
    expect(ok(resourceUpdateSchema, { minDurationMinutes: 60, maxDurationMinutes: 60 })).toBe(true);
  });

  it("keeps numbers within bounds", () => {
    for (const update of [
      { quantity: 0 },
      { minDurationMinutes: 10 },
      { maxDurationMinutes: 721 },
      { slotIntervalMinutes: 5 },
      { priceCents: -1 },
      { priceCents: 12.5 },
      { priceMode: "per_minute" },
      { taxRate: 51 },
      { maxAdvanceDays: 0 },
      { name: "" },
    ]) {
      expect(ok(resourceUpdateSchema, update), JSON.stringify(update)).toBe(false);
    }
  });

  it("a category gets default description and icon", () => {
    expect(resourceCategorySchema.parse({ name: "Sport", slug: "sport" })).toMatchObject({
      description: "",
      icon: "Gamepad2",
    });
    expect(rejected(resourceCategorySchema, { name: "Sport", slug: "Sport!" })).toEqual(["slug"]);
  });

  it("opening hours follow the shift rules", () => {
    const hours = (endTime: string) => ({ hours: [{ dayOfWeek: 0, startTime: "10:00", endTime }] });
    expect(ok(resourceOpeningHoursUpdateSchema, hours("26:00"))).toBe(true);
    expect(ok(resourceOpeningHoursUpdateSchema, hours("48:00"))).toBe(false);
  });

  it("a block and a public booking need an end after the start", () => {
    const range = { startsAt: "2026-07-03T10:00:00Z", endsAt: "2026-07-03T12:00:00Z" };
    expect(ok(resourceBlockSchema, range)).toBe(true);
    expect(rejected(resourceBlockSchema, { ...range, endsAt: range.startsAt })).toEqual(["endsAt"]);
    expect(ok(resourceBlockSchema, { startsAt: "gestern", endsAt: "morgen" })).toBe(false);

    const bookingRequest = {
      resourceId: UUID,
      ...range,
      partySize: 4,
      firstName: "Anna",
      lastName: "Schmidt",
      email: "anna@example.com",
    };
    expect(ok(resourceBookingPublicSchema, bookingRequest)).toBe(true);
    expect(rejected(resourceBookingPublicSchema, { ...bookingRequest, endsAt: "2026-07-03T09:00:00Z" })).toEqual(["endsAt"]);
    expect(rejected(resourceBookingPublicSchema, { ...bookingRequest, resourceId: "kegelbahn" })).toEqual(["resourceId"]);
    expect(rejected(resourceBookingPublicSchema, { ...bookingRequest, partySize: 0 })).toEqual(["partySize"]);
  });
});

describe("zodFieldErrors", () => {
  it("keeps the first message per top-level field", () => {
    const res = bookingReserveApiSchema.safeParse(booking({ email: "", customFields: [{ id: "cf_a", value: "x".repeat(501) }] }));
    expect(res.success).toBe(false);
    if (!res.success) {
      const errors = zodFieldErrors(res.error);
      expect(errors.email).toBe("email is required");
      expect(Object.keys(errors).sort()).toEqual(["customFields", "email"]);
    }
  });
});
