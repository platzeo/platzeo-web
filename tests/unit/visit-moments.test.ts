/**
 * The moments of a visit kept since migration 0067 (AO2-07, S2SS-02,
 * AO2-03): which columns a status change writes, and that the screens read
 * them where they exist and fall back to what they did before where not.
 */
import { describe, expect, it } from "vitest";
import { createdMoments, statusMoments } from "@/lib/reservation-moments";
import { overtimeMinutes, seatedMoment, seatedSinceLabel } from "@/lib/seated-now";
import { visitSpan } from "@/lib/calendar-visits";

// 8 October 2026 in Berlin is two hours ahead of UTC.
const DAY = "2026-10-08";
const berlin = (time: string, date = DAY) => new Date(`${date}T${time}:00+02:00`);
const min = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};

describe("statusMoments", () => {
  const now = berlin("19:12");
  const earlier = berlin("18:05");

  it("seating records the moment and nothing else", () => {
    for (const from of ["pending", "confirmed", "no_show"]) {
      expect(statusMoments({ status: from }, "seated", now)).toEqual({ seatedAt: now, completedAt: null, declinedAt: null });
    }
  });

  it("completing keeps the seating and records the end", () => {
    expect(statusMoments({ status: "seated", seatedAt: earlier }, "completed", now)).toEqual({
      seatedAt: earlier,
      completedAt: now,
      declinedAt: null,
    });
  });

  it("a visit opened again keeps when the party sat down", () => {
    expect(statusMoments({ status: "completed", seatedAt: earlier }, "seated", now)).toMatchObject({
      seatedAt: earlier,
      completedAt: null,
    });
    // Seated before the column existed: from now on.
    expect(statusMoments({ status: "completed", seatedAt: null }, "seated", now)).toMatchObject({ seatedAt: now });
  });

  it("a party taken back from the table loses the moment", () => {
    expect(statusMoments({ status: "seated", seatedAt: earlier }, "confirmed", now)).toEqual({
      seatedAt: null,
      completedAt: null,
      declinedAt: null,
    });
  });

  it("only a request cancelled by the restaurant is declined, and reopening clears it", () => {
    expect(statusMoments({ status: "pending" }, "cancelled", now).declinedAt).toEqual(now);
    expect(statusMoments({ status: "confirmed" }, "cancelled", now).declinedAt).toBeNull();
    expect(statusMoments({ status: "cancelled" }, "pending", now).declinedAt).toBeNull();
  });

  it("no status change, no moment", () => {
    expect(statusMoments({ status: "seated", seatedAt: earlier }, "seated", now)).toEqual({});
  });

  it("a walk-in entered seated sits from now", () => {
    expect(createdMoments("seated", now)).toEqual({ seatedAt: now });
    expect(createdMoments("confirmed", now)).toEqual({});
  });
});

describe("since when a party sits (S2SS-02)", () => {
  const reserved = { date: DAY, time: "17:45", status: "seated", durationMinutes: 90 };

  it("names the moment it sat down, not the reserved time", () => {
    const party = { ...reserved, seatedAt: berlin("18:20").toISOString() };
    expect(seatedSinceLabel(party, berlin("19:00"))).toBe("18:20 Uhr");
    expect(seatedMoment(party)).toEqual({ date: DAY, time: "18:20" });
  });

  it("counts the overtime from when it sat down", () => {
    const party = { ...reserved, seatedAt: berlin("18:20").toISOString() };
    // 18:20 + 90 minutes = 19:50: at 20:00 ten minutes over, not 35.
    expect(overtimeMinutes(party, berlin("20:00"))).toBe(10);
  });

  it("a party of the evening before, seated after midnight, is today's", () => {
    const party = { ...reserved, date: DAY, time: "23:30", seatedAt: berlin("00:10", "2026-10-09") };
    expect(seatedSinceLabel(party, berlin("01:00", "2026-10-09"))).toBe("00:10 Uhr");
  });

  it("without the moment (seated before it was recorded) the reserved time stays", () => {
    expect(seatedSinceLabel({ ...reserved, seatedAt: null }, berlin("19:00"))).toBe("17:45 Uhr");
    expect(overtimeMinutes(reserved, berlin("20:00"))).toBe(45);
  });
});

describe("the end of a completed visit in the occupancy view (AO2-07)", () => {
  const visit = { id: "a", date: DAY, time: "10:00", durationMinutes: 90, status: "completed" };

  it("ends when it was completed, also when the row was edited later", () => {
    const span = visitSpan({ ...visit, completedAt: berlin("10:40").toISOString(), updatedAt: berlin("15:00").toISOString() });
    expect(span).toEqual({ start: min("10:00"), end: min("10:40"), actual: true });
  });

  it("falls back to the last change for a visit completed before the moment was kept", () => {
    const span = visitSpan({ ...visit, completedAt: null, updatedAt: berlin("10:40").toISOString() });
    expect(span).toEqual({ start: min("10:00"), end: min("10:40"), actual: true });
  });
});
