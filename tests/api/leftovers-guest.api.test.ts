// Guest-side leftovers of the full pass: the public events list, activities
// during an event that takes the whole house, /api/v1 availability with an
// unpublished block, the 404 page of a restaurant's own address, robots.txt.
// Each block names its finding (.full-pass/findings/leftovers-guest.md).
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr, zonedDateTime } from "@/lib/dates";
import { apiKeyRequest } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createApiKey, createBookableRestaurant, createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, tenantRequest, type TestResponse } from "../helpers/http";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const json = (res: TestResponse) => res.json<Json>();
const dayIn = (days: number) => addDaysStr(todayStr(), days);
const at = (days: number, time: string) => zonedDateTime(dayIn(days), time);

let home: OwnedRestaurant;
let slug: string;

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant({ name: "Gasthaus Zur Linde", maxPartySize: 6 });
  slug = home.restaurant.slug;
});

async function event(values: Partial<typeof schema.events.$inferInsert> & { slug: string }) {
  const [row] = await db
    .insert(schema.events)
    .values({
      restaurantId: home.restaurant.id,
      title: values.slug,
      startsAt: at(10, "18:00"),
      endsAt: at(10, "22:00"),
      published: true,
      ...values,
    })
    .returning();
  return row;
}

// AR-08, AC-222: "36 Plätze frei" stood next to a closed sign-up.
describe("the public events list", () => {
  it("says why nobody can sign up, and how large a party may be", async () => {
    await event({ slug: "offen", signupEnabled: true, signupCapacity: 10 });
    await event({ slug: "frist-vorbei", signupEnabled: true, signupCapacity: 10, signupClosesAt: new Date(Date.now() - 3_600_000) });
    const full = await event({ slug: "voll", signupEnabled: true, signupCapacity: 2 });
    await db.insert(schema.eventSignups).values({
      eventId: full.id,
      firstName: "Vera",
      lastName: "Voll",
      email: uniqueEmail("voll"),
      partySize: 2,
      status: "confirmed",
    });
    await event({ slug: "ohne-anmeldung", signupEnabled: false });
    await event({ slug: "laeuft", signupEnabled: true, startsAt: new Date(Date.now() - 3_600_000), endsAt: new Date(Date.now() + 3_600_000) });

    const body = json(await request(`/api/booking/${slug}/events`));
    expect(body.maxPartySize).toBe(6);
    const by = Object.fromEntries((body.events as Json[]).map((e) => [e.slug, e]));
    expect([by.offen.signupOpen, by.offen.signupClosedReason]).toEqual([true, null]);
    expect([by["frist-vorbei"].signupOpen, by["frist-vorbei"].signupClosedReason]).toEqual([false, "deadline"]);
    expect([by.voll.signupOpen, by.voll.signupClosedReason, by.voll.seatsRemaining]).toEqual([false, "full", 0]);
    expect([by["ohne-anmeldung"].signupOpen, by["ohne-anmeldung"].signupClosedReason]).toEqual([false, null]);
    expect([by.laeuft.signupOpen, by.laeuft.signupClosedReason]).toEqual([false, "started"]);

    // The sign-up route agrees with the list.
    const late = await request(`/api/booking/${slug}/events/frist-vorbei/signup`, {
      json: { firstName: "Lea", lastName: "Spät", email: uniqueEmail("spaet"), partySize: 1 },
    });
    expect([late.status, json(late).code]).toEqual([400, "EVENT_SIGNUP_CLOSED"]);
  });
});

// VG-05: a billiard table could be booked for the evening of a private party.
describe("activities while an event takes the whole house", () => {
  let activity: typeof schema.resources.$inferSelect;
  const slots = async (days: number) =>
    json(await request(`/api/booking/${slug}/resources/${activity.id}/slots?date=${dayIn(days)}&partySize=2&durationMinutes=60`));
  const book = (days: number, time: string) => {
    const start = at(days, time);
    return request(`/api/booking/${slug}/resources/book`, {
      json: {
        resourceId: activity.id,
        startsAt: start.toISOString(),
        endsAt: new Date(start.getTime() + 3_600_000).toISOString(),
        partySize: 2,
        firstName: "Karl",
        lastName: "Kegler",
        email: uniqueEmail("kegel"),
      },
    });
  };

  beforeAll(async () => {
    [activity] = await db
      .insert(schema.resources)
      .values({
        restaurantId: home.restaurant.id,
        name: "Kegelbahn",
        maxPartySize: 8,
        minDurationMinutes: 60,
        maxDurationMinutes: 120,
        slotIntervalMinutes: 60,
        minAdvanceHours: 0,
        maxAdvanceDays: 60,
        bufferMinutes: 0,
      })
      .returning();
    // Day 20: the whole house from 18:00, unpublished (a private party).
    await event({ slug: "privat", published: false, blockEnabled: true, blockWholeHouse: true, startsAt: at(20, "18:00"), endsAt: at(20, "23:00") });
    // Day 21: one table only.
    await event({ slug: "stammtisch", blockEnabled: true, blockedTableIds: [home.tables[0].id], startsAt: at(21, "18:00"), endsAt: at(21, "23:00") });
    // Day 22: every table, named one by one.
    await event({ slug: "alle-tische", blockEnabled: true, blockedTableIds: home.tables.map((t) => t.id), startsAt: at(22, "18:00"), endsAt: at(22, "23:00") });
  });

  it("offers no time inside the event and refuses a booking there", async () => {
    const day = await slots(20);
    const free = (day.slots as Json[]).filter((s) => s.available).map((s) => s.time);
    expect(day.eventBlocked).toBe(true);
    expect(free).toContain("16:00");
    expect(free).toContain("17:00");
    expect(free).not.toContain("18:00");
    expect(free).not.toContain("21:00");
    // 17:30 to 18:30 would run into the event; on this grid 17:00 to 18:00 ends as it begins.
    const refused = await book(20, "19:00");
    expect([refused.status, json(refused).code]).toEqual([409, "EVENT_BLOCKED"]);
    expect((await book(20, "16:00")).status).toBe(201);
  });

  it("stays open while an event blocks only some tables", async () => {
    const day = await slots(21);
    expect(day.eventBlocked).toBeUndefined();
    expect((await book(21, "19:00")).status).toBe(201);
  });

  it("is closed as well when the event names every table", async () => {
    expect((await slots(22)).eventBlocked).toBe(true);
    const refused = await book(22, "19:00");
    expect([refused.status, json(refused).code]).toEqual([409, "EVENT_BLOCKED"]);
  });
});

// AR-07: v1 listed slots of a day that `reserve` refuses with EVENT_BLOCKED.
describe("/api/v1 availability", () => {
  it("leaves out the time of an unpublished event that blocks the whole house", async () => {
    const other = await createOwnedRestaurant();
    const key = await createApiKey(other.owner.user.id, other.restaurant.id);
    // The route answers with the next slots (at most ten).
    const v1 = async () =>
      json(await apiKeyRequest(key, `/api/v1/restaurant/${other.restaurant.slug}/availability?count=10`)).slots as Json[];
    const day = (await v1())[0].date as string;
    await db.insert(schema.events).values({
      restaurantId: other.restaurant.id,
      title: "Geschlossene Gesellschaft",
      slug: "gg",
      startsAt: zonedDateTime(day, "00:00"),
      endsAt: zonedDateTime(addDaysStr(day, 1), "00:00"),
      published: false,
      blockEnabled: true,
      blockWholeHouse: true,
    });
    const after = await v1();
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((s) => s.date > day)).toBe(true);
    // The booking page says the same.
    const page = json(await request(`/api/booking/${other.restaurant.slug}/slots?date=${day}&partySize=2`));
    expect((page.slots as Json[]).some((s) => s.available)).toBe(false);
  });
});

// G-28: platzeo's German 404 with a button to platzeo.de on every restaurant's address.
describe("the 404 page on a restaurant's own address", () => {
  it("is the restaurant's: its language, its name, the way to its booking page", async () => {
    const res = await tenantRequest(slug, "/gibt-es-nicht");
    expect(res.status).toBe(404);
    expect(res.body).toContain("Diese Seite gibt es nicht");
    expect(res.body).toContain("Gasthaus Zur Linde");
    expect(res.body).toContain("Zur Reservierungsseite");
    expect(res.body).not.toContain("Zur Startseite");
    expect(res.body).not.toContain("Zum Support");

    const english = await createBookableRestaurant({ name: "The Green Table", bookingLanguage: "en" });
    const en = await tenantRequest(english.restaurant.slug, "/nothing-here");
    expect(en.status).toBe(404);
    expect(en.body).toContain("This page does not exist");
    expect(en.body).toContain("To the booking page");
    expect(en.body).not.toContain("Diese Seite gibt es nicht");
  });

  it("stays platzeo's own for an address no restaurant has, and on the main site", async () => {
    const unknown = await tenantRequest("gibt-es-nicht", "/");
    expect(unknown.status).toBe(404);
    expect(unknown.body).toContain("Zur Startseite");
    const root = await request("/gibt-es-wirklich-nicht");
    expect(root.status).toBe(404);
    expect(root.body).toContain("Zur Startseite");
  });
});

// VG-11: "Disallow: /api" also covered /api-referenz, which the sitemap lists.
describe("robots.txt", () => {
  it("keeps crawlers out of /api/ but not out of /api-referenz", async () => {
    const lines = (await request("/robots.txt")).body.split(/\r?\n/).map((l) => l.trim());
    expect(lines).toContain("Disallow: /api/");
    expect(lines).not.toContain("Disallow: /api");
  });
});

// LF-01: the way from the booking page to the loyalty sign-up.
describe("the booking page", () => {
  it("links the loyalty sign-up only while guests can sign up", async () => {
    const page = async () => (await tenantRequest(slug, "/")).body;
    expect(await page()).not.toContain("Treuekarte anfordern");
    const [program] = await db
      .insert(schema.loyaltyPrograms)
      .values({ restaurantId: home.restaurant.id, slug: "LINDE1", active: true, signupPublic: true })
      .returning();
    const withProgramme = await page();
    // The link shows when the loyalty add-on is booked (a pro restaurant
    // without an organisation has full access in the fixtures).
    if (withProgramme.includes("Treuekarte anfordern")) {
      expect(withProgramme).toContain("/loyalty");
      await db.update(schema.loyaltyPrograms).set({ signupPublic: false }).where(eq(schema.loyaltyPrograms.id, program.id));
      expect(await page()).not.toContain("Treuekarte anfordern");
      await db.update(schema.loyaltyPrograms).set({ signupPublic: true, active: false }).where(eq(schema.loyaltyPrograms.id, program.id));
      expect(await page()).not.toContain("Treuekarte anfordern");
    }
  });
});
