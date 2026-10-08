import { describe, expect, it } from "vitest";
import { clockAt, minuteToTime, tableSpans, visitSpan, type Visit, type VisitSpan } from "@/lib/calendar-visits";

// 8 October 2026 in Berlin is two hours ahead of UTC.
const DAY = "2026-10-08";
const berlin = (time: string, date = DAY) => new Date(`${date}T${time}:00+02:00`).toISOString();
const min = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};

function visit(id: string, time: string, status: string, extra: Partial<Visit> = {}): Visit {
  return { id, date: DAY, time, durationMinutes: 90, status, ...extra };
}

/** Do two spans share more than a point in time? */
function overlap(a: VisitSpan, b: VisitSpan): boolean {
  return a.start < b.end && b.start < a.end;
}

describe("clockAt", () => {
  it("reads the restaurant's day and minute, not UTC's", () => {
    expect(clockAt(new Date("2026-10-08T21:59:00Z"))).toEqual({ date: "2026-10-08", minute: 23 * 60 + 59 });
    expect(clockAt(new Date("2026-10-08T22:30:00Z"))).toEqual({ date: "2026-10-09", minute: 30 });
  });
});

describe("visitSpan", () => {
  it("draws an expected reservation as planned", () => {
    for (const status of ["pending", "confirmed"]) {
      expect(visitSpan(visit("a", "19:00", status, { updatedAt: berlin("09:12") }))).toEqual({
        start: min("19:00"),
        end: min("20:30"),
        actual: false,
      });
    }
  });

  it("uses 90 minutes where no length is stored", () => {
    expect(visitSpan({ id: "a", date: DAY, time: "12:00", status: "confirmed" }).end).toBe(min("13:30"));
  });

  it("ends a completed visit when it was completed, earlier than planned", () => {
    const v = visit("a", "10:00", "completed", { updatedAt: berlin("10:40") });
    expect(visitSpan(v)).toEqual({ start: min("10:00"), end: min("10:40"), actual: true });
  });

  it("ends a completed visit when it was completed, later than planned", () => {
    const v = visit("a", "08:10", "completed", { durationMinutes: 60, updatedAt: berlin("10:40") });
    expect(visitSpan(v)).toEqual({ start: min("08:10"), end: min("10:40"), actual: true });
  });

  it("accepts a Date as well as the text the API sends", () => {
    const v = visit("a", "10:00", "completed", { updatedAt: new Date(berlin("10:40")) });
    expect(visitSpan(v).end).toBe(min("10:40"));
  });

  it("follows a visit past midnight when it was completed in the night", () => {
    const v = visit("a", "23:00", "completed", { updatedAt: berlin("00:40", "2026-10-09") });
    expect(visitSpan(v)).toEqual({ start: min("23:00"), end: 24 * 60 + 40, actual: true });
  });

  it("keeps the plan when the row was changed on another day", () => {
    const planned = { start: min("12:00"), end: min("13:30"), actual: false };
    // Edited the next morning, or the guest was anonymised weeks later.
    expect(visitSpan(visit("a", "12:00", "completed", { updatedAt: berlin("10:15", "2026-10-09") }))).toEqual(planned);
    expect(visitSpan(visit("a", "12:00", "completed", { updatedAt: berlin("03:00", "2026-11-20") }))).toEqual(planned);
    // Completed by mistake the day before.
    expect(visitSpan(visit("a", "12:00", "completed", { updatedAt: berlin("18:00", "2026-10-07") }))).toEqual(planned);
  });

  it("keeps the plan when the time of completion is missing or unreadable", () => {
    const planned = { start: min("12:00"), end: min("13:30"), actual: false };
    expect(visitSpan(visit("a", "12:00", "completed"))).toEqual(planned);
    expect(visitSpan(visit("a", "12:00", "completed", { updatedAt: null }))).toEqual(planned);
    expect(visitSpan(visit("a", "12:00", "completed", { updatedAt: "gestern" }))).toEqual(planned);
  });

  it("draws a visit that was over before its planned start as a short bar ending then", () => {
    // Booked for 19:00, came at half past six, left at ten to seven.
    const v = visit("a", "19:00", "completed", { updatedAt: berlin("18:50") });
    expect(visitSpan(v)).toEqual({ start: min("18:35"), end: min("18:50"), actual: true });
    // Never before the day starts.
    const night = visit("b", "09:00", "completed", { updatedAt: berlin("00:05") });
    expect(visitSpan(night)).toEqual({ start: 0, end: 5, actual: true });
  });

  it("gives a visit completed in the minute it began no length", () => {
    const v = visit("a", "10:40", "completed", { updatedAt: berlin("10:40") });
    expect(visitSpan(v)).toEqual({ start: min("10:40"), end: min("10:40"), actual: true });
  });

  it("draws a seated party as planned, also when it stays longer", () => {
    const v = visit("a", "19:00", "seated", { updatedAt: berlin("21:40") });
    expect(visitSpan(v)).toEqual({ start: min("19:00"), end: min("20:30"), actual: false });
  });
});

describe("tableSpans", () => {
  it("shows a table that was seated again as two bars next to each other", () => {
    // A walk-in sat from 10:00 to 10:40; the next one sat down at 10:40.
    const first = visit("a", "10:00", "completed", { updatedAt: berlin("10:40") });
    const second = visit("b", "10:40", "seated", { updatedAt: berlin("10:40") });
    const spans = tableSpans([second, first]);
    expect(spans.get("a")).toEqual({ start: min("10:00"), end: min("10:40"), actual: true });
    expect(spans.get("b")).toEqual({ start: min("10:40"), end: min("12:10"), actual: false });
    expect(overlap(spans.get("a")!, spans.get("b")!)).toBe(false);
  });

  it("ends a completed visit where the next party starts, whatever the row says", () => {
    // Completed at 12:10, but somebody added a note at 15:00, which moved updatedAt.
    const lunch = visit("a", "11:30", "completed", { updatedAt: berlin("15:00") });
    const next = visit("b", "12:15", "completed", { updatedAt: berlin("13:20") });
    const third = visit("c", "13:30", "seated");
    const spans = tableSpans([lunch, next, third]);
    expect(spans.get("a")).toMatchObject({ start: min("11:30"), end: min("12:15") });
    expect(spans.get("b")).toMatchObject({ start: min("12:15"), end: min("13:20") });
    expect(spans.get("c")).toMatchObject({ start: min("13:30"), end: min("15:00") });
  });

  it("ends a completed visit of unknown length where the next party starts", () => {
    const old = visit("a", "12:00", "completed", { durationMinutes: 120 });
    const next = visit("b", "13:00", "completed", { updatedAt: berlin("13:50") });
    const spans = tableSpans([old, next]);
    expect(spans.get("a")).toEqual({ start: min("12:00"), end: min("13:00"), actual: false });
  });

  it("never lets two visits that took place overlap on one table", () => {
    const visits = [
      visit("a", "11:30", "completed", { updatedAt: berlin("12:05") }),
      visit("b", "12:00", "completed", { updatedAt: berlin("12:50") }), // seated five minutes late
      visit("c", "12:45", "completed", { updatedAt: berlin("14:40"), durationMinutes: 60 }),
      visit("d", "14:00", "completed", { updatedAt: berlin("14:00") }),
      visit("e", "14:00", "completed", { updatedAt: berlin("17:00") }),
      visit("f", "19:00", "completed", { updatedAt: berlin("16:30") }), // came and left early
      visit("g", "16:45", "seated"),
    ];
    const spans = tableSpans(visits);
    const list = visits.map((v) => spans.get(v.id)!);
    for (let i = 0; i < list.length; i++) {
      expect(list[i].end, `visit ${visits[i].id} does not end before it starts`).toBeGreaterThanOrEqual(list[i].start);
      for (let j = i + 1; j < list.length; j++) {
        expect(overlap(list[i], list[j]), `${visits[i].id} and ${visits[j].id}`).toBe(false);
      }
    }
  });

  it("leaves expected reservations and seated parties as planned", () => {
    const seated = visit("a", "18:00", "seated");
    const waiting = visit("b", "19:00", "confirmed");
    const spans = tableSpans([seated, waiting]);
    expect(spans.get("a")).toEqual({ start: min("18:00"), end: min("19:30"), actual: false });
    expect(spans.get("b")).toEqual({ start: min("19:00"), end: min("20:30"), actual: false });
    // A completed visit is not cut by a reservation that has not begun.
    const done = visit("c", "18:00", "completed", { updatedAt: berlin("20:10") });
    const later = visit("d", "20:00", "confirmed");
    expect(tableSpans([done, later]).get("c")).toMatchObject({ end: min("20:10") });
  });

  it("looks at each day on its own", () => {
    const monday = visit("a", "12:00", "completed", { date: "2026-10-05" });
    const tuesday = visit("b", "11:00", "completed", { date: "2026-10-06" });
    const spans = tableSpans([monday, tuesday]);
    expect(spans.get("a")).toMatchObject({ start: min("12:00"), end: min("13:30") });
    expect(spans.get("b")).toMatchObject({ start: min("11:00"), end: min("12:30") });
  });
});

describe("minuteToTime", () => {
  it("writes a minute of the day as a time", () => {
    expect(minuteToTime(0)).toBe("00:00");
    expect(minuteToTime(10 * 60 + 5)).toBe("10:05");
    expect(minuteToTime(24 * 60 + 40)).toBe("00:40");
  });
});
