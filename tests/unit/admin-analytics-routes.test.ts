/**
 * The three analytics handlers, called against a recording fake of the
 * database with the clock at 00:30 Berlin time. Checks what they ask the
 * database for and that the rows it returns land on the right day of the
 * series.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const fake = await vi.hoisted(async () => (await import("../helpers/fake-db")).fakeDb());

vi.mock("@/lib/db", () => ({ db: fake.db }));
vi.mock("@/lib/permissions/authorize", () => ({
  authorize: async () => ({ restaurantId: "restaurant-1", can: () => true }),
}));

import { GET as analytics } from "@/app/api/admin/analytics/route";
import { GET as funnel } from "@/app/api/admin/analytics/funnel/route";
import { GET as loyalty } from "@/app/api/admin/analytics/loyalty/route";
import { renderSql } from "../helpers/fake-db";
import type { SQL } from "drizzle-orm";

const utc = (iso: string) => new Date(`${iso}Z`);
const get = (path: string) => new NextRequest(`http://localhost${path}`);

/** Bound values as ISO strings where they are instants. */
const plain = (params: unknown[]) => params.map((p) => (p instanceof Date ? p.toISOString() : p));

const PROCESS_ZONES = ["UTC", "Europe/Berlin", "America/Los_Angeles", "Pacific/Auckland"];

async function inProcessTz<T>(tz: string, fn: () => Promise<T>): Promise<T> {
  const before = process.env.TZ;
  process.env.TZ = tz;
  try {
    return await fn();
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
}

beforeEach(() => {
  fake.reset();
  vi.useFakeTimers();
  // 8 October 2026, 00:30 in Berlin. The UTC date is still 7 October.
  vi.setSystemTime(utc("2026-10-07T22:30:00"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GET /api/admin/analytics", () => {
  const totals = [{ total: 2, booked: 2, cancelled: 0, noShow: 0, completed: 0, covers: 5, avgParty: 2.5 }];

  it("defaults to the 30 days that end on the restaurant's today", async () => {
    fake.answer(totals, [{ date: "2026-10-08", reservations: 2, covers: 5, cancelled: 0, noShow: 0 }]);
    const body = await (await analytics(get("/api/admin/analytics"))).json();

    expect(body.range).toEqual({ from: "2026-09-09", to: "2026-10-08" });
    expect(fake.wheres()[0].params).toEqual(["restaurant-1", "2026-09-09", "2026-10-08"]);
    expect(body.daily).toHaveLength(30);
    expect(body.daily[0].date).toBe("2026-09-09");
    // Reservations made for today are on the last day of the series.
    expect(body.daily.at(-1)).toEqual({ date: "2026-10-08", reservations: 2, covers: 5, cancelled: 0, noShow: 0 });
  });

  it("returns one entry per day of the range whatever zone the server runs in", async () => {
    // The series was built with local-time Date arithmetic and read back as
    // a UTC date: east of UTC every key was one day early.
    for (const tz of PROCESS_ZONES) {
      fake.reset();
      fake.answer(totals, [{ date: "2026-03-29", reservations: 1, covers: 2, cancelled: 0, noShow: 0 }]);
      const res = await inProcessTz(tz, () => analytics(get("/api/admin/analytics?from=2026-03-28&to=2026-03-30")));
      const body = await res.json();
      expect(body.daily.map((d: { date: string }) => d.date), tz).toEqual(["2026-03-28", "2026-03-29", "2026-03-30"]);
      expect(body.daily[1].reservations, tz).toBe(1);
    }
  });

  it("measures the lead time from the reservation's restaurant time", async () => {
    fake.answer(totals);
    await analytics(get("/api/admin/analytics"));
    const leadTime = fake
      .calls("select")
      .map((c) => c.args[0] as Record<string, SQL> | undefined)
      .find((fields) => fields && "avgHours" in fields);
    expect(renderSql(leadTime!.avgHours).sql).toContain(
      `(("reservations"."date" + "reservations"."time") at time zone 'Europe/Berlin') - "reservations"."created_at"`,
    );
  });
});

describe("GET /api/admin/analytics/funnel", () => {
  it("cuts the default range at Berlin midnight and groups by Berlin day", async () => {
    fake.answer(
      [{ event: "view", sessions: 4, events: 9 }],
      [{ date: "2026-10-08", sessions: 4, conversions: 1 }],
    );
    const body = await (await funnel(get("/api/admin/analytics/funnel"))).json();

    expect(body.range).toEqual({ from: "2026-09-09", to: "2026-10-08" });
    const where = fake.wheres()[0];
    expect(where.sql).toContain(`"booking_events"."created_at" >= $2`);
    expect(where.sql).toContain(`"booking_events"."created_at" < $3`);
    // 9 September 00:00 and 9 October 00:00 in Berlin (UTC+2).
    expect(plain(where.params)).toEqual(["restaurant-1", "2026-09-08T22:00:00.000Z", "2026-10-08T22:00:00.000Z"]);

    const daily = fake.calls("select").map((c) => c.args[0] as Record<string, SQL> | undefined)[1];
    expect(renderSql(daily!.date).sql).toBe(
      `to_char("booking_events"."created_at" at time zone 'Europe/Berlin', 'YYYY-MM-DD')`,
    );
    for (const method of ["groupBy", "orderBy"]) {
      const call = fake.calls(method).find((c) => c.query === 1);
      expect(renderSql(call!.args[0] as SQL).sql, method).toBe(renderSql(daily!.date).sql);
    }

    expect(body.daily).toHaveLength(30);
    expect(body.daily.at(-1)).toEqual({ date: "2026-10-08", sessions: 4, conversions: 1 });
  });

  it("uses winter time for a winter range and handles both clock changes", async () => {
    const bounds = async (query: string) => {
      fake.reset();
      await funnel(get(`/api/admin/analytics/funnel${query}`));
      return plain(fake.wheres()[0].params).slice(1);
    };
    expect(await bounds("?from=2026-01-16&to=2026-01-16")).toEqual([
      "2026-01-15T23:00:00.000Z",
      "2026-01-16T23:00:00.000Z",
    ]);
    // 29 March has 23 hours, 25 October has 25.
    expect(await bounds("?from=2026-03-29&to=2026-03-29")).toEqual([
      "2026-03-28T23:00:00.000Z",
      "2026-03-29T22:00:00.000Z",
    ]);
    expect(await bounds("?from=2026-10-25&to=2026-10-25")).toEqual([
      "2026-10-24T22:00:00.000Z",
      "2026-10-25T23:00:00.000Z",
    ]);
  });
});

describe("GET /api/admin/analytics/loyalty", () => {
  const program = [{ id: "program-1", mode: "stamps" }];

  it("cuts the default range at Berlin midnight and groups by Berlin day", async () => {
    fake.answer(
      program,
      [{ total: 1, active: 1, blocked: 0, expired: 0, totalPoints: 0, totalStamps: 3, totalRedeemed: 0 }],
      [{ count: 1 }],
      [{ type: "earn", count: 2, delta: 2 }],
      [{ date: "2026-10-08", earn: 2, redeem: 0, earnDelta: 2, redeemDelta: 0 }],
    );
    const body = await (await loyalty(get("/api/admin/analytics/loyalty"))).json();

    expect(body.range).toEqual({ from: "2026-09-09", to: "2026-10-08" });
    // Query 2: new cards in range. Query 3: transactions in range.
    const [, , newCards, transactions] = fake.wheres();
    expect(newCards.sql).toContain(`"loyalty_cards"."issued_at" < $3`);
    expect(plain(newCards.params)).toEqual(["program-1", "2026-09-08T22:00:00.000Z", "2026-10-08T22:00:00.000Z"]);
    expect(transactions.sql).toContain(`"loyalty_transactions"."created_at" < $3`);
    expect(plain(transactions.params)).toEqual(["program-1", "2026-09-08T22:00:00.000Z", "2026-10-08T22:00:00.000Z"]);

    const daily = fake
      .calls("select")
      .map((c) => c.args[0] as Record<string, SQL> | undefined)
      .find((fields) => fields && "earnDelta" in fields);
    expect(renderSql(daily!.date).sql).toBe(
      `to_char("loyalty_transactions"."created_at" at time zone 'Europe/Berlin', 'YYYY-MM-DD')`,
    );

    expect(body.daily).toHaveLength(30);
    expect(body.daily.at(-1)).toEqual({ date: "2026-10-08", earn: 2, redeem: 0, earnDelta: 2, redeemDelta: 0 });
  });

  it("reports the restaurant's range even without a programme", async () => {
    fake.answer([]);
    const body = await (await loyalty(get("/api/admin/analytics/loyalty"))).json();
    expect(body).toEqual({ hasProgram: false, range: { from: "2026-09-09", to: "2026-10-08" } });
  });
});
