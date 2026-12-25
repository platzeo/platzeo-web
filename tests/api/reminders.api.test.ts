/**
 * The reminder cron with a clock the test moves (lib/reminders.ts, findings
 * MA-02 and MA-16): who is reminded and when, what happens to a booking
 * whose e-mail confirmation ran out, and what a request that nobody answered
 * causes the evening before.
 *
 * The jobs run in the test process against `platzeo_test` and send to
 * Mailpit (tests/helpers/billing.ts points the app code there before it is
 * loaded); a cron over HTTP has no clock a test could move.
 */
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr, zonedDateTime } from "@/lib/dates";
import "../helpers/billing";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { mailsTo, type Mail } from "../helpers/mailpit";
import { createOrganisation } from "../helpers/roles";

const reminders = await import("@/lib/reminders");
const mail = await import("@/lib/events/mail/drain");

const HOUR = 3_600_000;
// 19:00 in Berlin, two days from now. Ahead of the real clock, so the test
// server leaves the mails alone that are due then: it drains the same table.
const TODAY = addDaysStr(todayStr(), 2);
const NOW = zonedDateTime(TODAY, "19:00");
const TOMORROW = addDaysStr(TODAY, 1);

let home: OwnedRestaurant;
let restaurantAddress: string;

type Made = { id: string; email: string };

async function reservation(values: {
  name: string;
  time: string;
  date?: string;
  status?: "confirmed" | "pending";
  source?: "online" | "phone" | "walkin";
  /** Hours before NOW at which it was made. */
  madeHoursAgo?: number;
  /** An e-mail confirmation that is still open; expires this many hours after NOW (negative: ran out). */
  verificationExpiresInHours?: number;
}): Promise<Made> {
  const email = uniqueEmail(values.name);
  const [guest] = await db
    .insert(schema.guests)
    .values({ restaurantId: home.restaurant.id, firstName: "Gast", lastName: values.name, email, phone: "+49 30 555000" })
    .returning();
  const [row] = await db
    .insert(schema.reservations)
    .values({
      restaurantId: home.restaurant.id,
      guestId: guest.id,
      date: values.date ?? TOMORROW,
      time: values.time,
      partySize: 2,
      status: values.status ?? "confirmed",
      source: values.source ?? "online",
      createdAt: new Date(NOW.getTime() - (values.madeHoursAgo ?? 72) * HOUR),
    })
    .returning();
  if (values.verificationExpiresInHours !== undefined) {
    await db.insert(schema.bookingVerifications).values({
      reservationId: row.id,
      token: `t-${row.id}`,
      expiresAt: new Date(NOW.getTime() + values.verificationExpiresInHours * HOUR),
    });
  }
  return { id: row.id, email };
}

/** What a mail says, as one line of plain text. */
function said(m: Mail): string {
  const source = m.text.trim()
    ? m.text
    : m.html
        .replace(/<[^>]+>/g, " ")
        .replace(/&auml;/g, "ä")
        .replace(/&ouml;/g, "ö")
        .replace(/&uuml;/g, "ü")
        .replace(/&szlig;/g, "ß");
  return source.replace(/[*_]/g, "").replace(/\s+/g, " ");
}

const subjects = async (to: string) => (await mailsTo(to)).map((m) => m.subject);
const row = async (id: string) => (await db.select().from(schema.reservations).where(eq(schema.reservations.id, id)))[0];

let confirmed: Made, later: Made, justBooked: Made, request: Made, freshRequest: Made, unverified: Made, expired: Made, walkin: Made, otherDay: Made;

beforeAll(async () => {
  await resetDb();
  const org = await createOrganisation("Erinnerung GmbH");
  restaurantAddress = uniqueEmail("restaurant");
  home = await createOwnedRestaurant({ orgId: org.id, name: "Gasthaus Probe", email: restaurantAddress, phone: "+49 30 1234567" });

  confirmed = await reservation({ name: "bestaetigt", time: "18:30" });
  later = await reservation({ name: "spaeter", time: "20:15" });
  justBooked = await reservation({ name: "eben-gebucht", time: "09:00", madeHoursAgo: 2 });
  request = await reservation({ name: "anfrage", time: "18:00", status: "pending" });
  freshRequest = await reservation({ name: "frische-anfrage", time: "18:00", status: "pending", madeHoursAgo: 1 });
  unverified = await reservation({ name: "unbestaetigt", time: "18:00", status: "pending", verificationExpiresInHours: 5 });
  expired = await reservation({ name: "verfallen", time: "17:00", status: "pending", verificationExpiresInHours: -2 });
  walkin = await reservation({ name: "laufkundschaft", time: "12:00", source: "walkin" });
  otherDay = await reservation({ name: "uebermorgen", time: "12:00", date: addDaysStr(TOMORROW, 1) });
});

describe("the evening before", () => {
  it("reminds the confirmed reservation whose time has come, and nobody else", async () => {
    const report = await reminders.runReminderJobs(NOW);
    expect(report).toEqual({
      reminders: 1,
      requestsNudged: 1,
      expiredCancelled: 1,
      expiredNotified: 1,
      reviews: 0,
      mail: { sent: 3, skipped: 0, retried: 0, failed: 0 },
    });

    expect(await subjects(confirmed.email)).toEqual(["Erinnerung: Reservierung morgen – Gasthaus Probe"]);
    expect((await row(confirmed.id)).reminderSentAt).toEqual(NOW);

    // 20:15 tomorrow is more than 24 hours away at 19:00.
    expect(await subjects(later.email)).toEqual([]);
    expect((await row(later.id)).reminderSentAt).toBeNull();
    // Booked two hours ago for tomorrow morning: the confirmation is enough.
    expect(await subjects(justBooked.email)).toEqual([]);
    // Not a reservation of a guest, and not tomorrow.
    expect(await subjects(walkin.email)).toEqual([]);
    expect(await subjects(otherDay.email)).toEqual([]);
  });

  it("a booking whose e-mail confirmation ran out is cancelled, and the guest is told instead of reminded", async () => {
    expect((await row(expired.id)).status).toBe("cancelled");
    const [mailToGuest] = await mailsTo(expired.email);
    expect(await subjects(expired.email)).toEqual(["Reservierung verfallen – Gasthaus Probe"]);
    expect(said(mailToGuest)).toContain("kein Tisch für Sie reserviert");
    expect(said(mailToGuest)).not.toMatch(/freuen uns auf morgen/i);
    expect(mailToGuest.links.some((l) => l.includes(home.restaurant.slug))).toBe(true);

    // Still waiting for its confirmation, in time: nothing, also no reminder.
    expect(await subjects(unverified.email)).toEqual([]);
    expect(await row(unverified.id)).toMatchObject({ status: "pending", reminderSentAt: null });
  });

  it("a request nobody answered: the guest hears that it is not confirmed, the restaurant is told again", async () => {
    expect(await subjects(request.email)).toEqual(["Ihre Anfrage für morgen ist noch nicht bestätigt – Gasthaus Probe"]);
    const [toGuest] = await mailsTo(request.email);
    expect(said(toGuest)).toContain("keine bestätigte Reservierung");
    expect(said(toGuest)).toContain("+49 30 1234567");
    expect(said(toGuest)).not.toMatch(/freuen uns auf morgen/i);
    // Nothing is decided for the restaurant.
    expect((await row(request.id)).status).toBe("pending");

    const queued = await db.select().from(schema.restaurantMailOutbox).where(eq(schema.restaurantMailOutbox.entityId, request.id));
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ kind: "reservation.request" });
    expect(queued[0].dedupeKey).toContain("day-before");

    // The mail queue runs on the real clock. The test server listens on the
    // same database and may have sent the mail already; either way it is one.
    await mail.drainRestaurantMail();
    await expect.poll(async () => (await mailsTo(restaurantAddress)).length, { timeout: 8000 }).toBe(1);
    const toRestaurant = await mailsTo(restaurantAddress);
    expect(toRestaurant.map((m) => m.subject)).toEqual([expect.stringMatching(/^Noch offen: .*anfrage/)]);
    expect(said(toRestaurant[0])).toContain("noch nicht beantwortet");

    // An hour old: too early to chase anybody.
    expect(await subjects(freshRequest.email)).toEqual([]);
    expect(await db.select().from(schema.restaurantMailOutbox).where(eq(schema.restaurantMailOutbox.entityId, freshRequest.id))).toEqual([]);
  });

  it("a second run at the same moment sends nothing", async () => {
    const again = await reminders.runReminderJobs(NOW);
    expect(again).toEqual({
      reminders: 0,
      requestsNudged: 0,
      expiredCancelled: 0,
      expiredNotified: 0,
      reviews: 0,
      mail: { sent: 0, skipped: 0, retried: 0, failed: 0 },
    });
    expect(await subjects(confirmed.email)).toHaveLength(1);
    expect(await subjects(request.email)).toHaveLength(1);
    expect(await subjects(expired.email)).toHaveLength(1);
  });

  it("the later reservation is reminded when its own 24 hours begin; the request the restaurant confirmed in between like any other", async () => {
    await db.update(schema.reservations).set({ status: "confirmed", reminderSentAt: null }).where(eq(schema.reservations.id, freshRequest.id));
    const at2030 = new Date(NOW.getTime() + 1.5 * HOUR);
    const report = await reminders.runReminderJobs(at2030);
    // `later` (20:15) is due now. The confirmed former request was made an
    // hour before NOW: too close to its visit for a reminder.
    expect(report).toMatchObject({ reminders: 1, requestsNudged: 0, expiredCancelled: 0, mail: { sent: 1 } });
    expect(await subjects(later.email)).toEqual(["Erinnerung: Reservierung morgen – Gasthaus Probe"]);
    expect(await subjects(freshRequest.email)).toEqual([]);
    expect(await subjects(justBooked.email)).toEqual([]);
  });

  it("two days before or on the morning of the visit, where the restaurant wants that", async () => {
    const choose = (reminderSendAt: "two_days" | "morning") =>
      db.update(schema.restaurants).set({ reminderSendAt }).where(eq(schema.restaurants.id, home.restaurant.id));
    await choose("two_days");
    expect(await reminders.runReminderJobs(NOW)).toMatchObject({ reminders: 1, mail: { sent: 1 } });
    expect(await subjects(otherDay.email)).toEqual(["Erinnerung: Reservierung übermorgen – Gasthaus Probe"]);

    await choose("morning");
    const day = addDaysStr(TOMORROW, 2);
    const dinner = await reservation({ name: "abends", time: "19:00", date: day });
    const breakfast = await reservation({ name: "fruehstueck", time: "09:30", date: day });
    const at = (date: string, time: string) => reminders.runReminderJobs(zonedDateTime(date, time));
    await at(addDaysStr(day, -1), "20:00");
    expect(await subjects(dinner.email)).toEqual([]);
    // At nine it would be too late for breakfast.
    expect(await subjects(breakfast.email)).toEqual(["Erinnerung: Reservierung morgen – Gasthaus Probe"]);
    await at(day, "09:00");
    expect(await subjects(dinner.email)).toEqual(["Erinnerung: Reservierung heute – Gasthaus Probe"]);
  });
});
