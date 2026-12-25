/**
 * The outbox of the mails to guests (lib/events/mail/guest-*.ts): what staff
 * see and can do when a mail was not delivered, what goes out when a booking
 * changed while its mail waited, and when the queue counts as stuck.
 *
 * Losing a mail in an outage: tests/api/guest-mail-outage.api.test.ts. As
 * there, the code runs in this process on a clock that is a day ahead, so
 * the test server leaves the rows alone. What staff do goes over HTTP.
 */
import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "../helpers/billing";
import { addDaysStr, dateStrInTz, zonedDateTime } from "@/lib/dates";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { auditOf } from "../helpers/events";
import { startFakeSmtp, type FakeSmtp } from "../helpers/fake-smtp";
import { createOwnedRestaurant, createUser, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";
import { waitForMail } from "../helpers/mailpit";

process.env.AUTH_SECRET = "test-only-auth-secret-0123456789abcdef0123456789abcdef";

const queue = await import("@/lib/events/mail/guest-queue");
const { drainGuestMail } = await import("@/lib/events/mail/guest-drain");
const { mailBacklog } = await import("@/lib/events/mail/backlog");
const { db: appDb } = await import("@/lib/db");
const { setGuestPassword } = await import("@/lib/guest-auth");
const { endOffer, offerTable } = await import("@/lib/waitlist");
const { anonymiseGuest } = await import("@/lib/guests/anonymise");

const MINUTE = 60_000;
const START = zonedDateTime(addDaysStr(dateStrInTz(), 1), "12:00");
const DATE = addDaysStr(dateStrInTz(), 5);

let smtp: FakeSmtp;
let home: OwnedRestaurant;
let ownerJar: CookieJar;

type Reservation = typeof schema.reservations.$inferSelect;

const clock = () => new Date(Date.now());
const pass = (ms: number) => vi.setSystemTime(new Date(Date.now() + ms));
const drain = () => drainGuestMail({ now: clock() });

async function reservationOf(
  values: Partial<typeof schema.reservations.$inferInsert> = {},
  restaurantId = home.restaurant.id,
): Promise<{ row: Reservation; email: string }> {
  const email = uniqueEmail("gast");
  const [guest] = await db
    .insert(schema.guests)
    .values({ restaurantId, firstName: "Erika", lastName: "Muster", email, phone: "0611 5550100" })
    .returning();
  const [row] = await db
    .insert(schema.reservations)
    .values({ restaurantId, guestId: guest.id, date: DATE, time: "18:00", partySize: 2, status: "confirmed", source: "online", ...values })
    .returning();
  return { row, email };
}

/** What staff do in the admin: change the row and queue the mail with it. */
async function change(before: Reservation, set: Partial<Reservation>): Promise<Reservation> {
  return appDb.transaction(async (tx) => {
    const [after] = await tx
      .update(schema.reservations)
      .set({ ...set, updatedAt: clock() })
      .where(eq(schema.reservations.id, before.id))
      .returning();
    await queue.queueMailForChange(tx, { before, after });
    return after;
  });
}

const rowsOf = (entityId: string) =>
  db.select().from(schema.guestMailOutbox).where(eq(schema.guestMailOutbox.entityId, entityId)).orderBy(asc(schema.guestMailOutbox.id));
const missing = async (id: string, jar = ownerJar) => {
  const res = await request(`/api/admin/reservations/${id}/mail`, { jar });
  expect(res.status, res.body).toBe(200);
  return res.json<{ failed: { kind: string; name: string; reason: string; address: string | null } | null }>().failed;
};

beforeAll(async () => {
  await resetDb();
  smtp = await startFakeSmtp();
  home = await createOwnedRestaurant({ name: "Mühle Probe", phone: "+49 611 1234" });
  ownerJar = await login(home.owner.email, home.owner.password);
  vi.useFakeTimers({ toFake: ["Date"], now: START });
}, 120_000);

beforeEach(async () => {
  vi.setSystemTime(START);
  // Each test starts with an empty queue.
  await db.update(schema.guestMailOutbox).set({ status: "skipped" }).where(eq(schema.guestMailOutbox.status, "pending"));
  smtp.mode = "accept";
  smtp.mails.length = 0;
  smtp.tried.length = 0;
});

afterAll(async () => {
  vi.useRealTimers();
  await smtp.close();
});

describe("a mail that is not delivered", () => {
  it("refused address: tried once, shown to staff with the address, and sent again to the corrected one", async () => {
    const { row, email } = await reservationOf({ status: "pending" });
    const after = await change(row, { status: "confirmed" });
    smtp.mode = "refuse";
    await drain();
    pass(60 * MINUTE);
    await drain();
    expect(smtp.tried).toEqual([email]);
    const [failed] = await rowsOf(row.id);
    expect(failed).toMatchObject({ status: "failed", reason: "refused", attempts: 1, payload: {} });
    // The server repeats the address in its answer; the queue does not keep it.
    expect(failed.lastError).toContain("no such user");
    expect(failed.lastError).not.toContain(email);

    expect(await missing(row.id)).toEqual({
      kind: "reservation.confirmed",
      name: "Bestätigung",
      reason: "refused",
      address: email,
    });
    const [entry] = await auditOf(home.restaurant.id, "reservation.mail_failed");
    expect(entry.summary).toContain("E-Mail „Bestätigung“ nicht zugestellt, die Adresse wurde abgelehnt: E. Muster");
    expect(entry.entityId).toBe(row.id);

    // Who may not see contact data learns that a mail is missing, not where it went.
    const service = await createUser({ role: "service", restaurantId: home.restaurant.id });
    const serviceJar = await login(service.email, service.password);
    await db.update(schema.reservations).set({ date: dateStrInTz(new Date(Date.now() - 24 * 60 * MINUTE)), time: "23:59" }).where(eq(schema.reservations.id, row.id));
    expect((await missing(row.id, serviceJar))?.address ?? null).toBeNull();
    expect((await request(`/api/admin/reservations/${row.id}/mail`, { method: "POST", jar: serviceJar })).status).toBe(403);
    await db.update(schema.reservations).set({ date: after.date, time: after.time }).where(eq(schema.reservations.id, row.id));

    // Staff correct the address and press "Erneut senden".
    const right = uniqueEmail("richtig");
    await db.update(schema.guests).set({ email: right }).where(eq(schema.guests.id, row.guestId));
    // Two people do at once: one mail, not within a minute of the last one.
    const press = () => request(`/api/admin/reservations/${row.id}/mail`, { method: "POST", jar: ownerJar });
    const madeAt = (createdAt: Date) =>
      db.update(schema.guestMailOutbox).set({ createdAt }).where(eq(schema.guestMailOutbox.id, failed.id));
    // The server answers on the real clock.
    const real = performance.timeOrigin + performance.now();
    await madeAt(new Date(real));
    expect((await press()).status).toBe(429);
    await madeAt(new Date(real - 60 * MINUTE));
    const [again, other_] = (await Promise.all([press(), press()])).sort((a, b) => a.status - b.status);
    expect([again.status, other_.status], again.body).toEqual([200, 409]);
    expect(again.json()).toEqual({ state: "sent" });
    await waitForMail({ to: right, subject: "Reservierung bestätigt" });
    expect(await missing(row.id)).toBeNull();
    expect((await auditOf(home.restaurant.id, "reservation.mail_resent"))[0].actorName).toContain(home.owner.user.lastName);

    // Nothing is missing any more, and another restaurant never sees it.
    const twice = await request(`/api/admin/reservations/${row.id}/mail`, { method: "POST", jar: ownerJar });
    expect(twice.status).toBe(409);
    const other = await createOwnedRestaurant();
    const otherJar = await login(other.owner.email, other.owner.password);
    for (const method of ["GET", "POST"]) {
      expect((await request(`/api/admin/reservations/${row.id}/mail`, { method, jar: otherJar })).status).toBe(404);
    }
  });

  it("a server that keeps asking to try later: growing pauses, then given up and shown", async () => {
    const { row, email } = await reservationOf({ status: "pending" });
    await change(row, { status: "confirmed" });
    smtp.mode = "later";
    const attempts: number[] = [];
    for (let minute = 0; minute < 60; minute++) {
      const before = smtp.tried.length;
      await drain();
      if (smtp.tried.length > before) attempts.push(minute);
      pass(MINUTE);
    }
    expect(attempts).toEqual([0, 1, 3, 8, 18, 33]);
    expect(await missing(row.id)).toBeNull();

    pass(48 * 60 * MINUTE);
    await drain();
    expect(smtp.mailsTo(email)).toEqual([]);
    expect((await rowsOf(row.id))[0]).toMatchObject({ status: "expired", payload: {} });
    expect(await missing(row.id)).toMatchObject({ reason: "late", address: email });
  });

  it("is not shown once it is no longer true", async () => {
    const { row } = await reservationOf({ status: "pending" });
    const confirmed = await change(row, { status: "confirmed" });
    smtp.mode = "refuse";
    await drain();
    expect(await missing(row.id)).not.toBeNull();
    await db.update(schema.reservations).set({ status: "cancelled" }).where(eq(schema.reservations.id, confirmed.id));
    expect(await missing(row.id)).toBeNull();
  });
});

describe("a booking that changes while its mail waits", () => {
  it("confirmed, moved and cancelled during an outage: only the cancellation goes out", async () => {
    await smtp.close();
    const { row, email } = await reservationOf({ status: "pending" });
    const confirmed = await change(row, { status: "confirmed" });
    await drain();
    pass(MINUTE);
    const moved = await change(confirmed, { time: "19:00" });
    pass(MINUTE);
    await change(moved, { status: "cancelled" });
    await smtp.open();
    await drain();
    expect(smtp.mailsTo(email).map((m) => m.subject)).toEqual([expect.stringMatching(/^Reservierung storniert – /)]);
    expect((await rowsOf(row.id)).map((r) => [r.kind, r.status, r.reason])).toEqual([
      ["reservation.confirmed", "skipped", "outdated"],
      ["reservation.changed", "skipped", "outdated"],
      ["reservation.cancelled", "sent", null],
    ]);
  });

  it("confirmed and moved: one confirmation with the new time", async () => {
    await smtp.close();
    const { row, email } = await reservationOf({ status: "pending" });
    const confirmed = await change(row, { status: "confirmed" });
    await drain();
    pass(MINUTE);
    await change(confirmed, { time: "20:30" });
    pass(MINUTE);
    await smtp.open();
    await drain();
    const mails = smtp.mailsTo(email);
    expect(mails.map((m) => m.subject)).toEqual([expect.stringMatching(/^Reservierung bestätigt – /)]);
    expect(mails[0].source).toContain("20:30");
    expect(mails[0].source).not.toContain("18:00");
  });

  it("confirmed, taken back and confirmed again with every mail delivered: all three", async () => {
    const { row, email } = await reservationOf({ status: "pending" });
    let now = await change(row, { status: "confirmed" });
    await drain();
    pass(MINUTE);
    now = await change(now, { status: "pending" });
    await drain();
    pass(MINUTE);
    await change(now, { status: "confirmed" });
    await drain();
    expect(smtp.mailsTo(email).map((m) => m.subject.split(" – ")[0])).toEqual([
      "Reservierung bestätigt",
      "Ihre Reservierung ist noch nicht bestätigt",
      "Reservierung bestätigt",
    ]);
  });
});

describe("a booking that is deleted while its cancellation waits", () => {
  /** Cancelled by the guest during an outage, then deleted by staff. */
  async function cancelledAndDeleted() {
    const { row, email } = await reservationOf();
    const [resource] = await db.insert(schema.resources).values({ restaurantId: home.restaurant.id, name: "Kegelbahn" }).returning();
    const startsAt = zonedDateTime(DATE, "15:00");
    const [booking] = await db
      .insert(schema.resourceBookings)
      .values({
        restaurantId: home.restaurant.id,
        resourceId: resource.id,
        guestId: row.guestId,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 60 * MINUTE),
        status: "cancelled",
      })
      .returning();
    await queue.queueActivityMail(appDb, "activity.cancelled", booking);
    await smtp.close();
    await drain();
    await appDb.transaction(async (tx) => {
      await queue.keepWaitingActivityMails(tx, eq(schema.resourceBookings.resourceId, resource.id));
      await tx.delete(schema.resources).where(eq(schema.resources.id, resource.id));
    });
    pass(2 * MINUTE);
    await smtp.open();
    return { booking, guestId: row.guestId, email };
  }

  it("the guest still hears of it", async () => {
    const { email } = await cancelledAndDeleted();
    await drain();
    expect(smtp.mailsTo(email).map((m) => m.subject)).toEqual(["Buchung storniert – Kegelbahn"]);
  });

  it("not a guest who was erased meanwhile: no mail, no data in the queue, no name in the log", async () => {
    const { booking, guestId, email } = await cancelledAndDeleted();
    const [guest] = await db.select().from(schema.guests).where(eq(schema.guests.id, guestId));
    await appDb.transaction((tx) => anonymiseGuest(tx, guest));
    expect(await rowsOf(booking.id)).toEqual([]);
    pass(49 * 60 * MINUTE);
    await drain();
    expect(smtp.mailsTo(email)).toEqual([]);
    expect(await auditOf(home.restaurant.id, "resource.booking.mail_failed")).toEqual([]);
  });
});

describe("a booking that is deleted while its first mail is being built", () => {
  it("the guest hears of the end at once, not after the pause of a mail that failed", async () => {
    const { row, email } = await reservationOf();
    const [resource] = await db.insert(schema.resources).values({ restaurantId: home.restaurant.id, name: "Tennisplatz" }).returning();
    const startsAt = zonedDateTime(DATE, "15:00");
    const [booking] = await db
      .insert(schema.resourceBookings)
      .values({
        restaurantId: home.restaurant.id,
        resourceId: resource.id,
        guestId: row.guestId,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 60 * MINUTE),
        status: "pending",
      })
      .returning();
    const [guest] = await db.select().from(schema.guests).where(eq(schema.guests.id, row.guestId));
    await queue.queueActivityMail(appDb, "activity.received", booking);

    let sending: Promise<unknown> | undefined;
    await db.transaction(async (tx) => {
      await tx.delete(schema.resources).where(eq(schema.resources.id, resource.id));
      await queue.queueActivityMail(tx as never, "activity.removed", booking, {
        declined: true,
        snapshot: queue.activitySnapshot(guest, resource.name, booking),
      });
      // The mail still sees the booking and waits for this change with its link.
      sending = drain();
      await vi.waitFor(
        async () => {
          const [{ n }] = await appDb.execute<{ n: number }>(sql`
            SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'
              AND query LIKE 'insert into "resource_booking_manage_tokens"%'`);
          expect(n).toBe(1);
        },
        { timeout: 10_000, interval: 20 },
      );
    });
    await sending;
    expect(smtp.mailsTo(email).map((m) => m.subject)).toEqual(["Ihre Anfrage konnte nicht bestätigt werden – Tennisplatz"]);
  });
});

describe("mails of a guest account", () => {
  const account = async () => {
    const email = uniqueEmail("konto");
    const [row] = await db
      .insert(schema.guestAccounts)
      .values({ email, firstName: "Kim", lastName: "Konto", emailVerifiedAt: clock() })
      .returning();
    return row;
  };

  it("a link that was asked for before the password changed is not sent after it", async () => {
    const { id, email } = await account();
    await queue.queueAccountMail(appDb, "account.link", id, { purpose: "magic" });
    await queue.queueAccountMail(appDb, "account.password", id);
    await setGuestPassword(id, "hash");
    await drain();
    expect(smtp.mailsTo(email).map((m) => m.subject)).toEqual(["Ihr Passwort bei platzeo wurde geändert"]);
  });

  it("a sign-in link does not wait behind another mail to the same person", async () => {
    const { id, email } = await account();
    await queue.queueAccountMail(appDb, "account.password_changed", id);
    smtp.mode = "later";
    await drain();
    smtp.mode = "accept";
    await queue.queueAccountMail(appDb, "account.link", id, { purpose: "magic" });
    await db
      .update(schema.guestMailOutbox)
      .set({ nextAttemptAt: new Date(Date.now() + 30 * MINUTE) })
      .where(eq(schema.guestMailOutbox.kind, "account.password_changed"));
    await drain();
    expect(smtp.mailsTo(email).map((m) => m.subject)).toEqual(["Ihr Anmeldelink – platzeo"]);
  });

  it("a sign-in link is tried for a quarter of an hour, then no more", async () => {
    await smtp.close();
    const quick = await account();
    const slow = await account();
    await queue.queueAccountMail(appDb, "account.link", slow.id, { purpose: "magic" });
    await drain();
    pass(14 * MINUTE);
    await queue.queueAccountMail(appDb, "account.link", quick.id, { purpose: "magic" });
    pass(2 * MINUTE);
    await smtp.open();
    await drain();
    expect(smtp.mailsTo(quick.email).map((m) => m.subject)).toEqual(["Ihr Anmeldelink – platzeo"]);
    expect(smtp.mailsTo(slow.email)).toEqual([]);
    expect((await rowsOf(slow.id))[0].status).toBe("expired");
  });
});

describe("the sender", () => {
  it("without a contact address there is no Reply-To, never the owner's login address", async () => {
    const bare = await createOwnedRestaurant({ email: "" });
    const { row, email } = await reservationOf({}, bare.restaurant.id);
    await queue.queueReservationMail(appDb, "reservation.confirmed", row);
    await drain();
    const [mail] = smtp.mailsTo(email);
    expect(mail.replyTo).toBeNull();
    expect(mail.source).not.toContain(bare.owner.email);
  });
});

describe("the queue", () => {
  it("shows in the health route when nothing sends it, not when one mailbox is full", async () => {
    expect((await mailBacklog(clock())).state).toBe("ok");
    const { row } = await reservationOf();
    await queue.queueReservationMail(appDb, "reservation.confirmed", row);
    smtp.mode = "later";
    await drain();
    pass(30 * MINUTE);
    expect(await mailBacklog(clock())).toMatchObject({ state: "ok", waiting: 1 });

    await smtp.close();
    await drain();
    expect(await mailBacklog(clock())).toMatchObject({ state: "delayed", waiting: 1, oldestMinutes: 30 });
    await smtp.open();
    smtp.mode = "accept";
    pass(30 * MINUTE);
    await drain();
    expect(await mailBacklog(clock())).toEqual({ state: "ok", waiting: 0, oldestMinutes: 0 });
  });

  it("sends a second offer from the waitlist once, when the mail about the first was stuck", async () => {
    const email = uniqueEmail("wartet");
    const [entry] = await db
      .insert(schema.waitlistEntries)
      .values({ restaurantId: home.restaurant.id, date: DATE, timeFrom: "18:00", timeTo: "18:00", partySize: 2, firstName: "Willi", lastName: "Wartet", email })
      .returning();
    const cron = { system: "cron" } as const;
    smtp.mode = "later";
    expect((await offerTable(home.restaurant, entry.id, cron, { now: clock() })).ok).toBe(true);
    await drain();
    pass(MINUTE);
    expect(await endOffer(home.restaurant.id, entry.id, cron, { now: clock() })).toBe(true);
    expect((await offerTable(home.restaurant, entry.id, cron, { now: clock() })).ok).toBe(true);
    smtp.mode = "accept";
    pass(30 * MINUTE);
    await drain();
    expect(smtp.mailsTo(email).map((m) => m.subject)).toEqual([expect.stringContaining("Ein Tisch ist frei geworden")]);
  });

  it("does not get stuck on a mail that cannot be built, and gives it up when its time is over", async () => {
    const { row, email } = await reservationOf();
    const broken = await queue.queueGuestMail(appDb, {
      kind: "activity.removed",
      restaurantId: home.restaurant.id,
      entityId: row.guestId,
      payload: { snapshot: { email: "a@b.example", startsAt: "kaputt", endsAt: "kaputt" } },
    });
    const state = async () => (await rowsOf(row.guestId)).find((r) => r.id === broken)!;
    await drain();
    expect(await state()).toMatchObject({ status: "pending", attempts: 1, reason: "broken" });
    await drain(); // not due again at once
    expect((await state()).attempts).toBe(1);
    pass(30 * MINUTE);
    expect((await mailBacklog(clock())).state).toBe("delayed");

    pass(48 * 60 * MINUTE);
    await queue.queueReservationMail(appDb, "reservation.confirmed", row);
    await drain();
    expect(await state()).toMatchObject({ status: "expired", reason: "broken", attempts: 2 });
    expect(smtp.mailsTo(email)).toHaveLength(1);
  });
});
