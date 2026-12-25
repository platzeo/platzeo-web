/**
 * Moving to platzeo and tidying up afterwards: the import of guests and
 * coming reservations (lib/import), undoing it, the export of reservations,
 * and two records of one guest that become one (lib/guests/merge.ts).
 * Who may call the routes is in the permission matrix.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { request, type CookieJar } from "../helpers/http";
import { createFullRestaurant, createOrganisation, sessionOf } from "../helpers/roles";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { bookingLock } from "@/lib/availability";
import { addDaysStr, todayStr, zonedDateTime } from "@/lib/dates";
import { phoneOnlyGuestEmail } from "@/lib/guest-placeholder";
import { runReminderJobs } from "@/lib/reminders";

const DAY = addDaysStr(todayStr(), 5);
const german = (date: string) => date.split("-").reverse().join(".");

let home: OwnedRestaurant;
let jar: CookieJar;

type Job = { id: string; status: string; done: number; total: number; result: Record<string, number>; undoUntil: string | null };
type Uploaded = Job & { kind: string; mappings: Record<string, (string | null)[]> };
type Checked = { result: Record<string, number>; past: number; problemCount: number; problems: { line: number; reason: string }[] };

async function upload(csv: string, as: CookieJar = jar): Promise<Uploaded> {
  const boundary = "----platzeo-import";
  const res = await request("/api/admin/import", {
    method: "POST",
    jar: as,
    headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
    body: `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="liste.csv"\r\nContent-Type: text/csv\r\n\r\n${csv}\r\n--${boundary}--\r\n`,
  });
  expect(res.status, res.body).toBe(201);
  return res.json<Uploaded>();
}

async function check(file: Uploaded, as: CookieJar = jar): Promise<Checked> {
  const res = await request(`/api/admin/import/${file.id}/check`, { jar: as, json: { kind: file.kind, mapping: file.mappings[file.kind] } });
  expect(res.status, res.body).toBe(200);
  return res.json<Checked>();
}

async function settled(id: string, as: CookieJar = jar): Promise<Job> {
  let job: Job | undefined;
  await expect
    .poll(async () => (job = (await request(`/api/admin/import/${id}`, { jar: as })).json<Job>()).status, { timeout: 20_000, interval: 100 })
    .not.toMatch(/running|undoing/);
  return job!;
}

async function importFile(csv: string, as: CookieJar = jar): Promise<{ job: Job; checked: Checked }> {
  const file = await upload(csv, as);
  const checked = await check(file, as);
  const started = await request(`/api/admin/import/${file.id}/start`, { method: "POST", jar: as });
  expect(started.status, started.body).toBe(202);
  const job = await settled(file.id, as);
  expect(job.status).toBe("done");
  return { job, checked };
}

const guestsOf = (restaurantId: string) =>
  db.select().from(schema.guests).where(eq(schema.guests.restaurantId, restaurantId)).orderBy(asc(schema.guests.email));
const reservationsOf = (restaurantId: string) =>
  db
    .select()
    .from(schema.reservations)
    .where(eq(schema.reservations.restaurantId, restaurantId))
    .orderBy(asc(schema.reservations.date), asc(schema.reservations.time), asc(schema.reservations.partySize));
const newGuest = async (over: Partial<typeof schema.guests.$inferInsert> = {}) =>
  (
    await db
      .insert(schema.guests)
      .values({ restaurantId: home.restaurant.id, firstName: "Anna", lastName: "Schmidt", email: uniqueEmail("anna"), phone: "", ...over })
      .returning()
  )[0];

/** A house of its own per test: the tables of one evening are the point. */
async function freshHouse() {
  home = await createOwnedRestaurant({ orgId: (await createOrganisation("Umzug GmbH")).id });
  jar = await sessionOf(home.owner);
}

beforeAll(async () => {
  await resetDb();
});

describe("import", () => {
  it("brings guests and coming reservations over once, with tables and without a mail", async () => {
    await freshHouse();
    const anna = await newGuest({ notes: "Fensterplatz" });
    const csv = [
      "Datum;Uhrzeit;Personen;Name;E-Mail;Telefon;Notiz",
      `${german(DAY)};19:00;5;Schmidt, Anna;${anna.email};0171 1234567;Kinderstuhl`,
      `${german(DAY)};19:30;6;Paul Weber;;0172 7654321;`,
      `${german(DAY)};20:00;2;Nur Name;;;`,
      `${german(addDaysStr(todayStr(), -1))};19:00;2;Gestern;;;`,
      `${german(DAY)};19:00;2;Falsch;keine-adresse;;`,
    ].join("\n");

    const first = await importFile(csv);
    expect(first.checked).toMatchObject({
      result: { guestsCreated: 2, guestsFilled: 1, reservationsCreated: 3, withoutTable: 1 },
      past: 1,
      problemCount: 1,
      problems: [{ line: 6, reason: "Die E-Mail-Adresse ist ungültig." }],
    });
    // What the check promised is what happened.
    expect(first.job.result).toEqual(first.checked.result);

    const stored = await reservationsOf(home.restaurant.id);
    const [, , t3] = home.tables;
    expect(stored.map((r) => [r.time.slice(0, 5), r.partySize, r.tableId, r.notes])).toEqual([
      ["19:00", 5, t3.id, "Kinderstuhl"],
      // The only table for six is taken.
      ["19:30", 6, null, null],
      ["20:00", 2, home.tables[0].id, null],
    ]);
    const known = (await guestsOf(home.restaurant.id)).find((g) => g.id === anna.id);
    expect(known).toMatchObject({ firstName: "Anna", phone: "0171 1234567", notes: "Fensterplatz" });

    const logged = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, first.job.id));
    expect(logged).toMatchObject([{ action: "guest.imported", actorUserId: home.owner.user.id }]);

    // The file is gone, and nobody hears about it, the day before neither.
    const [row] = await db.select().from(schema.dataImports).where(eq(schema.dataImports.id, first.job.id));
    expect(row.file).toBeNull();
    await runReminderJobs(zonedDateTime(addDaysStr(DAY, -1), "20:30"));
    expect(await db.select().from(schema.guestMailOutbox).where(eq(schema.guestMailOutbox.restaurantId, home.restaurant.id))).toEqual([]);

    const before = [await guestsOf(home.restaurant.id), await reservationsOf(home.restaurant.id)];
    const second = await importFile(csv);
    expect(second.job.result).toMatchObject({ guestsCreated: 0, guestsFilled: 0, reservationsCreated: 0, reservationsExisting: 3 });
    expect([await guestsOf(home.restaurant.id), await reservationsOf(home.restaurant.id)]).toEqual(before);
  });

  it("gives a reservation the number of its own row, never the guest's", async () => {
    await freshHouse();
    const anna = await newGuest({ phone: "0171 1234567" });
    await importFile(
      ["Datum;Uhrzeit;Personen;Name;E-Mail;Telefon", `${german(DAY)};18:00;2;Anna Schmidt;${anna.email};`, `${german(DAY)};20:30;2;Anna Schmidt;${anna.email};0172 7654321`].join("\n"),
    );
    expect((await reservationsOf(home.restaurant.id)).map((r) => r.phone)).toEqual([null, "0172 7654321"]);
  });

  it("undoes an import except for what was changed since", async () => {
    await freshHouse();
    const anna = await newGuest({ notes: "Fensterplatz" });
    const before = await guestsOf(home.restaurant.id);
    const { job } = await importFile(
      [
        "Datum;Uhrzeit;Personen;Name;E-Mail;Telefon;Gastnotiz",
        `${german(DAY)};18:00;2;Anna Schmidt;${anna.email};0171 1234567;Allergie: Nüsse`,
        `${german(DAY)};18:00;2;Paul Weber;${uniqueEmail("paul")};;`,
        `${german(DAY)};18:00;4;Mia Kern;${uniqueEmail("mia")};;`,
      ].join("\n"),
    );
    const paul = (await guestsOf(home.restaurant.id)).find((g) => g.firstName === "Paul")!;
    const [his] = (await reservationsOf(home.restaurant.id)).filter((r) => r.guestId === paul.id);
    const changed = await request(`/api/admin/reservations/${his.id}`, { method: "PATCH", jar, json: { notes: "Hund dabei" } });
    expect(changed.status, changed.body).toBe(200);

    const undo = await request(`/api/admin/import/${job.id}/undo`, { method: "POST", jar });
    expect(undo.status, undo.body).toBe(202);
    const undone = await settled(job.id);
    expect(undone).toMatchObject({ status: "undone", undoUntil: null });
    expect(undone.result).toMatchObject({ undoneReservations: 2, keptReservations: 1, undoneGuests: 1, keptGuests: 1 });

    expect((await reservationsOf(home.restaurant.id)).map((r) => r.id)).toEqual([his.id]);
    const left = await guestsOf(home.restaurant.id);
    expect(left.filter((g) => g.id !== paul.id)).toEqual(before);
    expect(left).toHaveLength(2);
  });

  it("never touches another restaurant's guests, and shows nobody else the import", async () => {
    await freshHouse();
    const other = await createOwnedRestaurant();
    const [theirs] = await db
      .insert(schema.guests)
      .values({ restaurantId: other.restaurant.id, firstName: "Anna", lastName: "Schmidt", email: uniqueEmail("anna"), phone: "0171 9999999" })
      .returning();
    const { job } = await importFile(`Name;E-Mail;Telefon;Notiz\nAnna Schmidt;${theirs.email};0171 9999999;Stammgast`);
    expect(job.result.guestsCreated).toBe(1);
    expect(await guestsOf(other.restaurant.id)).toEqual([theirs]);

    const foreign = await sessionOf(other.owner);
    for (const [method, path] of [["GET", ""], ["POST", "/start"], ["POST", "/undo"]] as const) {
      expect((await request(`/api/admin/import/${job.id}${path}`, { method, jar: foreign })).status, path).toBe(404);
    }
  });

  it("takes a visit that was cancelled here as none, but does not bring back what it brought itself", async () => {
    await freshHouse();
    const anna = await newGuest();
    await db.insert(schema.reservations).values({ restaurantId: home.restaurant.id, guestId: anna.id, date: DAY, time: "19:00", partySize: 2, status: "cancelled" });
    const csv = `Datum;Uhrzeit;Personen;Name;E-Mail\n${german(DAY)};19:00;2;Anna Schmidt;${anna.email}`;
    expect((await importFile(csv)).job.result.reservationsCreated).toBe(1);
    await db.update(schema.reservations).set({ status: "cancelled" }).where(eq(schema.reservations.guestId, anna.id));
    expect((await importFile(csv)).job.result).toMatchObject({ reservationsCreated: 0, reservationsExisting: 1 });
  });

  it("finds a guest who booked online while it was running", async () => {
    await freshHouse();
    const file = await upload(`Datum;Uhrzeit;Personen;Name;Telefon\n${german(DAY)};19:00;2;Paul Weber;0172 7654321`);
    await check(file);
    // The job has read the guests and waits for the day, as for a booking.
    const paul = await db.transaction(async (tx) => {
      await tx.execute(bookingLock(home.restaurant.id, DAY));
      await request(`/api/admin/import/${file.id}/start`, { method: "POST", jar });
      await expect
        .poll(async () => (await db.execute(sql`SELECT 1 FROM pg_locks l JOIN pg_database d ON d.oid = l.database WHERE d.datname = current_database() AND l.locktype = 'advisory' AND NOT l.granted`)).length)
        .toBe(1);
      return newGuest({ firstName: "Paul", lastName: "Weber", phone: "+49 172 7654321" });
    });
    expect(await settled(file.id)).toMatchObject({ status: "done", result: { guestsCreated: 0, reservationsCreated: 1 } });
    expect((await reservationsOf(home.restaurant.id)).map((r) => r.guestId)).toEqual([paul.id]);
  });

  it("undoes the rest when a filled guest has an account now, or a new guest the old stand-in address", async () => {
    await freshHouse();
    const caller = (name: string, phone: string) =>
      newGuest({ firstName: name, lastName: "Weber", phone, email: phoneOnlyGuestEmail(phone, name, "Weber")! });
    const [paul, mia, tom] = [await caller("Paul", "0172 1111111"), await caller("Mia", "0172 2222222"), await caller("Tom", "0172 3333333")];
    const address = { paul: uniqueEmail("paul"), mia: uniqueEmail("mia"), tom: uniqueEmail("tom") };
    const { job } = await importFile(
      ["Name;E-Mail;Telefon", `Paul Weber;${address.paul};0172 1111111`, `Mia Weber;${address.mia};0172 2222222`, `Tom Weber;${address.tom};0172 3333333`].join("\n"),
    );
    expect(job.result.guestsFilled).toBe(3);

    const [account] = await db.insert(schema.guestAccounts).values({ email: address.paul, firstName: "Paul", lastName: "Weber" }).returning();
    await db.update(schema.guests).set({ accountId: account.id }).where(eq(schema.guests.id, paul.id));
    const second = await newGuest({ firstName: "Mia", lastName: "Weber", phone: "0172 2222222", email: mia.email });

    await request(`/api/admin/import/${job.id}/undo`, { method: "POST", jar });
    expect(await settled(job.id)).toMatchObject({ status: "undone", result: { keptGuests: 2 } });
    const email = Object.fromEntries((await guestsOf(home.restaurant.id)).map((g) => [g.id, g.email]));
    expect(email).toEqual({ [paul.id]: address.paul, [mia.id]: address.mia, [tom.id]: tom.email, [second.id]: mia.email });
  });

  it("goes on where a stopped server left it", async () => {
    await freshHouse();
    const file = await upload(
      ["Name;E-Mail", ...Array.from({ length: 5 }, (_, i) => `Gast Nummer${i};${uniqueEmail(`g${i}`)}`)].join("\n"),
    );
    await check(file);
    // Two of five rows done, then no sign of life.
    await db
      .update(schema.dataImports)
      .set({ status: "running", done: 2, total: 5, startedAt: new Date(), heartbeatAt: new Date(Date.now() - 10 * 60_000) })
      .where(eq(schema.dataImports.id, file.id));
    const cron = await request("/api/cron/events", { headers: { authorization: "Bearer test-only-cron-secret" } });
    expect(cron.status).toBe(200);
    expect(await settled(file.id)).toMatchObject({ status: "done", done: 5, result: { guestsCreated: 3 } });
  });
});

describe("export of reservations", () => {
  it("has the period and the filters of the list, and no cell runs as a formula", async () => {
    await freshHouse();
    const anna = await newGuest({ firstName: "=1+1", phone: "0171 5550000" });
    const paul = await newGuest({ firstName: "Paul", lastName: "Weber" });
    const base = { restaurantId: home.restaurant.id, time: "19:00", partySize: 2 };
    await db.insert(schema.reservations).values([
      { ...base, guestId: anna.id, date: DAY, status: "confirmed", tableId: home.tables[0].id, phone: "0172 7654321" },
      { ...base, guestId: anna.id, date: DAY, status: "cancelled" },
      { ...base, guestId: anna.id, date: addDaysStr(DAY, 9), status: "confirmed" },
      { ...base, guestId: paul.id, date: DAY, status: "confirmed" },
    ]);
    const res = await request(`/api/admin/export/reservations?from=${DAY}&to=${addDaysStr(DAY, 1)}&status=confirmed&q=schmidt`, { jar });
    expect(res.status).toBe(200);
    const lines = res.body.trim().split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(`${german(DAY)};19:00;2;90;Bestätigt;T1;'=1+1;Schmidt;`);
    // The guest's number, then the one of the booking.
    expect(lines[0]).toContain("Telefon;Telefon der Reservierung;");
    expect(lines[1]).toContain(";0172 7654321;");
  });
});

describe("two records of one guest", () => {
  it("become one with reservations, card, notes and no-shows", async () => {
    const org = await createOrganisation("Doppelt GmbH");
    const rows = await createFullRestaurant(org.id, "doppelt");
    home = await createOwnedRestaurant({ orgId: org.id, waitlistEnabled: true });
    jar = await sessionOf(home.owner);
    const restaurantId = home.restaurant.id;
    const [program] = await db
      .insert(schema.loyaltyPrograms)
      .values({ restaurantId, slug: Math.random().toString(36).slice(2, 10), active: true, rewardTitle: "Kaffee" })
      .returning();

    const kept = await newGuest({ phone: "0171 5551234", notes: "Fensterplatz", noShowCount: 1 });
    const gone = await newGuest({ firstName: "A.", phone: "+49 171 5551234", notes: "Allergie: Nüsse", noShowCount: 2 });
    const stranger = await newGuest({ firstName: "Paul", lastName: "Weber", phone: "0172 1" });
    const cards = await db
      .insert(schema.loyaltyCards)
      .values([kept, gone].map((g, i) => ({ programId: program.id, guestId: g.id, cardNumber: `M-${i}-${restaurantId.slice(0, 8)}`, qrToken: `m-${i}-${restaurantId}`, stampCount: 3 + i })))
      .returning();
    await db.insert(schema.loyaltyTransactions).values({ cardId: cards[1].id, type: "earn", delta: 4 });
    const [visit] = await db
      .insert(schema.reservations)
      .values({ restaurantId, guestId: gone.id, date: DAY, time: "19:00", partySize: 2, status: "confirmed" })
      .returning();
    // Both wait for one day, the second record longer, and it alone for the next.
    const waits = { restaurantId, timeFrom: "19:00", timeTo: "19:00", partySize: 2, firstName: "Anna", lastName: "Schmidt" };
    const waiting = await db
      .insert(schema.waitlistEntries)
      .values([
        { ...waits, email: kept.email, date: DAY },
        { ...waits, email: gone.email, date: DAY, createdAt: new Date(Date.now() - 3_600_000) },
        { ...waits, email: gone.email, date: addDaysStr(DAY, 1) },
      ])
      .returning();

    const [voucher] = await db
      .insert(schema.vouchers)
      .values({ restaurantId, code: "MERGETEST234", value: 5000, soldBy: "online", buyerEmail: gone.email })
      .returning();

    // What names the second record elsewhere: a webhook that was sent, one
    // that waits, the log of its card, a mail about a deleted booking.
    const [hook] = await db
      .insert(schema.webhooks)
      .values({ restaurantId, name: "Kasse", url: "https://example.com/hook", secret: "s", active: false, events: ["guest.updated"] })
      .returning();
    const body = JSON.stringify({ data: { guest: { id: gone.id, email: gone.email } } });
    await db.insert(schema.webhookDeliveries).values({ webhookId: hook.id, event: "guest.updated", requestBody: body });
    const later = new Date(Date.now() + 3_600_000);
    await db.insert(schema.webhookOutbox).values({ webhookId: hook.id, event: "guest.updated", body, nextAttemptAt: later });
    await db.insert(schema.guestMailOutbox).values({
      restaurantId,
      kind: "signup.cancelled",
      dedupeKey: `merge-${gone.id}`,
      payload: { snapshot: { email: gone.email, firstName: "A." } },
      nextAttemptAt: later,
      expiresAt: later,
    });
    await db.insert(schema.auditLog).values({
      restaurantId,
      area: "loyalty",
      action: "loyalty.stamped",
      actorKind: "system",
      actorName: "System",
      entityType: "loyalty_card",
      entityId: cards[1].id,
      summary: "Stempel: A. Schmidt",
    });
    expect((await request(`/api/admin/guests/${gone.id}`, { method: "PUT", jar, json: { notes: "Allergie: Nüsse, Sesam" } })).status).toBe(200);

    const found = await request(`/api/admin/guests/${kept.id}/duplicates`, { jar });
    expect(found.json<{ id: string }[]>().map((g) => g.id)).toEqual([gone.id]);

    // Nobody of another restaurant can be drawn in.
    const foreign = await request(`/api/admin/guests/${kept.id}/merge`, { jar, json: { otherId: rows.guest.id } });
    expect(foreign.status).toBe(404);

    const res = await request(`/api/admin/guests/${kept.id}/merge`, { jar, json: { otherId: gone.id } });
    expect(res.status, res.body).toBe(200);
    expect((await guestsOf(restaurantId)).map((g) => g.id).sort()).toEqual([kept.id, stranger.id].sort());
    const [one] = await db.select().from(schema.guests).where(eq(schema.guests.id, kept.id));
    expect(one).toMatchObject({
      firstName: "Anna",
      email: kept.email,
      phone: "0171 5551234",
      noShowCount: 3,
      notes: `Fensterplatz\nAllergie: Nüsse, Sesam\nWeitere E-Mail: ${gone.email}`,
    });
    const [moved] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, visit.id));
    expect(moved.guestId).toBe(kept.id);
    const [bought] = await db.select().from(schema.vouchers).where(eq(schema.vouchers.id, voucher.id));
    expect(bought.buyerEmail).toBe(kept.email);
    const places = await db.select().from(schema.waitlistEntries).where(eq(schema.waitlistEntries.restaurantId, restaurantId));
    expect(places.map((p) => p.email)).toEqual([kept.email, kept.email]);
    expect(places.map((p) => p.id).sort()).toEqual([waiting[1].id, waiting[2].id].sort());
    const left = await db.select().from(schema.loyaltyCards).where(eq(schema.loyaltyCards.programId, program.id));
    expect(left).toMatchObject([{ id: cards[0].id, guestId: kept.id, stampCount: 7 }]);
    const history = await db.select().from(schema.loyaltyTransactions).where(eq(schema.loyaltyTransactions.cardId, cards[0].id));
    expect(history).toHaveLength(1);
    const logged = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.restaurantId, restaurantId), eq(schema.auditLog.action, "guest.merged")));
    expect(logged).toHaveLength(1);

    // Whoever deletes the guest later deletes what the log says about both.
    await db.update(schema.reservations).set({ status: "completed" }).where(eq(schema.reservations.id, visit.id));
    const erased = await request(`/api/admin/guests/${kept.id}`, { method: "DELETE", jar });
    expect(erased.status, erased.body).toBe(200);
    expect(await db.$count(schema.auditLog, inArray(schema.auditLog.entityId, [gone.id, cards[1].id]))).toBe(0);
    const [sent] = await db.select().from(schema.webhookDeliveries).where(eq(schema.webhookDeliveries.webhookId, hook.id));
    expect(sent.requestBody).toBeNull();
    expect(await db.$count(schema.webhookOutbox, eq(schema.webhookOutbox.webhookId, hook.id))).toBe(0);
    expect(await db.$count(schema.guestMailOutbox, eq(schema.guestMailOutbox.restaurantId, restaurantId))).toBe(0);
  });
});
