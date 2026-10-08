import { describe, expect, it } from "vitest";
import {
  eventDateErrors,
  isEventImageUrl,
  parseEventInstant,
  signedUpPersons,
  suggestEventSlug,
} from "@/lib/event-rules";
import { eventSignupUpdateSchema, eventStaffSignupSchema, eventUpdateSchema } from "@/lib/validations";

describe("parseEventInstant", () => {
  it("takes a date with a zone as it is", () => {
    expect(parseEventInstant("2026-10-30T18:00:00.000Z")?.toISOString()).toBe("2026-10-30T18:00:00.000Z");
    expect(parseEventInstant("2026-10-30T19:00:00+01:00")?.toISOString()).toBe("2026-10-30T18:00:00.000Z");
  });

  it("reads the value of a date-time field on the restaurant's clock", () => {
    // Winter: Berlin is one hour ahead of UTC, summer: two.
    expect(parseEventInstant("2026-10-30T19:00")?.toISOString()).toBe("2026-10-30T18:00:00.000Z");
    expect(parseEventInstant("2026-07-03T19:00")?.toISOString()).toBe("2026-07-03T17:00:00.000Z");
    expect(parseEventInstant("2026-07-03T19:00:00")?.toISOString()).toBe("2026-07-03T17:00:00.000Z");
  });

  it.each(["garbage", "", "2026-13-45T99:00", "2026-02-30T10:00", "2026-10-30", "0202-10-30T19:00", "30.10.2026 19:00", null, 5])(
    "refuses %j",
    (value) => {
      expect(parseEventInstant(value)).toBeNull();
    },
  );
});

describe("eventDateErrors", () => {
  const at = (iso: string) => new Date(iso);
  const event = { startsAt: at("2026-10-30T18:00:00Z"), endsAt: at("2026-10-30T21:00:00Z") };

  it("accepts an event without a deadline and one with a deadline before the end", () => {
    expect(eventDateErrors(event)).toEqual({});
    expect(eventDateErrors({ ...event, signupClosesAt: null })).toEqual({});
    expect(eventDateErrors({ ...event, signupClosesAt: at("2026-10-29T12:00:00Z") })).toEqual({});
    // Still open during the event: allowed.
    expect(eventDateErrors({ ...event, signupClosesAt: at("2026-10-30T19:00:00Z") })).toEqual({});
  });

  it("wants the end after the start", () => {
    expect(Object.keys(eventDateErrors({ ...event, endsAt: event.startsAt }))).toEqual(["endsAt"]);
    expect(Object.keys(eventDateErrors({ ...event, endsAt: at("2026-10-30T17:00:00Z") }))).toEqual(["endsAt"]);
  });

  it("wants the deadline before the end", () => {
    expect(Object.keys(eventDateErrors({ ...event, signupClosesAt: event.endsAt }))).toEqual(["signupClosesAt"]);
    expect(Object.keys(eventDateErrors({ ...event, signupClosesAt: at("2026-11-02T10:00:00Z") }))).toEqual([
      "signupClosesAt",
    ]);
  });
});

describe("isEventImageUrl", () => {
  it.each(["https://example.com/a.jpg", "HTTPS://example.com/a.jpg", "/uploads/abc/hero.webp"])("accepts %s", (url) => {
    expect(isEventImageUrl(url)).toBe(true);
  });

  it.each([
    "http://example.com/a.jpg",
    "javascript:alert(1)",
    "data:image/png;base64,AAAA",
    "//example.com/a.jpg",
    "example.com/a.jpg",
    "https://",
    "https://example.com/a b.jpg",
    "",
  ])("refuses %j", (url) => {
    expect(isEventImageUrl(url)).toBe(false);
  });
});

describe("suggestEventSlug", () => {
  it("offers the year of the event first, then counts", () => {
    expect(suggestEventSlug("sommerfest", ["sommerfest"], 2027)).toBe("sommerfest-2027");
    expect(suggestEventSlug("sommerfest", ["sommerfest", "sommerfest-2027"], 2027)).toBe("sommerfest-2");
    expect(suggestEventSlug("sommerfest", ["sommerfest", "sommerfest-2027", "sommerfest-2"], 2027)).toBe("sommerfest-3");
  });

  it("does not add the year twice", () => {
    expect(suggestEventSlug("sommerfest-2027", ["sommerfest-2027"], 2027)).toBe("sommerfest-2027-2");
  });

  it("counts when no year is known", () => {
    expect(suggestEventSlug("weinabend", ["weinabend"])).toBe("weinabend-2");
  });

  it("stays inside the length of the column", () => {
    const long = "a".repeat(120);
    const suggestion = suggestEventSlug(long, [long], 2027);
    expect(suggestion.length).toBeLessThanOrEqual(120);
    expect(suggestion.endsWith("-2027")).toBe(true);
  });
});

describe("signedUpPersons", () => {
  it("adds up the persons of every sign-up that is not cancelled", () => {
    expect(
      signedUpPersons([
        { partySize: 2, status: "confirmed" },
        { partySize: 3, status: "pending" },
        { partySize: 4, status: "cancelled" },
      ]),
    ).toBe(5);
    expect(signedUpPersons([])).toBe(0);
  });
});

describe("the schemas of the admin routes", () => {
  const fields = (schema: { safeParse: (v: unknown) => { success: boolean; error?: { issues: { path: PropertyKey[] }[] } } }, value: unknown) => {
    const r = schema.safeParse(value);
    return r.success ? [] : [...new Set(r.error!.issues.map((i) => String(i.path[0])))].sort();
  };

  it("an update may name any subset of the fields", () => {
    expect(fields(eventUpdateSchema, {})).toEqual([]);
    expect(fields(eventUpdateSchema, { published: true })).toEqual([]);
    expect(fields(eventUpdateSchema, { signupClosesAt: null, signupCapacity: null, imageUrl: null })).toEqual([]);
  });

  it("an update checks what it names like a create", () => {
    expect(fields(eventUpdateSchema, { startsAt: "garbage" })).toEqual(["startsAt"]);
    expect(fields(eventUpdateSchema, { endsAt: "2026-13-45T99:00" })).toEqual(["endsAt"]);
    expect(fields(eventUpdateSchema, { signupClosesAt: "morgen" })).toEqual(["signupClosesAt"]);
    expect(fields(eventUpdateSchema, { slug: "Wein Abend" })).toEqual(["slug"]);
    expect(fields(eventUpdateSchema, { signupPriceCents: 99_999_999_999 })).toEqual(["signupPriceCents"]);
    expect(fields(eventUpdateSchema, { signupCapacity: 99_999_999 })).toEqual(["signupCapacity"]);
    expect(fields(eventUpdateSchema, { imageUrl: "http://example.com/a.jpg" })).toEqual(["imageUrl"]);
  });

  it("a sign-up status outside the list is refused", () => {
    expect(fields(eventSignupUpdateSchema, { status: "banana" })).toEqual(["status"]);
    expect(fields(eventSignupUpdateSchema, { status: "cancelled", notifyGuest: false })).toEqual([]);
    expect(fields(eventSignupUpdateSchema, { notes: "kommt später" })).toEqual([]);
  });

  it("a sign-up entered by staff needs a name and persons, no address", () => {
    expect(fields(eventStaffSignupSchema, { firstName: "Paul", lastName: "Panther", partySize: 3 })).toEqual([]);
    expect(fields(eventStaffSignupSchema, { firstName: "Paul", lastName: "Panther", partySize: 3, email: "", phone: "" })).toEqual([]);
    expect(fields(eventStaffSignupSchema, { firstName: "", lastName: " ", partySize: 0, email: "x" })).toEqual([
      "email",
      "firstName",
      "lastName",
      "partySize",
    ]);
  });
});
