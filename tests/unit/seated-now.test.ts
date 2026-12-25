/**
 * A service that runs past midnight (finding S2VP-02): a party that is
 * seated stays "here now" until its visit is completed, whatever the date.
 *
 * "Today" is the restaurant's calendar day and stays that (see
 * admin-today.test.ts); what must not happen is that the guests of the
 * evening disappear from the screens at 00:00 because their reservation is
 * dated yesterday. Checked at 23:50, 00:14 and 06:10 Berlin time, in summer
 * and in winter: first the pure helpers the web admin calculates with, then
 * the routes the staff app and the admin read, against a recording fake of
 * the database with the clock moved by fake timers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  minutesSince,
  overtimeMinutes,
  seatedNow,
  seatedSinceLabel,
  splitDayList,
} from "@/lib/seated-now";

const fake = await vi.hoisted(async () => (await import("../helpers/fake-db")).fakeDb());
const session = vi.hoisted(() => ({ permissions: new Set<string>() }));

vi.mock("@/lib/db", () => ({ db: fake.db }));
vi.mock("@/lib/permissions/authorize", () => ({
  authorize: async () => ({
    restaurantId: "restaurant-1",
    can: (permission: string) => session.permissions.has(permission),
  }),
  notFound: (error: string) => Response.json({ error, code: "NOT_FOUND" }, { status: 404 }),
}));

import { GET as dashboard } from "@/app/api/admin/dashboard/route";
import { GET as dayList } from "@/app/api/admin/reservations/route";
import { GET as single } from "@/app/api/admin/reservations/[id]/route";

const utc = (iso: string) => new Date(`${iso}Z`);

type Night = {
  season: string;
  /** The evening the party sat down, and the day after. */
  evening: string;
  morning: string;
  at2350: Date;
  at0014: Date;
  at0610: Date;
};

// Summer: Berlin is UTC+2, so 00:14 is 22:14 UTC of the day before.
// Winter: UTC+1, so 00:14 is 23:14 UTC of the day before.
const NIGHTS: Night[] = [
  {
    season: "summer",
    evening: "2026-07-10",
    morning: "2026-07-11",
    at2350: utc("2026-07-10T21:50:00"),
    at0014: utc("2026-07-10T22:14:00"),
    at0610: utc("2026-07-11T04:10:00"),
  },
  {
    season: "winter",
    evening: "2026-01-15",
    morning: "2026-01-16",
    at2350: utc("2026-01-15T22:50:00"),
    at0014: utc("2026-01-15T23:14:00"),
    at0610: utc("2026-01-16T05:10:00"),
  },
];

const party = (date: string, over: Record<string, unknown> = {}) => ({
  id: "party-1",
  date,
  time: "22:30",
  status: "seated",
  partySize: 3,
  durationMinutes: 90,
  ...over,
});

describe.each(NIGHTS)("the helpers on a $season night", ({ evening, morning, at2350, at0014, at0610 }) => {
  const seated = party(evening);
  const lunch = party(morning, { id: "lunch", time: "12:00", status: "confirmed" });
  const walkIn = party(morning, { id: "walk-in", time: "00:05" });
  const left = party(evening, { id: "left", time: "19:00", status: "completed" });

  it("23:50: the party is one of today's, seated for 80 minutes", () => {
    expect(splitDayList([seated, left], evening)).toEqual({ ofDay: [seated, left], stillSeated: [] });
    expect(seatedNow([seated, left], at2350)).toEqual([seated]);
    expect(seatedSinceLabel(seated, at2350)).toBe("22:30 Uhr");
    expect(minutesSince(seated, at2350)).toBe(80);
    expect(overtimeMinutes(seated, at2350)).toBe(0);
  });

  it("00:14: the day is new, the party is still here", () => {
    // What `?date=<morning>&include=seated` answers: the party of the evening
    // and the new day's rows, not the visits that ended.
    const answer = [seated, walkIn, lunch];
    expect(splitDayList(answer, morning)).toEqual({ ofDay: [walkIn, lunch], stillSeated: [seated] });
    expect(seatedNow(answer, at0014)).toEqual([seated, walkIn]);
    expect(seatedSinceLabel(seated, at0014)).toBe("gestern 22:30 Uhr");
    expect(seatedSinceLabel(walkIn, at0014)).toBe("00:05 Uhr");
    expect(minutesSince(seated, at0014)).toBe(104);
    expect(overtimeMinutes(seated, at0014)).toBe(14);
    expect(minutesSince(walkIn, at0014)).toBe(9);
  });

  it("06:10: nobody completed the visit, so the party is still listed", () => {
    expect(splitDayList([seated, lunch], morning).stillSeated).toEqual([seated]);
    expect(seatedNow([seated, lunch], at0610)).toEqual([seated]);
    expect(seatedSinceLabel(seated, at0610)).toBe("gestern 22:30 Uhr");
    expect(minutesSince(seated, at0610)).toBe(460);
    expect(overtimeMinutes(seated, at0610)).toBe(370);
  });

  it("a party nobody completed for days is named with its date", () => {
    const [y, m, d] = evening.split("-");
    const old = party(`${y}-${m}-${String(Number(d) - 2).padStart(2, "0")}`);
    expect(seatedNow([old, seated], at0610)).toEqual([old, seated]);
    expect(seatedSinceLabel(old, at0610)).toBe(`${String(Number(d) - 2).padStart(2, "0")}.${m}. 22:30 Uhr`);
  });

  it("only a seated party is carried over, and never one of a later day", () => {
    const tomorrow = party(morning, { id: "tomorrow" });
    expect(seatedNow([tomorrow, left], at2350)).toEqual([]);
    expect(splitDayList([tomorrow, left], evening)).toEqual({ ofDay: [left], stillSeated: [] });
    expect(overtimeMinutes(left, at0610)).toBe(0);
  });
});

describe("the helpers when the clocks change in the night", () => {
  it("counts real minutes over the hour that is skipped in March", () => {
    // Seated 23:00 CET on the 28th; 03:30 CEST on the 29th is 3.5 hours later, not 4.5.
    const seated = party("2026-03-28", { time: "23:00" });
    expect(minutesSince(seated, utc("2026-03-29T01:30:00"))).toBe(210);
    expect(seatedSinceLabel(seated, utc("2026-03-29T01:30:00"))).toBe("gestern 23:00 Uhr");
  });

  it("counts real minutes over the hour that comes twice in October", () => {
    // Seated 23:00 CEST on the 24th; 03:30 CET on the 25th is 5.5 hours later.
    const seated = party("2026-10-24", { time: "23:00" });
    expect(minutesSince(seated, utc("2026-10-25T02:30:00"))).toBe(330);
  });
});

beforeEach(() => {
  fake.reset();
  session.permissions = new Set(["reservations.read", "reservations.read_all", "guests.read"]);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe.each(NIGHTS)("the routes on a $season night", ({ evening, morning, at2350, at0014, at0610 }) => {
  async function listWhere(query: string) {
    fake.reset();
    fake.answer([]);
    const res = await dayList(new NextRequest(`http://localhost/api/admin/reservations${query}`));
    expect(res.status).toBe(200);
    return fake.wheres()[0];
  }

  const SEATED_OF_EARLIER_DAYS = `("reservations"."status" = $3 and "reservations"."date" < $4)`;

  it("GET reservations?date=<today>&include=seated adds the seated parties of earlier days", async () => {
    for (const [now, today] of [
      [at2350, evening],
      [at0014, morning],
      [at0610, morning],
    ] as const) {
      vi.setSystemTime(now);
      const where = await listWhere(`?date=${today}&include=seated`);
      expect(where.sql, today).toContain(`"reservations"."date" = $2 or ${SEATED_OF_EARLIER_DAYS}`);
      expect(where.params, today).toEqual(["restaurant-1", today, "seated", today]);
    }
  });

  it("leaves a day that is not today as it is, and the plain list as it always was", async () => {
    vi.setSystemTime(at0014);
    // A client that still asks for the evening gets the evening, where the party is anyway.
    for (const query of [`?date=${evening}&include=seated`, `?date=${morning}`, `?date=${evening}`]) {
      const where = await listWhere(query);
      expect(where.sql, query).not.toContain(`"reservations"."status"`);
      expect(where.params, query).toEqual(["restaurant-1", query.slice(6, 16)]);
    }
    // Before midnight the next day is not "today" yet.
    vi.setSystemTime(at2350);
    expect((await listWhere(`?date=${morning}&include=seated`)).params).toEqual(["restaurant-1", morning]);
  });

  it("GET dashboard counts everybody who is seated, at 00:14 and at 06:10 alike", async () => {
    for (const [now, today] of [
      [at2350, evening],
      [at0014, morning],
      [at0610, morning],
    ] as const) {
      vi.setSystemTime(now);
      fake.reset();
      fake.answer(
        [{ total: 46, seated: 0, totalCovers: 46 }],
        [{ total: 12, occupied: 2 }],
        [{ parties: 2, covers: 5, fromEarlierDays: 2 }],
        [{ n: 15 }],
      );
      const body = await (await dashboard()).json();
      expect(body.date).toBe(today);
      expect(body.inHouse).toEqual({ parties: 2, covers: 5, fromEarlierDays: 2 });
      expect(body.openRequests).toBe(15);
      const wheres = fake.wheres();
      // Today's figures are bound to the day, the people in the house are not.
      expect(wheres[0].params).toEqual(["restaurant-1", today]);
      expect(wheres[2].params).toEqual(["restaurant-1", "seated"]);
      expect(wheres[2].sql).not.toContain(`"date"`);
      // Open requests: pending, not for the guest's payment, from today on.
      expect(wheres[3].params).toEqual(["restaurant-1", "pending", "payment", today]);
    }
  });

  it("a role with the day plan can open a seated party of the evening at any hour, and nothing else after 06:00", async () => {
    session.permissions = new Set(["reservations.read"]);
    const open = async (status: string) => {
      fake.reset();
      fake.answer([
        {
          reservation: { id: "5b0f0c64-6f0f-4a5a-9d55-0c8d7c3d1a11", date: evening, time: "22:30", status },
          guest: { id: "guest-1", firstName: "Sophie", lastName: "Müller", email: "sophie@example.test" },
          table: null,
        },
      ]);
      const res = await single(new NextRequest("http://localhost/api/admin/reservations/x"), {
        params: Promise.resolve({ id: "5b0f0c64-6f0f-4a5a-9d55-0c8d7c3d1a11" }),
      });
      return res.status;
    };

    vi.setSystemTime(at2350);
    expect(await open("seated")).toBe(200);
    expect(await open("completed")).toBe(200);
    // Until 06:00 yesterday is part of the day plan anyway.
    vi.setSystemTime(at0014);
    expect(await open("seated")).toBe(200);
    expect(await open("completed")).toBe(200);
    // After 06:00 it is not: the visit that ended is yesterday's, the party
    // that still sits there is not.
    vi.setSystemTime(at0610);
    expect(await open("seated")).toBe(200);
    expect(await open("completed")).toBe(404);
  });
});
