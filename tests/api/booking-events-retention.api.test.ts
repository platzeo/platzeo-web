/**
 * MF-02 (owner's decision 2026-10-12): the booking form's usage statistics
 * (booking_events) are deleted 13 months after they were written, by the
 * nightly prune job (GET /api/cron/events?job=prune).
 *
 * The job and the route run in this process against the test database, so
 * the test does not depend on the build of the test server.
 */
import { randomBytes } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db, resetDb, schema } from "../helpers/db";
import { TEST_DATABASE_URL, TEST_DB_NAME } from "../helpers/env";
import { CRON_SECRET } from "../helpers/events";
import { createBookableRestaurant } from "../helpers/fixtures";

if (new URL(TEST_DATABASE_URL).pathname !== `/${TEST_DB_NAME}`) {
  throw new Error("These tests may only run against the platzeo_test database.");
}

process.env.DATABASE_URL = TEST_DATABASE_URL;
process.env.CRON_SECRET = CRON_SECRET;
delete (globalThis as { dbClient?: unknown }).dbClient;
const appDb = await import("@/lib/db");
const retention = await import("@/lib/analytics/booking-events-retention");

afterAll(async () => {
  const pool = (appDb.db as unknown as { $client: { end(o?: { timeout: number }): Promise<void> } }).$client;
  delete (globalThis as { dbClient?: unknown }).dbClient;
  await pool.end({ timeout: 5 }).catch(() => undefined);
});

const NOW = new Date("2026-10-12T01:30:00.000Z");

function monthsBefore(now: Date, months: number, extraMs = 0): Date {
  const d = new Date(now.getTime());
  d.setUTCMonth(d.getUTCMonth() - months);
  return new Date(d.getTime() + extraMs);
}

async function event(restaurantId: string, createdAt: Date): Promise<string> {
  const [row] = await db
    .insert(schema.bookingEvents)
    .values({
      restaurantId,
      sessionId: randomBytes(12).toString("hex"),
      event: "view",
      userAgent: "Mozilla/5.0 (test)",
      referrer: "https://example.test/speisekarte",
      createdAt,
    })
    .returning({ id: schema.bookingEvents.id });
  return row.id;
}

async function left(ids: string[]): Promise<string[]> {
  const rows = await db
    .select({ id: schema.bookingEvents.id })
    .from(schema.bookingEvents)
    .where(inArray(schema.bookingEvents.id, ids));
  return rows.map((r) => r.id);
}

describe("booking form statistics after 13 months (MF-02)", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("is 13 months", () => {
    expect(retention.BOOKING_EVENTS_RETENTION_MONTHS).toBe(13);
    expect(retention.bookingEventsCutoff(NOW).toISOString()).toBe("2025-09-12T01:30:00.000Z");
  });

  it("deletes the events older than 13 months, of every restaurant, and keeps the rest", async () => {
    const a = (await createBookableRestaurant()).restaurant.id;
    const b = (await createBookableRestaurant()).restaurant.id;
    const old = [
      await event(a, monthsBefore(NOW, 13, -60_000)),
      await event(b, monthsBefore(NOW, 14)),
      await event(a, monthsBefore(NOW, 30)),
    ];
    const kept = [
      await event(a, monthsBefore(NOW, 13, 60_000)),
      await event(b, monthsBefore(NOW, 12)),
      await event(a, monthsBefore(NOW, 0, -3_600_000)),
    ];

    expect(await retention.pruneBookingEvents(NOW)).toBe(3);
    expect(await left(old)).toEqual([]);
    expect((await left(kept)).sort()).toEqual([...kept].sort());

    // A second run finds nothing more.
    expect(await retention.pruneBookingEvents(NOW)).toBe(0);
  });

  it("runs in the nightly prune job and reports the count", async () => {
    const a = (await createBookableRestaurant()).restaurant.id;
    const now = new Date();
    const old = await event(a, monthsBefore(now, 14));
    const fresh = await event(a, monthsBefore(now, 1));

    const { GET } = await import("@/app/api/cron/events/route");
    const res = await GET(
      new Request("http://localhost/api/cron/events?job=prune", { headers: { authorization: `Bearer ${CRON_SECRET}` } }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ job: "prune", bookingEvents: 1 });
    expect(await db.select().from(schema.bookingEvents).where(eq(schema.bookingEvents.id, old))).toEqual([]);
    expect(await left([fresh])).toEqual([fresh]);
  });
});
