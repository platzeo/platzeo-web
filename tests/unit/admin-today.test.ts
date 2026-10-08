/**
 * "Today" on the dashboard and in the upcoming list is the restaurant's day
 * (Europe/Berlin). Both routes used the UTC date, which is still yesterday
 * between 00:00 and 01:00 (winter) or 02:00 (summer) Berlin time.
 *
 * The handlers run against a recording fake of the database; the clock is
 * moved with fake timers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const fake = await vi.hoisted(async () => (await import("../helpers/fake-db")).fakeDb());
const session = vi.hoisted(() => ({ permissions: new Set<string>() }));

vi.mock("@/lib/db", () => ({ db: fake.db }));
vi.mock("@/lib/permissions/authorize", () => ({
  authorize: async () => ({
    restaurantId: "restaurant-1",
    can: (permission: string) => session.permissions.has(permission),
  }),
}));

import { GET as dashboard } from "@/app/api/admin/dashboard/route";
import { GET as upcoming } from "@/app/api/admin/reservations/upcoming/route";

const utc = (iso: string) => new Date(`${iso}Z`);

// [instant, the day it is in Berlin, why this instant]
const INSTANTS: [string, string, string][] = [
  ["2026-10-07T21:59:59", "2026-10-07", "23:59 on a summer evening"],
  ["2026-10-07T22:30:00", "2026-10-08", "00:30 in summer: UTC still has the 7th"],
  ["2026-10-07T23:59:59", "2026-10-08", "01:59 in summer: last second of the old UTC day"],
  ["2026-10-08T00:00:00", "2026-10-08", "02:00 in summer: UTC catches up"],
  ["2026-01-15T22:59:59", "2026-01-15", "23:59 on a winter evening"],
  ["2026-01-15T23:30:00", "2026-01-16", "00:30 in winter: UTC still has the 15th"],
  ["2025-12-31T23:30:00", "2026-01-01", "00:30 on New Year's Day"],
  ["2026-03-28T23:30:00", "2026-03-29", "00:30 on the day clocks go forward"],
  ["2026-03-29T21:59:59", "2026-03-29", "23:59 on that day, now UTC+2"],
  ["2026-03-29T22:00:00", "2026-03-30", "midnight after the 23-hour day"],
  ["2026-10-24T22:00:00", "2026-10-25", "midnight on the day clocks go back"],
  ["2026-10-25T22:30:00", "2026-10-25", "23:30 on that day, now UTC+1"],
  ["2026-10-25T23:00:00", "2026-10-26", "midnight after the 25-hour day"],
];

const PROCESS_ZONES = ["UTC", "Europe/Berlin", "America/Los_Angeles", "Pacific/Auckland"];

/** Run `fn` with the process in another time zone, then restore it. */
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
  session.permissions = new Set(["reservations.read", "reservations.read_all", "guests.read"]);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GET /api/admin/dashboard", () => {
  async function dashboardDay() {
    fake.reset();
    fake.answer([{ total: 0 }], [{ total: 0 }]);
    const body = await (await dashboard()).json();
    // The reservation query is the first one; it is bound to the restaurant and the day.
    return { reported: body.date as string, queried: fake.wheres()[0].params };
  }

  it.each(INSTANTS)("at %sZ counts the reservations of %s (%s)", async (instant, day) => {
    vi.setSystemTime(utc(instant));
    const { reported, queried } = await dashboardDay();
    expect(reported).toBe(day);
    expect(queried).toEqual(["restaurant-1", day]);
  });

  it("does not depend on the zone the server runs in", async () => {
    vi.setSystemTime(utc("2026-10-07T22:30:00"));
    for (const tz of PROCESS_ZONES) {
      const { reported, queried } = await inProcessTz(tz, dashboardDay);
      expect(reported, tz).toBe("2026-10-08");
      expect(queried, tz).toEqual(["restaurant-1", "2026-10-08"]);
    }
  });
});

describe("GET /api/admin/reservations/upcoming", () => {
  async function upcomingQuery(query = "") {
    fake.reset();
    fake.answer([]);
    const res = await upcoming(new NextRequest(`http://localhost/api/admin/reservations/upcoming${query}`));
    expect(res.status).toBe(200);
    return fake.wheres()[0];
  }

  it.each(INSTANTS)("at %sZ starts after %s (%s)", async (instant, day) => {
    vi.setSystemTime(utc(instant));
    const after = await upcomingQuery();
    expect(after.sql).toContain(`"reservations"."date" > $2::date`);
    expect(after.params.slice(0, 2)).toEqual(["restaurant-1", day]);

    const from = await upcomingQuery("?includeToday=true");
    expect(from.sql).toContain(`"reservations"."date" >= $2::date`);
    expect(from.params.slice(0, 2)).toEqual(["restaurant-1", day]);
  });

  it("does not depend on the zone the server runs in", async () => {
    vi.setSystemTime(utc("2026-01-15T23:30:00"));
    for (const tz of PROCESS_ZONES) {
      const where = await inProcessTz(tz, () => upcomingQuery("?includeToday=true"));
      expect(where.params.slice(0, 2), tz).toEqual(["restaurant-1", "2026-01-16"]);
    }
  });

  it("agrees with the day plan of service and viewer shortly after midnight", async () => {
    // Without reservations.read_all the list is clamped to the day plan
    // (today, and until 06:00 also yesterday). Before the fix "today" here
    // was the UTC day, one day behind the day plan's own "today".
    session.permissions = new Set(["reservations.read"]);
    vi.setSystemTime(utc("2026-10-07T22:30:00"));
    const where = await upcomingQuery("?includeToday=true");
    // restaurant, today, day plan from (yesterday), day plan to (today)
    expect(where.params).toEqual(["restaurant-1", "2026-10-08", "2026-10-07", "2026-10-08"]);
  });
});
