/**
 * More places that meant the restaurant's day and used another one:
 * - the floor status of resources ("reserved" when a booking starts later
 *   today) ended "today" at the midnight of the server's zone,
 * - the note written when a loyalty card is deleted carried the UTC date,
 * - the day plan took its day from the real clock even when asked about
 *   another instant.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = await vi.hoisted(async () => (await import("../helpers/fake-db")).fakeDb());

vi.mock("@/lib/db", () => ({ db: fake.db }));
vi.mock("@/lib/permissions/authorize", () => ({
  authorize: async () => ({ restaurantId: "restaurant-1", can: () => true }),
  notFound: (message: string) => Response.json({ error: message }, { status: 404 }),
}));
vi.mock("@/lib/loyalty/apns", () => ({ markCardUpdatedAndNotify: async () => {} }));

import { GET as resources } from "@/app/api/admin/resources/route";
import { DELETE as deleteCard } from "@/app/api/admin/loyalty/cards/[id]/route";
import { dayPlanWindowAt } from "@/lib/permissions/day-plan";

const utc = (iso: string) => new Date(`${iso}Z`);

const PROCESS_ZONES = ["UTC", "Europe/Berlin", "America/Los_Angeles", "Pacific/Auckland"];

async function inProcessTz<T>(tz: string, fn: () => Promise<T> | T): Promise<T> {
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
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GET /api/admin/resources: floor status", () => {
  const lane = { id: "lane", name: "Kegelbahn", isActive: true, quantity: 1 };

  /** Floor status of one resource with one booking, `now` and the booking given in UTC. */
  async function statusAt(now: string, startsAt: string, endsAt: string) {
    vi.setSystemTime(utc(now));
    fake.reset();
    fake.answer([lane], [{ resourceId: "lane", startsAt: utc(startsAt), endsAt: utc(endsAt) }]);
    const body = await (await resources()).json();
    return body[0].floorStatus as string;
  }

  it("shows a booking this evening as reserved at 00:30 in summer", async () => {
    // 8 October 00:30 in Berlin; the booking is at 18:00 the same day. The
    // UTC day ends at 01:59 Berlin time, so until then "today" was too short.
    expect(await statusAt("2026-10-07T22:30:00", "2026-10-08T16:00:00", "2026-10-08T18:00:00")).toBe("reserved");
  });

  it("shows a booking this evening as reserved at 00:30 in winter", async () => {
    expect(await statusAt("2026-01-15T23:30:00", "2026-01-16T18:00:00", "2026-01-16T20:00:00")).toBe("reserved");
  });

  it("counts a booking shortly after the coming midnight as this evening, one in the morning not (AR-09)", async () => {
    // 22:00 on 7 October; the booking starts at 00:15 on the 8th: an activity
    // open from 17:00 to 01:00 is booked like that for this evening.
    expect(await statusAt("2026-10-07T20:00:00", "2026-10-07T22:15:00", "2026-10-07T23:15:00")).toBe("reserved");
    expect(await statusAt("2026-10-07T20:00:00", "2026-10-07T21:59:59", "2026-10-07T23:00:00")).toBe("reserved");
    // 05:59 on the 8th still belongs to the night, 06:00 is tomorrow.
    expect(await statusAt("2026-10-07T20:00:00", "2026-10-08T03:59:00", "2026-10-08T05:00:00")).toBe("reserved");
    expect(await statusAt("2026-10-07T20:00:00", "2026-10-08T04:00:00", "2026-10-08T05:00:00")).toBe("free");
  });

  it("keeps a running booking occupied across midnight", async () => {
    expect(await statusAt("2026-10-07T22:30:00", "2026-10-07T21:00:00", "2026-10-07T23:00:00")).toBe("occupied");
  });

  it("knows that 29 March has 23 hours", async () => {
    // 00:30 on 29 March (UTC+1). The day ends at 22:00 UTC.
    expect(await statusAt("2026-03-28T23:30:00", "2026-03-29T21:30:00", "2026-03-29T22:30:00")).toBe("reserved");
    // 30 March 06:15 (UTC+2) is the next morning.
    expect(await statusAt("2026-03-28T23:30:00", "2026-03-30T04:15:00", "2026-03-30T05:15:00")).toBe("free");
  });

  it("knows that 25 October has 25 hours", async () => {
    // 00:30 on 25 October (UTC+2). The day ends at 23:00 UTC, 24.5 hours later.
    expect(await statusAt("2026-10-24T22:30:00", "2026-10-25T22:30:00", "2026-10-25T23:30:00")).toBe("reserved");
    // 26 October 06:00 (UTC+1) is the next morning.
    expect(await statusAt("2026-10-24T22:30:00", "2026-10-26T05:00:00", "2026-10-26T06:00:00")).toBe("free");
  });

  it("does not depend on the zone the server runs in", async () => {
    for (const tz of PROCESS_ZONES) {
      const status = await inProcessTz(tz, () =>
        statusAt("2026-10-07T22:30:00", "2026-10-08T16:00:00", "2026-10-08T18:00:00"),
      );
      expect(status, tz).toBe("reserved");
      const tomorrow = await inProcessTz(tz, () =>
        statusAt("2026-10-07T20:00:00", "2026-10-08T04:15:00", "2026-10-08T05:15:00"),
      );
      expect(tomorrow, tz).toBe("free");
    }
  });
});

describe("DELETE /api/admin/loyalty/cards/[id]: the note", () => {
  async function noteAt(now: string, existing: string | null = null) {
    vi.setSystemTime(utc(now));
    fake.reset();
    // A real uuid: the route answers 404 for anything else before it asks the database.
    const cardId = "4744b97d-b1b4-5339-a278-ac780c673ffd";
    fake.answer([{ card: { id: cardId, adminNotes: existing }, program: { id: "program-1" } }]);
    const res = await deleteCard(new Request(`http://localhost/api/admin/loyalty/cards/${cardId}`, { method: "DELETE" }), {
      params: Promise.resolve({ id: cardId }),
    });
    expect(res.status).toBe(200);
    return (fake.calls("set")[0].args[0] as { adminNotes: string }).adminNotes;
  }

  it("is dated with the restaurant's day shortly after midnight", async () => {
    expect(await noteAt("2026-10-07T22:30:00")).toBe("[2026-10-08] Karte gesperrt");
    expect(await noteAt("2026-01-15T23:30:00")).toBe("[2026-01-16] Karte gesperrt");
    expect(await noteAt("2025-12-31T23:30:00")).toBe("[2026-01-01] Karte gesperrt");
  });

  it("is still dated with the old day just before midnight", async () => {
    expect(await noteAt("2026-10-07T21:59:59")).toBe("[2026-10-07] Karte gesperrt");
  });

  it("is right at both clock changes", async () => {
    expect(await noteAt("2026-03-28T23:30:00")).toBe("[2026-03-29] Karte gesperrt");
    expect(await noteAt("2026-03-29T22:00:00")).toBe("[2026-03-30] Karte gesperrt");
    expect(await noteAt("2026-10-24T22:00:00")).toBe("[2026-10-25] Karte gesperrt");
    expect(await noteAt("2026-10-25T22:30:00")).toBe("[2026-10-25] Karte gesperrt");
  });

  it("is appended to the notes that are already there", async () => {
    expect(await noteAt("2026-10-07T22:30:00", "Stammgast")).toBe("Stammgast\n[2026-10-08] Karte gesperrt");
  });
});

describe("dayPlanWindowAt", () => {
  beforeEach(() => {
    // The real clock is somewhere else entirely: the window must come from
    // the instant that is passed in.
    vi.setSystemTime(utc("2030-05-05T12:00:00"));
  });

  it("is today and yesterday shortly after midnight", () => {
    expect(dayPlanWindowAt(utc("2026-10-07T22:30:00"))).toEqual({ from: "2026-10-07", to: "2026-10-08" });
    expect(dayPlanWindowAt(utc("2026-01-15T23:30:00"))).toEqual({ from: "2026-01-15", to: "2026-01-16" });
  });

  it("is still only the old day just before midnight", () => {
    expect(dayPlanWindowAt(utc("2026-10-07T21:59:59"))).toEqual({ from: "2026-10-07", to: "2026-10-07" });
  });

  it("drops yesterday at 06:00 restaurant time", () => {
    expect(dayPlanWindowAt(utc("2026-10-08T03:59:59"))).toEqual({ from: "2026-10-07", to: "2026-10-08" });
    expect(dayPlanWindowAt(utc("2026-10-08T04:00:00"))).toEqual({ from: "2026-10-08", to: "2026-10-08" });
    expect(dayPlanWindowAt(utc("2026-01-16T04:59:59"))).toEqual({ from: "2026-01-15", to: "2026-01-16" });
    expect(dayPlanWindowAt(utc("2026-01-16T05:00:00"))).toEqual({ from: "2026-01-16", to: "2026-01-16" });
  });

  it("is right on the nights the clocks change", () => {
    // 29 March: 00:30 is UTC+1, 05:59 and 06:00 are already UTC+2.
    expect(dayPlanWindowAt(utc("2026-03-28T23:30:00"))).toEqual({ from: "2026-03-28", to: "2026-03-29" });
    expect(dayPlanWindowAt(utc("2026-03-29T03:59:59"))).toEqual({ from: "2026-03-28", to: "2026-03-29" });
    expect(dayPlanWindowAt(utc("2026-03-29T04:00:00"))).toEqual({ from: "2026-03-29", to: "2026-03-29" });
    // 25 October: 00:30 is UTC+2, 05:59 and 06:00 are already UTC+1.
    expect(dayPlanWindowAt(utc("2026-10-24T22:30:00"))).toEqual({ from: "2026-10-24", to: "2026-10-25" });
    expect(dayPlanWindowAt(utc("2026-10-25T04:59:59"))).toEqual({ from: "2026-10-24", to: "2026-10-25" });
    expect(dayPlanWindowAt(utc("2026-10-25T05:00:00"))).toEqual({ from: "2026-10-25", to: "2026-10-25" });
  });

  it("uses the clock when no instant is given, in any process zone", async () => {
    vi.setSystemTime(utc("2026-10-07T22:30:00"));
    for (const tz of PROCESS_ZONES) {
      expect(await inProcessTz(tz, () => dayPlanWindowAt()), tz).toEqual({ from: "2026-10-07", to: "2026-10-08" });
    }
  });
});
