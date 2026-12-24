/**
 * No mail to a guest is lost (findings A-1, A-5, A-7): a mail server that is
 * away, that says nothing, that refuses the address, and a process that dies
 * right after the server took the mail.
 *
 * The routes and cron jobs run in this process, on the test database, with a
 * mail server the test controls (tests/helpers/fake-smtp.ts). The clock is a
 * day ahead, which keeps the rows out of the reach of the test server: it
 * drains the same table, on the real clock.
 */
import { spawn } from "node:child_process";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "../helpers/billing";
import { addDaysStr, dateStrInTz, zonedDateTime } from "@/lib/dates";
import { WEB_DIR } from "../../scripts/test-env.mjs";
import { db, resetDb, schema, sql } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { CRON_SECRET } from "../helpers/events";
import { startFakeSmtp, type FakeSmtp, type ReceivedMail } from "../helpers/fake-smtp";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";

Object.assign(process.env, { CRON_SECRET, AUTH_SECRET: "test-only-auth-secret-0123456789abcdef0123456789abcdef" });

const reserveRoute = await import("@/app/api/booking/[slug]/reserve/route");
const verifyRoute = await import("@/app/api/booking/[slug]/verify/route");
const eventsCron = await import("@/app/api/cron/events/route");
const remindersCron = await import("@/app/api/cron/reminders/route");

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Tomorrow at noon in Berlin; each test starts here. */
const START = zonedDateTime(addDaysStr(dateStrInTz(), 1), "12:00");
/** Three days later: always bookable. */
const DATE = addDaysStr(dateStrInTz(), 4);

let smtp: FakeSmtp;
let strict: OwnedRestaurant; // the guest confirms the address first
let ip = 0;

const at = (when: Date) => vi.setSystemTime(when);
const pass = (ms: number) => vi.setSystemTime(new Date(Date.now() + ms));

function call(path: string, body?: unknown): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      "x-real-ip": `203.0.113.${(ip++ % 250) + 1}`,
      ...(path.startsWith("/api/cron") ? { Authorization: `Bearer ${CRON_SECRET}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

/** What the crontab does every minute. */
async function everyMinute() {
  const res = await eventsCron.GET(call("/api/cron/events?job=push"));
  expect(res.status).toBe(200);
}
/** And every quarter of an hour. */
async function everyQuarter() {
  const res = await remindersCron.GET(call("/api/cron/reminders"));
  expect(res.status).toBe(200);
}
/** The two together, as often as the minutes pass. */
async function cronFor(minutes: number) {
  for (let i = 0; i < minutes; i++) {
    pass(MINUTE);
    await everyMinute();
  }
}

async function book(home: OwnedRestaurant, time: string, email = uniqueEmail("gast")) {
  const res = await reserveRoute.POST(
    call(`/api/booking/${home.restaurant.slug}/reserve`, {
      date: DATE,
      time,
      partySize: 2,
      firstName: "Erika",
      lastName: "Muster",
      email,
    }),
    { params: Promise.resolve({ slug: home.restaurant.slug }) },
  );
  expect(res.status).toBe(201);
  return { id: ((await res.json()) as { id: string }).id, email };
}

async function confirm(home: OwnedRestaurant, mail: ReceivedMail) {
  // Quoted-printable breaks the link over lines.
  const body = mail.source.replace(/=\r\n/g, "").replace(/=3D/g, "=");
  const token = decodeURIComponent(/\/verify\?token=([^&"\s]+)/.exec(body)![1]);
  const res = await verifyRoute.POST(call(`/api/booking/${home.restaurant.slug}/verify`, { token }), {
    params: Promise.resolve({ slug: home.restaurant.slug }),
  });
  return (await res.json()) as { valid: boolean; status?: string; code?: string };
}

const reservation = async (id: string) =>
  (await db.select().from(schema.reservations).where(eq(schema.reservations.id, id)))[0];

/** A confirmed reservation, made three days before `now`. */
async function confirmedFor(home: OwnedRestaurant, date: string, time: string) {
  const email = uniqueEmail("erinnern");
  const [guest] = await db
    .insert(schema.guests)
    .values({ restaurantId: home.restaurant.id, firstName: "Max", lastName: "Muster", email })
    .returning();
  const [row] = await db
    .insert(schema.reservations)
    .values({
      restaurantId: home.restaurant.id,
      guestId: guest.id,
      date,
      time,
      partySize: 2,
      status: "confirmed",
      source: "online",
      createdAt: new Date(Date.now() - 72 * HOUR),
    })
    .returning();
  return { id: row.id, email };
}

beforeAll(async () => {
  await resetDb();
  smtp = await startFakeSmtp();
  strict = await createOwnedRestaurant({ requireEmailVerification: true });
  vi.useFakeTimers({ toFake: ["Date"], now: START });
}, 120_000);

beforeEach(async () => {
  at(START);
  smtp.mode = "accept";
  smtp.onAccept = null;
  smtp.mails.length = 0;
  smtp.tried.length = 0;
});

afterAll(async () => {
  vi.useRealTimers();
  await smtp.close();
});

describe("the link that confirms a booking", () => {
  it("arrives after an outage of the mail server, and the booking is still there", async () => {
    await smtp.close();
    const { id, email } = await book(strict, "18:00");
    await cronFor(3);
    expect(smtp.mailsTo(email)).toEqual([]);

    // Two hours later. The half hour to confirm has not begun: there is no link yet.
    pass(2 * HOUR);
    await everyQuarter();
    expect((await reservation(id)).status).toBe("pending");

    await smtp.open();
    await cronFor(31);
    expect(smtp.mailsTo(email).map((m) => m.subject)).toEqual([expect.stringMatching(/^Reservierung bestätigen – /)]);
    // It left within the last half hour, so it still works.
    expect(await confirm(strict, smtp.mailsTo(email)[0])).toMatchObject({ valid: true, status: "confirmed" });
    await cronFor(2);
    expect(smtp.mailsTo(email).map((m) => m.subject)).toEqual([
      expect.stringMatching(/^Reservierung bestätigen – /),
      expect.stringMatching(/^Reservierung bestätigt – /),
    ]);
  });

  it("gives the guest half an hour from the moment it went out, then the booking runs out", async () => {
    await smtp.close();
    const { id, email } = await book(strict, "19:00");
    pass(HOUR);
    await smtp.open();
    await everyMinute();
    expect(smtp.mailsTo(email)).toHaveLength(1);

    pass(29 * MINUTE);
    await everyQuarter();
    expect((await reservation(id)).status).toBe("pending");
    pass(2 * MINUTE);
    await everyQuarter();
    expect((await reservation(id)).status).toBe("cancelled");
    expect(smtp.mailsTo(email).map((m) => m.subject)[1]).toMatch(/^Reservierung verfallen – /);
  });
});

describe("the reminder", () => {
  /** 18:00 the evening before, two days from START. */
  const EVENING = zonedDateTime(addDaysStr(DATE, -1), "18:00");

  it("goes out when a mail server that said nothing talks again", async () => {
    at(EVENING);
    const { email } = await confirmedFor(strict, DATE, "17:30");
    smtp.mode = "silent";
    await everyQuarter();
    expect(smtp.mails).toEqual([]);

    smtp.mode = "accept";
    await cronFor(3);
    expect(smtp.mailsTo(email).map((m) => m.subject)).toEqual([expect.stringMatching(/^Erinnerung: Reservierung morgen – /)]);
    pass(15 * MINUTE);
    await everyQuarter();
    expect(smtp.mailsTo(email)).toHaveLength(1);
  }, 60_000);

  it("reaches every guest when the process dies right after the mail server took the first one", async () => {
    at(EVENING);
    const due = await Promise.all(["17:00", "17:15", "17:30", "17:45", "16:00", "16:15"].map((t) => confirmedFor(strict, DATE, t)));

    const child = spawn(
      process.execPath,
      ["--import", "tsx", "tests/helpers/reminder-run.ts", EVENING.toISOString()],
      { cwd: WEB_DIR, env: process.env, stdio: "ignore" },
    );
    const dead = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    // The mail is taken; the process never hears the "250".
    smtp.onAccept = () => {
      child.kill("SIGKILL");
      return false;
    };
    await dead;
    smtp.onAccept = null;
    expect(smtp.mails.length).toBeGreaterThanOrEqual(1);

    // The next runs, once the claims of the dead process have run out.
    await cronFor(8);
    pass(7 * MINUTE);
    await everyQuarter();
    for (const { email } of due) {
      const mails = smtp.mailsTo(email);
      expect(mails.length, email).toBeGreaterThanOrEqual(1);
      // A copy can be recognised as one: the same Message-ID.
      expect(new Set(mails.map((m) => m.messageId)).size).toBe(1);
    }
    // Only what was on its way in that moment went out twice, and nothing goes out again.
    const total = smtp.mails.length;
    expect(total).toBeLessThanOrEqual(due.length + 4);
    await cronFor(8);
    pass(15 * MINUTE);
    await everyQuarter();
    expect(smtp.mails).toHaveLength(total);
  }, 60_000);

  it("goes out once when two cron runs meet", async () => {
    at(EVENING);
    const due = await Promise.all(["15:00", "15:15", "15:30"].map((t) => confirmedFor(strict, DATE, t)));
    await Promise.all([everyQuarter(), everyQuarter(), everyMinute(), everyMinute()]);
    for (const { email } of due) expect(smtp.mailsTo(email)).toHaveLength(1);
  });

  it("comes again for the new time when the reservation moved after it was sent", async () => {
    at(EVENING);
    const { id, email } = await confirmedFor(strict, DATE, "14:00");
    await everyQuarter();
    expect(smtp.mailsTo(email)).toHaveLength(1);

    // Moved by a week. Nothing before the evening ahead of the new day, then one more.
    const later = addDaysStr(DATE, 7);
    await db.update(schema.reservations).set({ date: later, time: "13:00" }).where(eq(schema.reservations.id, id));
    pass(HOUR);
    await everyQuarter();
    expect(smtp.mailsTo(email)).toHaveLength(1);
    at(zonedDateTime(addDaysStr(later, -1), "13:05"));
    await everyQuarter();
    expect(smtp.mailsTo(email)).toHaveLength(2);
    await everyQuarter();
    expect(smtp.mailsTo(email)).toHaveLength(2);
  });

  it("is not sent for next week when staff move the reservation while the cron is at it", async () => {
    at(EVENING);
    const { id, email } = await confirmedFor(strict, DATE, "12:00");
    const later = addDaysStr(DATE, 7);
    let run!: Promise<void>;
    await db.transaction(async (tx) => {
      // Moved, not committed yet: the cron still selects the old day.
      await tx.update(schema.reservations).set({ date: later, reminderSentAt: null }).where(eq(schema.reservations.id, id));
      run = everyQuarter();
      // It has selected the row and waits for it.
      await expect
        .poll(async () => (await sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length, { timeout: 5000 })
        .toBeGreaterThan(0);
    });
    await run;
    await cronFor(2);
    expect(smtp.mailsTo(email)).toEqual([]);
    expect((await reservation(id)).reminderSentAt).toBeNull();

    at(zonedDateTime(addDaysStr(later, -1), "12:05"));
    await everyQuarter();
    expect(smtp.mailsTo(email)).toHaveLength(1);
  });

  it("still comes when the reservation was moved away and back before it was sent", async () => {
    at(EVENING);
    await smtp.close();
    const { id, email } = await confirmedFor(strict, DATE, "11:00");
    const move = (time: string) =>
      db.update(schema.reservations).set({ time, reminderSentAt: null }).where(eq(schema.reservations.id, id));
    await everyQuarter();
    await move("23:00");
    await cronFor(3); // dropped: it is not about 11:00 any more
    await move("11:00");
    await smtp.open();
    pass(15 * MINUTE);
    await everyQuarter();
    await cronFor(3);
    expect(smtp.mailsTo(email)).toHaveLength(1);
  });
});
