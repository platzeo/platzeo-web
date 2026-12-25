/**
 * The nightly job that anonymises guests 36 months after their last visit or
 * booking (decision B20, lib/guests/retention.ts): who goes, who is kept,
 * what the reservations look like afterwards, the audit entry, running it
 * twice, running it in pieces, and the cron route it is wired into.
 *
 * The job reads the clock, so most tests call it in the test process with a
 * fixed "now"; the route is called over HTTP once.
 */
import { randomBytes } from "node:crypto";
import { and, eq, sql as dsql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, resetDb, schema } from "../helpers/db";
import { TEST_DATABASE_URL, TEST_DB_NAME, uniqueEmail, uniqueSlug } from "../helpers/env";
import { CRON_SECRET, auditMark, auditSince } from "../helpers/events";
import { createBookableRestaurant, type BookableRestaurant } from "../helpers/fixtures";
import { request } from "../helpers/http";
import { addDaysStr, dateStrInTz, todayStr } from "@/lib/dates";
import { DELETED_GUEST_EMAIL, WALKIN_GUEST_EMAIL } from "@/lib/guest-placeholder";

if (new URL(TEST_DATABASE_URL).pathname !== `/${TEST_DB_NAME}`) {
  throw new Error("These tests may only run against the platzeo_test database.");
}

// The app code that runs inside this process talks to the test database. A
// pool another test file left on globalThis may point elsewhere: drop it.
process.env.DATABASE_URL = TEST_DATABASE_URL;
delete (globalThis as { dbClient?: unknown }).dbClient;
const appDb = await import("@/lib/db");
const retention = await import("@/lib/guests/retention");

afterAll(async () => {
  const pool = (appDb.db as unknown as { $client: { end(o?: { timeout: number }): Promise<void> } }).$client;
  delete (globalThis as { dbClient?: unknown }).dbClient;
  await pool.end({ timeout: 5 }).catch(() => undefined);
});

const NOW = new Date("2026-10-08T02:30:00.000Z");
const token = () => randomBytes(18).toString("base64url");

/** `n` months before NOW. */
function monthsAgo(n: number): Date {
  const d = new Date(NOW.getTime());
  d.setUTCMonth(d.getUTCMonth() - n);
  return d;
}
const dayMonthsAgo = (n: number) => dateStrInTz(monthsAgo(n));

type Guest = typeof schema.guests.$inferSelect;

let home: BookableRestaurant;
let other: BookableRestaurant;
let counter = 0;

async function guest(
  restaurantId: string,
  createdMonthsAgo: number,
  overrides: Partial<typeof schema.guests.$inferInsert> = {},
): Promise<Guest> {
  counter += 1;
  const [row] = await db
    .insert(schema.guests)
    .values({
      restaurantId,
      firstName: "Ottilie",
      lastName: `Unvergessen${counter}`,
      email: uniqueEmail("ottilie"),
      phone: `+49 151 55501${String(counter).padStart(2, "0")}`,
      notes: "Allergie: Sellerie",
      createdAt: monthsAgo(createdMonthsAgo),
      updatedAt: monthsAgo(createdMonthsAgo),
      ...overrides,
    })
    .returning();
  return row;
}

async function reservation(g: Guest, monthsBack: number, overrides: Partial<typeof schema.reservations.$inferInsert> = {}) {
  const [row] = await db
    .insert(schema.reservations)
    .values({
      restaurantId: g.restaurantId,
      guestId: g.id,
      date: dayMonthsAgo(monthsBack),
      time: "19:00",
      partySize: 4,
      status: "completed",
      occasion: "Geburtstag",
      notes: `Tisch am Fenster für ${g.lastName}`,
      customFields: [{ label: "Anlass", value: `Feier von ${g.firstName}` }],
      createdAt: monthsAgo(monthsBack),
      updatedAt: monthsAgo(monthsBack),
      ...overrides,
    })
    .returning();
  return row;
}

async function card(g: Guest, status: "active" | "blocked" | "expired", lastUsedMonthsAgo: number) {
  let [program] = await db.select().from(schema.loyaltyPrograms).where(eq(schema.loyaltyPrograms.restaurantId, g.restaurantId));
  if (!program) {
    [program] = await db
      .insert(schema.loyaltyPrograms)
      .values({ restaurantId: g.restaurantId, slug: token().replace(/[^a-z0-9]/gi, "x").toLowerCase().slice(0, 8), active: true })
      .returning();
  }
  const [row] = await db
    .insert(schema.loyaltyCards)
    .values({
      programId: program.id,
      guestId: g.id,
      cardNumber: `C-${token().slice(0, 10)}`,
      qrToken: token(),
      status,
      issuedAt: monthsAgo(48),
      lastUsedAt: monthsAgo(lastUsedMonthsAgo),
    })
    .returning();
  return row;
}

/** A transaction on a card, `monthsBack` months before NOW. */
async function use(
  cardId: string,
  type: "earn" | "redeem" | "adjust" | "expire",
  delta: number,
  monthsBack: number,
) {
  await db.insert(schema.loyaltyTransactions).values({ cardId, type, delta, createdAt: monthsAgo(monthsBack) });
}

async function countReservations(): Promise<number> {
  const [{ n }] = await db.select({ n: dsql<number>`count(*)::int` }).from(schema.reservations);
  return n;
}

const guestRow = async (id: string) => (await db.select().from(schema.guests).where(eq(schema.guests.id, id)))[0];
const reservationRow = async (id: string) =>
  (await db.select().from(schema.reservations).where(eq(schema.reservations.id, id)))[0];
const standIn = async (restaurantId: string) =>
  db
    .select()
    .from(schema.guests)
    .where(and(eq(schema.guests.restaurantId, restaurantId), eq(schema.guests.email, DELETED_GUEST_EMAIL)));

describe("the retention period", () => {
  it("is 36 months, in one place", () => {
    expect(retention.GUEST_RETENTION_MONTHS).toBe(36);
    expect(retention.retentionCutoff(NOW).at.toISOString()).toBe("2023-10-08T02:30:00.000Z");
    expect(retention.retentionCutoff(NOW).day).toBe("2023-10-08");
  });

  it("words the audit entry without a name", () => {
    expect(retention.retentionSummary(0)).toBe("Aufbewahrungsfrist geprüft: keine Gästedaten älter als 36 Monate");
    expect(retention.retentionSummary(1)).toBe("1 Gast nach 36 Monaten ohne Besuch anonymisiert");
    expect(retention.retentionSummary(1234)).toBe("1.234 Gäste nach 36 Monaten ohne Besuch anonymisiert");
    expect(retention.retentionSummary(0, 1)).toBe("1 Anmeldung zu einer Veranstaltung nach 36 Monaten ohne Besuch anonymisiert");
    expect(retention.retentionSummary(2, 3)).toBe(
      "2 Gäste und 3 Anmeldungen zu Veranstaltungen nach 36 Monaten ohne Besuch anonymisiert",
    );
  });
});

describe("one run", () => {
  // Guests that have to go.
  let forgotten: Guest;
  let neverCame: Guest;
  let blockedCard: Guest;
  let elsewhere: Guest;
  let dayBefore: Guest;
  // Guests that have to stay.
  let regular: Guest;
  let cardHolder: Guest;
  let withAccount: Guest;
  let bowler: Guest;
  let eventGoer: Guest;
  let fresh: Guest;
  let walkIn: Guest;
  let stamped: Guest;
  let onTheDay: Guest;
  let bookedAhead: Guest;
  let waiting: Guest;
  let giver: Guest;

  let oldVisit: typeof schema.reservations.$inferSelect;
  let report: Awaited<ReturnType<typeof retention.runGuestRetention>>;
  let mark: number;
  let reservationsBefore: number;

  beforeAll(async () => {
    await resetDb();
    home = await createBookableRestaurant({ waitlistEnabled: true });
    other = await createBookableRestaurant();
    const r = home.restaurant.id;

    forgotten = await guest(r, 40);
    oldVisit = await reservation(forgotten, 39);
    await reservation(forgotten, 38, { status: "no_show" });
    await db.insert(schema.reservationManageTokens).values({ reservationId: oldVisit.id, token: token() });

    neverCame = await guest(r, 37);

    blockedCard = await guest(r, 48);
    await reservation(blockedCard, 40);
    await card(blockedCard, "blocked", 40);

    elsewhere = await guest(other.restaurant.id, 50);
    await reservation(elsewhere, 49);

    // The cutoff is a calendar day: 2023-10-08 is still inside, the 7th is out.
    dayBefore = await guest(r, 48);
    await reservation(dayBefore, 0, { date: "2023-10-07", createdAt: monthsAgo(40) });
    onTheDay = await guest(r, 48);
    await reservation(onTheDay, 0, { date: "2023-10-08", createdAt: monthsAgo(40) });

    regular = await guest(r, 48);
    await reservation(regular, 47);
    await reservation(regular, 2);

    // Booked long ago for a day that is not long ago.
    bookedAhead = await guest(r, 48);
    await reservation(bookedAhead, 0, { date: dayMonthsAgo(35), createdAt: monthsAgo(40) });

    // Last stamp 35 months ago: the card's use keeps the guest (ORG-011).
    cardHolder = await guest(r, 48);
    await reservation(cardHolder, 47);
    const holderCard = await card(cardHolder, "active", 35);
    await use(holderCard.id, "earn", 1, 35);

    stamped = await guest(r, 48);
    const stampedCard = await card(stamped, "expired", 46);
    await db.insert(schema.loyaltyTransactions).values({ cardId: stampedCard.id, type: "earn", delta: 1, createdAt: monthsAgo(3) });

    const [account] = await db
      .insert(schema.guestAccounts)
      .values({ email: uniqueEmail("konto"), firstName: "Karl", lastName: "Konto" })
      .returning();
    withAccount = await guest(r, 48, { accountId: account.id });
    await reservation(withAccount, 47);

    bowler = await guest(r, 48);
    const [category] = await db.insert(schema.resourceCategories).values({ restaurantId: r, name: "Kegelbahn", slug: uniqueSlug("cat") }).returning();
    const [resource] = await db.insert(schema.resources).values({ restaurantId: r, name: "Bahn 1", categoryId: category.id }).returning();
    await db.insert(schema.resourceBookings).values({
      restaurantId: r,
      resourceId: resource.id,
      guestId: bowler.id,
      startsAt: new Date(monthsAgo(1).getTime() - 3600_000),
      endsAt: monthsAgo(1),
      createdAt: monthsAgo(40),
    });

    eventGoer = await guest(r, 48);
    const [event] = await db
      .insert(schema.events)
      .values({ restaurantId: r, title: "Weinabend", slug: uniqueSlug("event"), startsAt: monthsAgo(2), endsAt: new Date(monthsAgo(2).getTime() + 3 * 3600_000) })
      .returning();
    await db.insert(schema.eventSignups).values({
      eventId: event.id,
      firstName: eventGoer.firstName,
      lastName: eventGoer.lastName,
      email: eventGoer.email.toUpperCase(),
      createdAt: monthsAgo(40),
    });

    fresh = await guest(r, 1);

    // Not here for years, and waits for a table next week.
    waiting = await guest(r, 48);
    await reservation(waiting, 47);
    await db.insert(schema.waitlistEntries).values({
      restaurantId: r,
      date: addDaysStr(todayStr(), 7),
      timeFrom: "19:00",
      timeTo: "19:00",
      partySize: 2,
      firstName: waiting.firstName,
      lastName: waiting.lastName,
      email: waiting.email,
    });

    // And one who bought a voucher the other day.
    giver = await guest(r, 48);
    await db.insert(schema.vouchers).values({ restaurantId: r, code: "RETAINTEST23", value: 5000, soldBy: "online", buyerEmail: giver.email });

    walkIn = await guest(r, 60, { firstName: "Walk-in", lastName: "", email: WALKIN_GUEST_EMAIL, phone: "", notes: null });
    await reservation(walkIn, 59);

    reservationsBefore = await countReservations();
    mark = await auditMark();
    report = await retention.runGuestRetention(NOW);
  });

  it("anonymises exactly the guests past the period", async () => {
    for (const g of [forgotten, neverCame, blockedCard, elsewhere, dayBefore]) {
      expect(await guestRow(g.id), g.lastName).toBeUndefined();
    }
    for (const g of [regular, cardHolder, withAccount, bowler, eventGoer, fresh, walkIn, stamped, onTheDay, bookedAhead, waiting, giver]) {
      expect(await guestRow(g.id), g.lastName).toMatchObject({
        firstName: g.firstName,
        lastName: g.lastName,
        email: g.email,
        phone: g.phone,
        notes: g.notes,
      });
    }
    expect(report).toMatchObject({
      guests: 5,
      restaurants: 2,
      reservations: 5,
      loyaltyCards: 1,
      failed: 0,
      more: false,
      cutoff: "2023-10-08",
    });
  });

  it("keeps the reservations for the statistics, without the person", async () => {
    expect(await countReservations()).toBe(reservationsBefore);

    const [nobody] = await standIn(home.restaurant.id);
    expect(nobody).toMatchObject({ firstName: "Gelöschter Gast", lastName: "", phone: "", notes: null });
    expect(await standIn(home.restaurant.id)).toHaveLength(1);
    expect(await standIn(other.restaurant.id)).toHaveLength(1);

    const after = await reservationRow(oldVisit.id);
    expect(after).toMatchObject({
      guestId: nobody.id,
      date: oldVisit.date,
      time: oldVisit.time,
      partySize: 4,
      status: "completed",
      notes: null,
      occasion: null,
      customFields: null,
    });
    // The link the guest could manage it with is gone.
    expect(
      await db.select().from(schema.reservationManageTokens).where(eq(schema.reservationManageTokens.reservationId, oldVisit.id)),
    ).toEqual([]);
    expect(await db.$count(schema.waitlistEntries, eq(schema.waitlistEntries.email, waiting.email))).toBe(1);
    // The blocked card went with its guest, the active and the stamped one stayed.
    expect(await db.select().from(schema.loyaltyCards).where(eq(schema.loyaltyCards.guestId, blockedCard.id))).toEqual([]);
    expect(await db.select().from(schema.loyaltyCards).where(eq(schema.loyaltyCards.guestId, cardHolder.id))).toHaveLength(1);
    expect(await db.select().from(schema.loyaltyCards).where(eq(schema.loyaltyCards.guestId, stamped.id))).toHaveLength(1);
  });

  it("writes one audit entry by the system, with counts and no names", async () => {
    const entries = (await auditSince(mark)).filter((e) => e.action === "guest.retention" && e.restaurantId === null);
    expect(entries).toHaveLength(1);
    const [entry] = entries;
    expect(entry).toMatchObject({
      actorKind: "system",
      actorId: "cron",
      actorUserId: null,
      restaurantId: null,
      area: "guests",
      summary: "5 Gäste nach 36 Monaten ohne Besuch anonymisiert",
      entityId: null,
      entityLabel: null,
    });
    expect(entry.meta).toMatchObject({ guests: 5, restaurants: 2, reservations: 5, loyaltyCards: 1, retentionMonths: 36 });

    // Nothing else was written about the guests, and no entry names one.
    const all = await auditSince(mark);
    expect(all).toHaveLength(3);
    const text = JSON.stringify(all);
    for (const g of [forgotten, neverCame, blockedCard, elsewhere, dayBefore]) {
      expect(text).not.toContain(g.lastName);
      expect(text).not.toContain(g.email);
      expect(text).not.toContain(g.id);
    }
  });

  it("tells each restaurant in its own activity log how many of its guests went (ORG-012)", async () => {
    const entries = (await auditSince(mark)).filter((e) => e.action === "guest.retention" && e.restaurantId !== null);
    expect(entries.map((e) => e.restaurantId).sort()).toEqual([home.restaurant.id, other.restaurant.id].sort());
    const ofHome = entries.find((e) => e.restaurantId === home.restaurant.id)!;
    const ofOther = entries.find((e) => e.restaurantId === other.restaurant.id)!;
    expect(ofHome).toMatchObject({
      actorKind: "system",
      actorId: "cron",
      area: "guests",
      organisationId: home.restaurant.orgId,
      summary: "4 Gäste nach 36 Monaten ohne Besuch anonymisiert",
      entityId: null,
      entityLabel: null,
    });
    expect(ofHome.meta).toMatchObject({ guests: 4, signupsWithoutGuest: 0, retentionMonths: 36 });
    expect(ofOther).toMatchObject({ summary: "1 Gast nach 36 Monaten ohne Besuch anonymisiert" });
    expect(ofOther.meta).toMatchObject({ guests: 1 });
  });

  it("changes nothing when it runs again", async () => {
    const guestsBefore = await db.select().from(schema.guests).orderBy(schema.guests.id);
    const reservations = await db.select().from(schema.reservations).orderBy(schema.reservations.id);

    const again = await retention.runGuestRetention(NOW);
    expect(again).toMatchObject({ guests: 0, restaurants: 0, reservations: 0, failed: 0, more: false });

    expect(await db.select().from(schema.guests).orderBy(schema.guests.id)).toEqual(guestsBefore);
    expect(await db.select().from(schema.reservations).orderBy(schema.reservations.id)).toEqual(reservations);
  });

  it("keeps a guest whose card was used inside the period, whatever its status", async () => {
    await db.update(schema.loyaltyCards).set({ status: "blocked" }).where(eq(schema.loyaltyCards.guestId, cardHolder.id));
    const run = await retention.runGuestRetention(NOW);
    expect(run).toMatchObject({ guests: 0 });
    expect(await guestRow(cardHolder.id)).toBeDefined();
  });
});

// ORG-011 (owner's decision 2026-10-12): a loyalty card that has had no
// stamp, no points and no redemption for 36 months no longer keeps its
// guest, whatever its status or expiry date. "Used" is read from the card's
// own transactions.
describe("a loyalty card unused for 36 months (ORG-011)", () => {
  type Case = { g: Guest; goes: boolean };
  const cases: Record<string, Case> = {};
  let run: Awaited<ReturnType<typeof retention.runGuestRetention>>;

  /** A guest whose own last visit is 47 months ago, with one card issued 48 months ago. */
  async function holder(label: string, goes: boolean, opts: { status?: "active" | "blocked" | "expired"; expiresInDays?: number } = {}) {
    const g = await guest(home.restaurant.id, 48, { lastName: `Karte ${label}` });
    await reservation(g, 47);
    const c = await card(g, opts.status ?? "active", 46);
    if (opts.expiresInDays !== undefined) {
      await db
        .update(schema.loyaltyCards)
        .set({ expiresAt: new Date(NOW.getTime() + opts.expiresInDays * 24 * 3600 * 1000) })
        .where(eq(schema.loyaltyCards.id, c.id));
    }
    cases[label] = { g, goes };
    return c;
  }

  beforeAll(async () => {
    await resetDb();
    home = await createBookableRestaurant();

    // An active card without an expiry date, last stamp 37 months ago.
    await use((await holder("stamp 37", true)).id, "earn", 1, 37);
    // The same with the last stamp 35 months ago.
    await use((await holder("stamp 35", false)).id, "earn", 1, 35);
    // Only a redemption, 35 months ago: a redemption is a use.
    await use((await holder("redemption 35", false)).id, "redeem", -10, 35);
    // Only a redemption, 37 months ago.
    await use((await holder("redemption 37", true)).id, "redeem", -10, 37);
    // A date a year ahead does not keep a card that nobody uses.
    await use((await holder("future expiry, stamp 37", true, { expiresInDays: 365 })).id, "earn", 1, 37);
    await use((await holder("future expiry, stamp 35", false, { expiresInDays: 365 })).id, "earn", 1, 35);
    // Points added by hand count as a use; taking some away and the expiry of the balance do not.
    await use((await holder("added by hand 35", false)).id, "adjust", 5, 35);
    const takenAway = await holder("taken away 2, stamp 40", true);
    await use(takenAway.id, "earn", 1, 40);
    await use(takenAway.id, "adjust", -1, 2);
    await use(takenAway.id, "expire", -3, 1);
    // Never used at all, issued 48 months ago.
    await holder("never used", true);
    // A stamp 35 months ago keeps a blocked card's guest too: the use is a sign of life.
    await use((await holder("blocked, stamp 35", false, { status: "blocked" })).id, "earn", 1, 35);

    run = await retention.runGuestRetention(NOW);
  });

  it("lets go exactly the guests whose card had no stamp, points or redemption for 36 months", async () => {
    const gone: string[] = [];
    const kept: string[] = [];
    for (const [label, { g }] of Object.entries(cases)) {
      ((await guestRow(g.id)) ? kept : gone).push(label);
    }
    const expectedGone = Object.entries(cases).filter(([, c]) => c.goes).map(([label]) => label);
    const expectedKept = Object.entries(cases).filter(([, c]) => !c.goes).map(([label]) => label);
    expect({ gone: gone.sort(), kept: kept.sort() }).toEqual({ gone: expectedGone.sort(), kept: expectedKept.sort() });
    expect(run).toMatchObject({ guests: expectedGone.length, loyaltyCards: expectedGone.length, failed: 0 });
  });
});

describe("event signups of people who never booked a table", () => {
  it("are blanked 36 months after the event, and the head count stays", async () => {
    await resetDb();
    home = await createBookableRestaurant();
    const r = home.restaurant.id;
    const [old] = await db
      .insert(schema.events)
      .values({ restaurantId: r, title: "Sommerfest 2022", slug: uniqueSlug("event"), startsAt: monthsAgo(40), endsAt: new Date(monthsAgo(40).getTime() + 3 * 3600_000) })
      .returning();
    const [recent] = await db
      .insert(schema.events)
      .values({ restaurantId: r, title: "Weinabend", slug: uniqueSlug("event"), startsAt: monthsAgo(2), endsAt: new Date(monthsAgo(2).getTime() + 3 * 3600_000) })
      .returning();
    const signup = async (eventId: string, overrides: Partial<typeof schema.eventSignups.$inferInsert> = {}) =>
      (
        await db
          .insert(schema.eventSignups)
          .values({
            eventId,
            firstName: "Sieglinde",
            lastName: "Sommer",
            email: uniqueEmail("sieglinde"),
            phone: "+49 151 5550999",
            notes: "kommt mit Hund",
            partySize: 3,
            createdAt: monthsAgo(41),
            ...overrides,
          })
          .returning()
      )[0];

    const gone = await signup(old.id);
    const atRecentEvent = await signup(recent.id);
    const [account] = await db
      .insert(schema.guestAccounts)
      .values({ email: uniqueEmail("konto"), firstName: "Karl", lastName: "Konto" })
      .returning();
    const fromAccount = await signup(old.id, { guestAccountId: account.id });
    // Belongs to a guest who came back two months ago: follows the guest.
    const regular = await guest(r, 48);
    await reservation(regular, 2);
    const ofRegular = await signup(old.id, { email: regular.email });

    const mark = await auditMark();
    const run = await retention.runGuestRetention(NOW);
    expect(run).toMatchObject({ guests: 0, signupsWithoutGuest: 1, more: false });

    const row = async (id: string) => (await db.select().from(schema.eventSignups).where(eq(schema.eventSignups.id, id)))[0];
    expect(await row(gone.id)).toMatchObject({
      firstName: "Gelöschter Gast",
      lastName: "",
      email: DELETED_GUEST_EMAIL,
      phone: "",
      notes: null,
      partySize: 3,
      eventId: old.id,
    });
    for (const kept of [atRecentEvent, fromAccount, ofRegular]) {
      expect(await row(kept.id)).toMatchObject({ lastName: "Sommer", email: kept.email, notes: "kommt mit Hund" });
    }

    const entries = (await auditSince(mark)).filter((e) => e.action === "guest.retention");
    expect(entries.map((e) => e.restaurantId).sort()).toEqual([null, r].sort());
    for (const entry of entries) {
      expect(entry.summary).toBe("1 Anmeldung zu einer Veranstaltung nach 36 Monaten ohne Besuch anonymisiert");
      expect(JSON.stringify(entry)).not.toContain("Sieglinde");
    }

    expect(await retention.runGuestRetention(NOW)).toMatchObject({ guests: 0, signupsWithoutGuest: 0 });
  });
});

describe("in pieces", () => {
  beforeAll(async () => {
    await resetDb();
    home = await createBookableRestaurant();
    for (let i = 0; i < 7; i++) await reservation(await guest(home.restaurant.id, 40), 39);
  });

  it("stops at its limit, says so, and the next run takes the rest", async () => {
    const first = await retention.runGuestRetention(NOW, { batchSize: 2, maxPerRun: 3 });
    expect(first).toMatchObject({ guests: 3, reservations: 3, more: true });

    const second = await retention.runGuestRetention(NOW, { batchSize: 2, maxPerRun: 3 });
    expect(second).toMatchObject({ guests: 3, more: true });

    const third = await retention.runGuestRetention(NOW, { batchSize: 2, maxPerRun: 3 });
    expect(third).toMatchObject({ guests: 1, more: false });

    const left = await db.select().from(schema.guests).where(eq(schema.guests.restaurantId, home.restaurant.id));
    expect(left.map((g) => g.email)).toEqual([DELETED_GUEST_EMAIL]);
    const moved = await db.select().from(schema.reservations).where(eq(schema.reservations.restaurantId, home.restaurant.id));
    expect(moved).toHaveLength(7);
    expect(new Set(moved.map((r) => r.guestId))).toEqual(new Set([left[0].id]));
  });

  it("two runs at the same time anonymise every guest once", async () => {
    for (let i = 0; i < 6; i++) await reservation(await guest(home.restaurant.id, 40), 39);
    const [a, b] = await Promise.all([
      retention.runGuestRetention(NOW, { batchSize: 2 }),
      retention.runGuestRetention(NOW, { batchSize: 2 }),
    ]);
    expect(a.guests + b.guests).toBe(6);
    expect(a.failed + b.failed).toBe(0);
    expect(await standIn(home.restaurant.id)).toHaveLength(1);
  });
});

describe("GET /api/cron/events?job=prune", () => {
  it("needs the cron secret", async () => {
    expect((await request("/api/cron/events?job=prune")).status).toBe(401);
    expect((await request("/api/cron/events?job=prune", { bearer: "wrong" })).status).toBe(401);
  });

  it("runs the retention with the real clock and reports the counts", async () => {
    await resetDb();
    home = await createBookableRestaurant();
    // Counted from today: 37 months is out, 35 months is in.
    const now = new Date();
    const back = (n: number) => {
      const d = new Date(now.getTime());
      d.setUTCMonth(d.getUTCMonth() - n);
      return d;
    };
    const [gone] = await db
      .insert(schema.guests)
      .values({ restaurantId: home.restaurant.id, firstName: "Vera", lastName: "Verjährt", email: uniqueEmail("vera"), createdAt: back(40) })
      .returning();
    const [visit] = await db
      .insert(schema.reservations)
      .values({ restaurantId: home.restaurant.id, guestId: gone.id, date: dateStrInTz(back(37)), time: "18:00", partySize: 2, status: "completed", notes: "Vera mag den Ecktisch", createdAt: back(37) })
      .returning();
    const [kept] = await db
      .insert(schema.guests)
      .values({ restaurantId: home.restaurant.id, firstName: "Gerd", lastName: "Geblieben", email: uniqueEmail("gerd"), createdAt: back(40) })
      .returning();
    await db
      .insert(schema.reservations)
      .values({ restaurantId: home.restaurant.id, guestId: kept.id, date: dateStrInTz(back(35)), time: "18:00", partySize: 2, status: "completed", createdAt: back(35) });

    const mark = await auditMark();
    const res = await request("/api/cron/events?job=prune", { bearer: CRON_SECRET });
    expect(res.status).toBe(200);
    expect(res.json()).toMatchObject({ job: "prune", guestRetention: { guests: 1, reservations: 1, failed: 0, more: false } });

    expect(await guestRow(gone.id)).toBeUndefined();
    expect(await guestRow(kept.id)).toBeDefined();
    expect(await reservationRow(visit.id)).toMatchObject({ notes: null, partySize: 2 });

    // One for the platform, one in the restaurant's own log (ORG-012).
    const entries = (await auditSince(mark)).filter((e) => e.action === "guest.retention");
    expect(entries.map((e) => e.restaurantId).sort()).toEqual([null, home.restaurant.id].sort());
    expect(JSON.stringify(entries)).not.toContain("Verjährt");

    const again = await request("/api/cron/events?job=prune", { bearer: CRON_SECRET });
    expect(again.json()).toMatchObject({ guestRetention: { guests: 0 } });
  });
});

describe("a guest who gets the newsletter", () => {
  it("keeps name, address and consent, and nothing else, until they unsubscribe", async () => {
    const place = await createBookableRestaurant();
    const since = monthsAgo(48);
    const g = await guest(place.restaurant.id, 48, {
      vip: true,
      allergies: "Sellerie",
      noShowCount: 1,
      marketingConsent: true,
      marketingConsentAt: since,
      marketingConsentText: "Ja, gern den Newsletter.",
    });
    const visit = await reservation(g, 40);
    const [connection] = await db
      .insert(schema.connections)
      .values({ restaurantId: place.restaurant.id, kind: "brevo", settings: { list: "7", template: "3" } })
      .returning();
    await db.insert(schema.newsletterContacts).values({ connectionId: connection.id, guestId: g.id, email: g.email, wanted: "on", status: "done" });
    const contact = async () => (await db.select().from(schema.newsletterContacts).where(eq(schema.newsletterContacts.connectionId, connection.id)))[0];

    expect(await retention.runGuestRetention(NOW)).toMatchObject({ subscribers: 1, failed: 0 });
    expect(await guestRow(g.id)).toMatchObject({
      firstName: g.firstName,
      lastName: g.lastName,
      email: g.email,
      marketingConsent: true,
      marketingConsentAt: since,
      marketingConsentText: "Ja, gern den Newsletter.",
      phone: "",
      notes: null,
      vip: false,
      allergies: null,
      noShowCount: 0,
    });
    const after = await reservationRow(visit.id);
    expect(after).toMatchObject({ notes: null, occasion: null, customFields: null });
    expect(after.guestId).not.toBe(g.id);
    expect(await contact()).toMatchObject({ guestId: g.id, email: g.email, wanted: "on", status: "done" });

    // Nothing left to do the next night, and everything goes once they unsubscribed.
    expect(await retention.runGuestRetention(NOW)).toMatchObject({ subscribers: 0, guests: 0 });
    await db.update(schema.guests).set({ marketingConsent: false }).where(eq(schema.guests.id, g.id));
    await db.update(schema.newsletterContacts).set({ wanted: "off" }).where(eq(schema.newsletterContacts.id, (await contact()).id));
    expect(await retention.runGuestRetention(NOW)).toMatchObject({ subscribers: 0, guests: 1 });
    expect(await guestRow(g.id)).toBeUndefined();
    expect(await contact()).toMatchObject({ wanted: "erased" });
  });
});
