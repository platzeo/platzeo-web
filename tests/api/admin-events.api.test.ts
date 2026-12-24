/**
 * The admin API for events (Veranstaltungen) and their sign-ups.
 *
 * What used to go wrong (findings AC-205 to AC-215): a second event with the
 * same address and a bad date answered 500, an unknown sign-up status was
 * swallowed, deleting an event dropped every sign-up without a word to the
 * guests, the list counted sign-ups instead of persons, staff could not
 * enter a sign-up, and no guest heard when the restaurant changed one.
 */
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { login } from "../helpers/auth";
import { addDaysStr, todayStr } from "@/lib/dates";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { guestMailSettled } from "../helpers/events";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, tenantRequest, type CookieJar } from "../helpers/http";
import { expectNoMail, mailsTo, waitForMail } from "../helpers/mailpit";

let home: OwnedRestaurant;
let english: OwnedRestaurant;
let owner: CookieJar;
let englishOwner: CookieJar;

type Refusal = { error: string; code: string; errors?: Record<string, string> } & Record<string, unknown>;
type EventBody = typeof schema.events.$inferSelect & { signupCount?: number; signupPersons?: number };
type SignupBody = typeof schema.eventSignups.$inferSelect & { guestNotified?: boolean };

const DAY = 86_400_000;
const inDays = (days: number, hour = 18) => {
  const d = new Date(Date.now() + days * DAY);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
};

let seq = 0;
function eventInput(overrides: Record<string, unknown> = {}) {
  seq += 1;
  return {
    title: `Weinabend ${seq}`,
    slug: `weinabend-${seq}`,
    description: "",
    imageUrl: null,
    startsAt: inDays(10, 17),
    endsAt: inDays(10, 21),
    published: true,
    signupEnabled: true,
    signupCapacity: 4,
    signupClosesAt: null,
    signupPriceCents: null,
    blockEnabled: false,
    blockWholeHouse: false,
    blockedTableIds: [],
    ...overrides,
  };
}

async function createEvent(overrides: Record<string, unknown> = {}, jar: CookieJar = owner): Promise<EventBody> {
  const res = await request("/api/admin/events", { method: "POST", jar, json: eventInput(overrides) });
  expect(res.status, res.body).toBe(201);
  return res.json<EventBody>();
}

async function addSignup(
  eventId: string,
  values: Partial<typeof schema.eventSignups.$inferInsert> = {},
): Promise<typeof schema.eventSignups.$inferSelect> {
  const [row] = await db
    .insert(schema.eventSignups)
    .values({
      eventId,
      firstName: "Greta",
      lastName: "Gast",
      email: uniqueEmail("guest"),
      phone: "",
      partySize: 2,
      status: "confirmed",
      ...values,
    })
    .returning();
  return row;
}

const signupsOf = (eventId: string) =>
  db.select().from(schema.eventSignups).where(eq(schema.eventSignups.eventId, eventId));

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant({ phone: "+49 40 123456" });
  english = await createOwnedRestaurant({ bookingLanguage: "en" });
  owner = await login(home.owner.email, home.owner.password);
  englishOwner = await login(english.owner.email, english.owner.password);
});

describe("creating and changing an event", () => {
  it("answers 409 SLUG_TAKEN with a free address for a second event of the same name", async () => {
    const first = await createEvent({ slug: "sommerfest", startsAt: "2027-07-03T17:00:00.000Z", endsAt: "2027-07-03T21:00:00.000Z" });
    const res = await request("/api/admin/events", {
      method: "POST",
      jar: owner,
      json: eventInput({ slug: "sommerfest", startsAt: "2027-07-03T17:00:00.000Z", endsAt: "2027-07-03T21:00:00.000Z" }),
    });
    expect(res.status, res.body).toBe(409);
    const body = res.json<Refusal>();
    expect(body.code).toBe("SLUG_TAKEN");
    expect(body.errors?.slug).toMatch(/^Diese Adresse ist schon vergeben/);
    expect(body.suggestion).toBe("sommerfest-2027");

    // The suggestion is free; the next one counts on.
    await createEvent({ slug: "sommerfest-2027", startsAt: "2027-07-03T17:00:00.000Z", endsAt: "2027-07-03T21:00:00.000Z" });
    const again = await request("/api/admin/events", {
      method: "POST",
      jar: owner,
      json: eventInput({ slug: "sommerfest", startsAt: "2027-07-03T17:00:00.000Z", endsAt: "2027-07-03T21:00:00.000Z" }),
    });
    expect(again.json<Refusal>().suggestion).toBe("sommerfest-2");

    // Renaming onto a taken address is refused the same way.
    const other = await createEvent();
    const rename = await request(`/api/admin/events/${other.id}`, { method: "PUT", jar: owner, json: { slug: "sommerfest" } });
    expect(rename.status, rename.body).toBe(409);
    expect(rename.json<Refusal>().code).toBe("SLUG_TAKEN");
    expect(first.slug).toBe("sommerfest");
  });

  it("does not mind another restaurant's address", async () => {
    await createEvent({ slug: "hausmesse" });
    await createEvent({ slug: "hausmesse" }, englishOwner);
  });

  it.each([
    ["startsAt", { startsAt: "garbage" }],
    ["endsAt", { endsAt: "2026-13-45T99:00" }],
    ["signupClosesAt", { signupClosesAt: "morgen" }],
  ])("answers 400 at %s for a date that is none (create)", async (field, patch) => {
    const res = await request("/api/admin/events", { method: "POST", jar: owner, json: eventInput(patch) });
    expect(res.status, res.body).toBe(400);
    const body = res.json<Refusal>();
    expect(body.code).toBe("VALIDATION_FAILED");
    expect(Object.keys(body.errors ?? {})).toEqual([field]);
    expect(body.errors?.[field]).toBe("Bitte ein gültiges Datum mit Uhrzeit eingeben.");
  });

  it("checks dates on update like on create, and leaves a missing key as it is", async () => {
    const ev = await createEvent({ signupClosesAt: inDays(9) });
    const bad = await request(`/api/admin/events/${ev.id}`, { method: "PUT", jar: owner, json: { startsAt: "garbage" } });
    expect(bad.status, bad.body).toBe(400);
    expect(bad.json<Refusal>().errors).toEqual({ startsAt: "Bitte ein gültiges Datum mit Uhrzeit eingeben." });

    // End before the stored start. The stored deadline then lies after the
    // end too, and both fields are named.
    const reversed = await request(`/api/admin/events/${ev.id}`, { method: "PUT", jar: owner, json: { endsAt: inDays(5) } });
    expect(reversed.status, reversed.body).toBe(400);
    expect(Object.keys(reversed.json<Refusal>().errors ?? {})).toEqual(["endsAt", "signupClosesAt"]);
    const [unchanged] = await db.select().from(schema.events).where(eq(schema.events.id, ev.id));
    expect(unchanged.endsAt.toISOString()).toBe(new Date(ev.endsAt).toISOString());

    // A deadline after the end of the event.
    const late = await request(`/api/admin/events/${ev.id}`, { method: "PUT", jar: owner, json: { signupClosesAt: inDays(12) } });
    expect(late.status, late.body).toBe(400);
    expect(Object.keys(late.json<Refusal>().errors ?? {})).toEqual(["signupClosesAt"]);

    const ok = await request(`/api/admin/events/${ev.id}`, { method: "PUT", jar: owner, json: { published: false } });
    expect(ok.status, ok.body).toBe(200);
    const after = ok.json<EventBody>();
    expect(after.published).toBe(false);
    expect(after.title).toBe(ev.title);
    expect(after.signupCapacity).toBe(4);
    expect(new Date(after.startsAt).toISOString()).toBe(new Date(ev.startsAt).toISOString());
    expect(new Date(after.signupClosesAt!).toISOString()).toBe(new Date(ev.signupClosesAt!).toISOString());
  });

  it("reads a date without a zone on the restaurant's clock", async () => {
    const ev = await createEvent({ startsAt: "2027-01-15T19:00", endsAt: "2027-01-15T22:00" });
    // 19:00 in Berlin in winter is 18:00 UTC, whatever zone the server runs in.
    expect(new Date(ev.startsAt).toISOString()).toBe("2027-01-15T18:00:00.000Z");
    expect(new Date(ev.endsAt).toISOString()).toBe("2027-01-15T21:00:00.000Z");
  });

  it("names the field for an end before the start, a price and a capacity that are too large, and a bad image address", async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ endsAt: inDays(9) }, "endsAt"],
      [{ signupCapacity: 99_999_999 }, "signupCapacity"],
      [{ signupPriceCents: 9_999_999_999_900 }, "signupPriceCents"],
      [{ signupClosesAt: inDays(11) }, "signupClosesAt"],
      [{ imageUrl: "http://example.com/a.jpg" }, "imageUrl"],
      [{ imageUrl: "javascript:alert(1)" }, "imageUrl"],
      [{ title: "" }, "title"],
    ];
    for (const [patch, field] of cases) {
      const res = await request("/api/admin/events", { method: "POST", jar: owner, json: eventInput(patch) });
      expect(res.status, `${field}: ${res.body}`).toBe(400);
      const body = res.json<Refusal>();
      expect(Object.keys(body.errors ?? {}), res.body).toEqual([field]);
      // German, and not zod's own words.
      expect(body.errors?.[field]).not.toMatch(/Too |Invalid|expected/i);
    }
    // A picture on another server is refused as well (V2G-604): uploads only.
    const elsewhere = await request("/api/admin/events", {
      method: "POST",
      jar: owner,
      json: eventInput({ imageUrl: "https://example.com/a.jpg" }),
    });
    expect(elsewhere.status, elsewhere.body).toBe(400);
    expect(Object.keys(elsewhere.json<Refusal>().errors ?? {})).toEqual(["imageUrl"]);
    // An upload of this restaurant; the folder of another one is not (S2CD-3).
    const picture = `/uploads/${home.restaurant.id}/events/hero.webp`;
    const own = await createEvent({ imageUrl: picture });
    expect(own.imageUrl).toBe(picture);
    const nobodys = await request("/api/admin/events", { method: "POST", jar: owner, json: eventInput({ imageUrl: "/uploads/hero.webp" }) });
    expect(nobodys.status, nobodys.body).toBe(400);
  });

  // V2G-502: a deadline after the start was saved, and the booking page then
  // promised "Anmeldung bis 20:00 Uhr" for an event that starts at 19:00.
  it("refuses a sign-up deadline after the start, and guests sign up until the start at the latest", async () => {
    const late = await request("/api/admin/events", {
      method: "POST",
      jar: owner,
      json: eventInput({ signupClosesAt: inDays(10, 18) }),
    });
    expect(late.status, late.body).toBe(400);
    expect(late.json<Refusal>().errors).toEqual({
      signupClosesAt: "Der Anmeldeschluss darf nicht nach dem Beginn der Veranstaltung liegen.",
    });
    // At the start itself is "until the start".
    const ev = await createEvent({ signupClosesAt: inDays(10, 17) });
    const moved = await request(`/api/admin/events/${ev.id}`, {
      method: "PUT",
      jar: owner,
      json: { signupClosesAt: inDays(10, 20) },
    });
    expect(moved.status, moved.body).toBe(400);
    expect(Object.keys(moved.json<Refusal>().errors ?? {})).toEqual(["signupClosesAt"]);
    // Moving the start before the stored deadline is the same mistake.
    const earlier = await request(`/api/admin/events/${ev.id}`, {
      method: "PUT",
      jar: owner,
      json: { startsAt: inDays(10, 15) },
    });
    expect(earlier.status, earlier.body).toBe(400);
    expect(Object.keys(earlier.json<Refusal>().errors ?? {})).toEqual(["signupClosesAt"]);

    // Events saved before the rule: one that starts in ten days with a
    // deadline an hour into it, and one that runs right now.
    const slug = home.restaurant.slug;
    const [stored, running] = await db
      .insert(schema.events)
      .values([
        {
          restaurantId: home.restaurant.id,
          title: "Altbestand",
          slug: "altbestand",
          startsAt: new Date(inDays(10, 17)),
          endsAt: new Date(inDays(10, 21)),
          published: true,
          signupEnabled: true,
          signupClosesAt: new Date(inDays(10, 18)),
        },
        {
          restaurantId: home.restaurant.id,
          title: "Läuft gerade",
          slug: "laeuft-gerade",
          startsAt: new Date(Date.now() - 3_600_000),
          endsAt: new Date(Date.now() + 2 * 3_600_000),
          published: true,
          signupEnabled: true,
          signupClosesAt: new Date(Date.now() + 3_600_000),
        },
      ])
      .returning();
    type PublicEvent = { id: string; signupOpen: boolean; signupClosesAt: string | null; signupClosedReason: string | null };
    const list = (await request(`/api/booking/${slug}/events`)).json<{ events: PublicEvent[] }>().events;
    const shown = (id: string) => list.find((e) => e.id === id)!;
    // No "sign up by" after the start; open until the start.
    expect(shown(stored.id)).toMatchObject({ signupOpen: true, signupClosesAt: null });
    expect(shown(running.id)).toMatchObject({ signupOpen: false, signupClosedReason: "started", signupClosesAt: null });
    const signup = await request(`/api/booking/${slug}/events/${running.slug}/signup`, {
      json: { firstName: "Greta", lastName: "Gast", email: uniqueEmail("zu-spaet"), partySize: 1 },
    });
    expect([signup.status, signup.json<Refusal>().code]).toEqual([400, "EVENT_SIGNUP_CLOSED"]);
    for (const row of [stored, running]) await db.delete(schema.events).where(eq(schema.events.id, row.id));
  });

  it("answers 400 for a body that is not JSON", async () => {
    const res = await request("/api/admin/events", {
      method: "POST",
      jar: owner,
      body: "{not json",
      headers: { "Content-Type": "application/json" },
    });
    expect(res.status, res.body).toBe(400);
    expect(res.json<Refusal>().code).toBe("INVALID_JSON");
  });
});

describe("ids that cannot be or are not there", () => {
  it.each(["abc", UNKNOWN_ID])("answers 404 for the event %s", async (id) => {
    for (const [method, json] of [
      ["GET", undefined],
      ["PUT", { published: true }],
      ["DELETE", undefined],
    ] as const) {
      const res = await request(`/api/admin/events/${id}`, { method, jar: owner, json });
      expect(res.status, `${method} ${res.body}`).toBe(404);
      expect(res.json<Refusal>().code).toBe("NOT_FOUND");
    }
    const list = await request(`/api/admin/events/${id}/signups`, { jar: owner });
    expect(list.status, list.body).toBe(404);
    const add = await request(`/api/admin/events/${id}/signups`, {
      method: "POST",
      jar: owner,
      json: { firstName: "A", lastName: "B", partySize: 1 },
    });
    expect(add.status, add.body).toBe(404);
  });

  it.each(["abc", UNKNOWN_ID])("answers 404 for the sign-up %s", async (signupId) => {
    const ev = await createEvent();
    const put = await request(`/api/admin/events/${ev.id}/signups/${signupId}`, {
      method: "PUT",
      jar: owner,
      json: { status: "cancelled" },
    });
    expect(put.status, put.body).toBe(404);
    expect(put.json<Refusal>().code).toBe("NOT_FOUND");
    const del = await request(`/api/admin/events/${ev.id}/signups/${signupId}`, { method: "DELETE", jar: owner });
    expect(del.status, del.body).toBe(404);
  });

  it("does not show another restaurant's event or sign-up", async () => {
    const theirs = await createEvent({}, englishOwner);
    const signup = await addSignup(theirs.id);
    expect((await request(`/api/admin/events/${theirs.id}`, { jar: owner })).status).toBe(404);
    expect((await request(`/api/admin/events/${theirs.id}?force=1`, { method: "DELETE", jar: owner })).status).toBe(404);
    const put = await request(`/api/admin/events/${theirs.id}/signups/${signup.id}`, {
      method: "PUT",
      jar: owner,
      json: { status: "cancelled" },
    });
    expect(put.status).toBe(404);
    expect((await signupsOf(theirs.id))[0].status).toBe("confirmed");
  });
});

describe("the list counts persons", () => {
  it("reports sign-ups and the seats they take, without cancelled ones", async () => {
    const ev = await createEvent({ signupCapacity: 20 });
    await addSignup(ev.id, { partySize: 3 });
    await addSignup(ev.id, { partySize: 1, status: "pending" });
    await addSignup(ev.id, { partySize: 5, status: "cancelled" });
    const res = await request("/api/admin/events", { jar: owner });
    expect(res.status, res.body).toBe(200);
    const row = res.json<EventBody[]>().find((e) => e.id === ev.id)!;
    expect(row.signupCount).toBe(2);
    expect(row.signupPersons).toBe(4);
  });
});

describe("changing a sign-up", () => {
  it("answers 400 for a status that does not exist and changes nothing", async () => {
    const ev = await createEvent();
    const signup = await addSignup(ev.id);
    const res = await request(`/api/admin/events/${ev.id}/signups/${signup.id}`, {
      method: "PUT",
      jar: owner,
      json: { status: "banana" },
    });
    expect(res.status, res.body).toBe(400);
    const body = res.json<Refusal>();
    expect(body.code).toBe("VALIDATION_FAILED");
    expect(Object.keys(body.errors ?? {})).toEqual(["status"]);
    expect((await signupsOf(ev.id))[0].status).toBe("confirmed");
  });

  it("tells the guest when staff cancel a sign-up, with the restaurant's phone number", async () => {
    const ev = await createEvent({ title: "Austern & Riesling" });
    const signup = await addSignup(ev.id, { firstName: "Karla", lastName: "Kolumna" });
    const res = await request(`/api/admin/events/${ev.id}/signups/${signup.id}`, {
      method: "PUT",
      jar: owner,
      json: { status: "cancelled" },
    });
    expect(res.status, res.body).toBe(200);
    expect(res.json<SignupBody>().guestNotified).toBe(true);
    const mail = await waitForMail({ to: signup.email, subject: "Ihre Anmeldung wurde storniert" });
    expect(mail.subject).toBe("Ihre Anmeldung wurde storniert – Austern & Riesling");
    expect(mail.html).toContain("Guten Tag Karla Kolumna,");
    expect(mail.html).toContain("Austern &amp; Riesling");
    expect(mail.html).toContain("+49 40 123456");
    // The whole time of the event under the same label as in the
    // confirmation, not only its start (S2CB-02).
    expect(mail.html).toMatch(/\d{1,2}\. [^\s,]+ \d{4}, \d{2}:\d{2}–\d{2}:\d{2} Uhr/);
    expect(mail.html).toContain("Datum &amp; Uhrzeit");
  });

  it("confirms by mail when a sign-up becomes confirmed, and stays quiet for a note or the same status", async () => {
    const ev = await createEvent();
    const signup = await addSignup(ev.id, { status: "pending" });
    const url = `/api/admin/events/${ev.id}/signups/${signup.id}`;

    // A note, and the same status again: no mail.
    const note = await request(url, { method: "PUT", jar: owner, json: { notes: "kommt später" } });
    expect(note.json<SignupBody>().guestNotified).toBe(false);
    const same = await request(url, { method: "PUT", jar: owner, json: { status: "pending" } });
    expect(same.json<SignupBody>().guestNotified).toBe(false);
    await expectNoMail(signup.email, 1500);

    const confirmed = await request(url, { method: "PUT", jar: owner, json: { status: "confirmed" } });
    expect(confirmed.status, confirmed.body).toBe(200);
    expect(confirmed.json<SignupBody>().guestNotified).toBe(true);
    const mail = await waitForMail({ to: signup.email, subject: "Anmeldung bestätigt" });
    expect(mail.subject).toContain(ev.title);

    // Back to "Offen": the guest holds a confirmation that no longer holds,
    // so a "noch nicht bestätigt" mail follows (S2CE-1).
    const open = await request(url, { method: "PUT", jar: owner, json: { status: "pending" } });
    expect(open.status, open.body).toBe(200);
    expect(open.json<SignupBody>().guestNotified).toBe(true);
    await waitForMail({ to: signup.email, subject: "Ihre Anmeldung ist noch nicht bestätigt" });

    // "Offen" again, and a note: still nothing more.
    const again = await request(url, { method: "PUT", jar: owner, json: { status: "pending", notes: "ruft an" } });
    expect(again.json<SignupBody>().guestNotified).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await guestMailSettled();
    expect((await mailsTo(signup.email)).length).toBe(2);
  });

  it("leaves the mail out with notifyGuest: false and for a sign-up without an address", async () => {
    const ev = await createEvent();
    const quiet = await addSignup(ev.id);
    const res = await request(`/api/admin/events/${ev.id}/signups/${quiet.id}`, {
      method: "PUT",
      jar: owner,
      json: { status: "cancelled", notifyGuest: false },
    });
    expect(res.status, res.body).toBe(200);
    expect(res.json<SignupBody>().guestNotified).toBe(false);
    await expectNoMail(quiet.email, 1500);

    const byPhone = await addSignup(ev.id, { email: "", phone: "0171 5550000" });
    const noAddress = await request(`/api/admin/events/${ev.id}/signups/${byPhone.id}`, {
      method: "PUT",
      jar: owner,
      json: { status: "cancelled" },
    });
    expect(noAddress.status, noAddress.body).toBe(200);
    expect(noAddress.json<SignupBody>().guestNotified).toBe(false);
  });

  it("writes to the guests of an English restaurant in English", async () => {
    const ev = await createEvent({ title: "Oyster Night" }, englishOwner);
    const signup = await addSignup(ev.id);
    const res = await request(`/api/admin/events/${ev.id}/signups/${signup.id}`, {
      method: "PUT",
      jar: englishOwner,
      json: { status: "cancelled" },
    });
    expect(res.status, res.body).toBe(200);
    const mail = await waitForMail({ to: signup.email, subject: "Your sign-up was cancelled" });
    expect(mail.html).toContain("has cancelled your sign-up");
  });

  it("asks before a cancelled sign-up comes back beyond the capacity", async () => {
    const ev = await createEvent({ signupCapacity: 4 });
    const cancelled = await addSignup(ev.id, { partySize: 1, status: "cancelled" });
    await addSignup(ev.id, { partySize: 4 });
    const url = `/api/admin/events/${ev.id}/signups/${cancelled.id}`;

    const refused = await request(url, { method: "PUT", jar: owner, json: { status: "confirmed" } });
    expect(refused.status, refused.body).toBe(409);
    const body = refused.json<Refusal>();
    expect(body.code).toBe("EVENT_FULL");
    expect(body.error).toBe("Mit dieser Anmeldung sind es 5 von 4 Plätzen.");
    expect(body).toMatchObject({ persons: 4, capacity: 4, partySize: 1, seats: 0 });
    expect((await signupsOf(ev.id)).find((s) => s.id === cancelled.id)!.status).toBe("cancelled");

    const forced = await request(url, { method: "PUT", jar: owner, json: { status: "confirmed", force: true } });
    expect(forced.status, forced.body).toBe(200);
    expect(forced.json<SignupBody>().status).toBe("confirmed");
  });

  it("changes the number of persons: fewer always, more only while seats are left, unless forced (V2A-505)", async () => {
    const ev = await createEvent({ signupCapacity: 6 });
    const signup = await addSignup(ev.id, { partySize: 2 });
    await addSignup(ev.id, { partySize: 3 });
    const url = `/api/admin/events/${ev.id}/signups/${signup.id}`;
    const sizeOf = async () => (await signupsOf(ev.id)).find((s) => s.id === signup.id)!.partySize;

    // 2 → 3 fits (3 + 3 of 6).
    const more = await request(url, { method: "PUT", jar: owner, json: { partySize: 3 } });
    expect(more.status, more.body).toBe(200);
    expect(more.json<SignupBody>()).toMatchObject({ partySize: 3, guestNotified: false });

    // 3 → 5 does not (3 + 5 of 6): refused with the numbers, nothing stored.
    const refused = await request(url, { method: "PUT", jar: owner, json: { partySize: 5 } });
    expect(refused.status, refused.body).toBe(409);
    const body = refused.json<Refusal>();
    expect(body.code).toBe("EVENT_FULL");
    expect(body.error).toBe("Mit dieser Anmeldung sind es 8 von 6 Plätzen.");
    expect(body).toMatchObject({ persons: 3, capacity: 6, partySize: 5, seats: 3 });
    expect(await sizeOf()).toBe(3);

    const forced = await request(url, { method: "PUT", jar: owner, json: { partySize: 5, force: true } });
    expect(forced.status, forced.body).toBe(200);
    expect(await sizeOf()).toBe(5);

    // Fewer persons need no question, even on an overbooked event.
    const fewer = await request(url, { method: "PUT", jar: owner, json: { partySize: 4 } });
    expect(fewer.status, fewer.body).toBe(200);
    expect(await sizeOf()).toBe(4);

    // A cancelled sign-up takes no seats, whatever its number says.
    await request(url, { method: "PUT", jar: owner, json: { status: "cancelled", notifyGuest: false } });
    const whileCancelled = await request(url, { method: "PUT", jar: owner, json: { partySize: 40 } });
    expect(whileCancelled.status, whileCancelled.body).toBe(200);

    for (const bad of [0, 1.5, 501, "3"]) {
      const res = await request(url, { method: "PUT", jar: owner, json: { partySize: bad } });
      expect(res.status, `${bad}: ${res.body}`).toBe(400);
      expect(res.json<Refusal>().errors?.partySize, String(bad)).toBeTruthy();
    }

    // The activity log says from how many to how many.
    const entries = await db
      .select({ changes: schema.auditLog.changes })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "event.signup.updated"), eq(schema.auditLog.entityId, signup.id)));
    const sizes = entries.flatMap((e) => (e.changes ?? []).filter((c) => c.field === "partySize").map((c) => `${c.from}>${c.to}`));
    expect(sizes.sort()).toEqual(["2>3", "3>5", "4>40", "5>4"]);
  });
});

describe("staff enter a sign-up", () => {
  it("needs a name and a number of persons, nothing else", async () => {
    const ev = await createEvent({ signupCapacity: 10 });
    const bad = await request(`/api/admin/events/${ev.id}/signups`, {
      method: "POST",
      jar: owner,
      json: { firstName: " ", partySize: 0, email: "not-an-address" },
    });
    expect(bad.status, bad.body).toBe(400);
    expect(Object.keys(bad.json<Refusal>().errors ?? {}).sort()).toEqual(["email", "firstName", "lastName", "partySize"]);

    const res = await request(`/api/admin/events/${ev.id}/signups`, {
      method: "POST",
      jar: owner,
      json: { firstName: "Paul", lastName: "Panther", partySize: 3, phone: "040 555 01", notes: "am Telefon" },
    });
    expect(res.status, res.body).toBe(201);
    const created = res.json<SignupBody>();
    expect(created).toMatchObject({
      firstName: "Paul",
      lastName: "Panther",
      partySize: 3,
      email: "",
      phone: "040 555 01",
      notes: "am Telefon",
      status: "confirmed",
      guestNotified: false,
    });
    // Like a sign-up from the booking page: no guest record is made.
    expect(created.guestAccountId).toBeNull();

    const list = await request("/api/admin/events", { jar: owner });
    expect(list.json<EventBody[]>().find((e) => e.id === ev.id)!.signupPersons).toBe(3);
  });

  it("sends the usual confirmation to an address, unless told not to", async () => {
    const ev = await createEvent({ signupCapacity: 10 });
    const email = uniqueEmail("phone-guest");
    const res = await request(`/api/admin/events/${ev.id}/signups`, {
      method: "POST",
      jar: owner,
      json: { firstName: "Mia", lastName: "Meer", partySize: 2, email: email.toUpperCase() },
    });
    expect(res.status, res.body).toBe(201);
    expect(res.json<SignupBody>()).toMatchObject({ email, guestNotified: true });
    const mail = await waitForMail({ to: email, subject: "Anmeldung bestätigt" });
    expect(mail.subject).toContain(ev.title);

    const silent = uniqueEmail("silent-guest");
    const quiet = await request(`/api/admin/events/${ev.id}/signups`, {
      method: "POST",
      jar: owner,
      json: { firstName: "Otto", lastName: "Ohne", partySize: 1, email: silent, notifyGuest: false },
    });
    expect(quiet.status, quiet.body).toBe(201);
    expect(quiet.json<SignupBody>().guestNotified).toBe(false);
    await expectNoMail(silent, 1500);
  });

  it("counts against the capacity: 409 EVENT_FULL with the free seats, unless forced", async () => {
    const ev = await createEvent({ signupCapacity: 4 });
    await addSignup(ev.id, { partySize: 2 });
    const entry = { firstName: "Vera", lastName: "Voll", partySize: 3 };

    const refused = await request(`/api/admin/events/${ev.id}/signups`, { method: "POST", jar: owner, json: entry });
    expect(refused.status, refused.body).toBe(409);
    const body = refused.json<Refusal>();
    expect(body.code).toBe("EVENT_FULL");
    expect(body.error).toBe("Es sind nur noch 2 Plätze frei.");
    expect(body).toMatchObject({ seats: 2, persons: 2, capacity: 4 });
    expect((await signupsOf(ev.id)).length).toBe(1);

    const fits = await request(`/api/admin/events/${ev.id}/signups`, {
      method: "POST",
      jar: owner,
      json: { ...entry, partySize: 2 },
    });
    expect(fits.status, fits.body).toBe(201);

    const forced = await request(`/api/admin/events/${ev.id}/signups`, {
      method: "POST",
      jar: owner,
      json: { ...entry, force: true },
    });
    expect(forced.status, forced.body).toBe(201);
    expect((await signupsOf(ev.id)).reduce((sum, s) => sum + s.partySize, 0)).toBe(7);
  });

  it("is recorded in the audit log as an entry by staff", async () => {
    const ev = await createEvent({ signupCapacity: null });
    const res = await request(`/api/admin/events/${ev.id}/signups`, {
      method: "POST",
      jar: owner,
      json: { firstName: "Anna", lastName: "Audit", partySize: 2 },
    });
    expect(res.status, res.body).toBe(201);
    const [entry] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "event.signup.created"), eq(schema.auditLog.entityId, res.json<SignupBody>().id)));
    expect(entry).toBeDefined();
    expect(entry.actorKind).toBe("user");
    expect(entry.summary).toContain("A. Audit");
    expect(entry.restaurantId).toBe(home.restaurant.id);
  });
});

describe("deleting an event", () => {
  it("is refused with the numbers while guests are signed up, and tells them when forced", async () => {
    const ev = await createEvent({ title: "Hafengeburtstag", signupCapacity: 20 });
    const a = await addSignup(ev.id, { firstName: "Ada", lastName: "Anker", partySize: 2 });
    const b = await addSignup(ev.id, { firstName: "Bo", lastName: "Boje", partySize: 4, status: "pending" });
    const gone = await addSignup(ev.id, { partySize: 3, status: "cancelled" });
    await addSignup(ev.id, { email: "", phone: "0171 5550001", partySize: 1 });

    const refused = await request(`/api/admin/events/${ev.id}`, { method: "DELETE", jar: owner });
    expect(refused.status, refused.body).toBe(409);
    expect(refused.json<Refusal>()).toMatchObject({ code: "EVENT_HAS_SIGNUPS", signups: 3, persons: 7 });
    expect((await signupsOf(ev.id)).length).toBe(4);

    const forced = await request(`/api/admin/events/${ev.id}?force=1`, { method: "DELETE", jar: owner });
    expect(forced.status, forced.body).toBe(200);
    expect(forced.json()).toMatchObject({ success: true, signupsCancelled: 3, personsCancelled: 7, guestsNotified: 2 });
    expect((await signupsOf(ev.id)).length).toBe(0);

    for (const guest of [a, b]) {
      const mail = await waitForMail({ to: guest.email, subject: "Veranstaltung abgesagt" });
      expect(mail.subject).toBe("Veranstaltung abgesagt – Hafengeburtstag");
      expect(mail.html).toContain(`Guten Tag ${guest.firstName} ${guest.lastName},`);
      expect(mail.html).toContain("Ihre Anmeldung ist damit hinfällig");
      expect(mail.html).toMatch(/, \d{2}:\d{2}–\d{2}:\d{2} Uhr/);
    }
    // Who had cancelled already hears nothing.
    await expectNoMail(gone.email, 1000);

    const [entry] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "event.deleted"), eq(schema.auditLog.entityId, ev.id)));
    expect(entry.summary).toContain("3 Anmeldungen mit 7 Personen storniert");
    expect(entry.meta).toMatchObject({ signupsCancelled: 3, personsCancelled: 7, guestsNotified: 2 });
  });

  it("deletes at once when nobody is signed up or the event is over", async () => {
    const empty = await createEvent();
    await addSignup(empty.id, { status: "cancelled" });
    const res = await request(`/api/admin/events/${empty.id}`, { method: "DELETE", jar: owner });
    expect(res.status, res.body).toBe(200);
    expect(res.json()).toMatchObject({ success: true, signupsCancelled: 0, guestsNotified: 0 });

    const over = await createEvent({ startsAt: inDays(-3, 17), endsAt: inDays(-3, 21) });
    const guest = await addSignup(over.id);
    const past = await request(`/api/admin/events/${over.id}`, { method: "DELETE", jar: owner });
    expect(past.status, past.body).toBe(200);
    await expectNoMail(guest.email, 1000);
  });
});

describe("a table block does not need the event to be published", () => {
  it("takes the slots of the evening away for a private party", async () => {
    const date = addDaysStr(todayStr(), 20);
    const slots = async () => {
      const res = await tenantRequest(home.restaurant.slug, `/api/booking/${home.restaurant.slug}/slots?date=${date}&partySize=2`);
      expect(res.status, res.body).toBe(200);
      return res.json<{ slots: { time: string; available: boolean }[] }>().slots.filter((s) => s.available).length;
    };
    const before = await slots();
    expect(before).toBeGreaterThan(0);
    const party = await createEvent({
      published: false,
      signupEnabled: false,
      signupCapacity: null,
      startsAt: `${date}T00:00`,
      endsAt: `${date}T23:59`,
      blockEnabled: true,
      blockWholeHouse: true,
    });
    expect(await slots()).toBe(0);
    await request(`/api/admin/events/${party.id}`, { method: "DELETE", jar: owner });
    expect(await slots()).toBe(before);
  });
});
