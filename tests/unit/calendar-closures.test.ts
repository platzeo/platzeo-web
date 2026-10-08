import { describe, expect, it } from "vitest";
import {
  closedLabel,
  closureOn,
  closureReason,
  closureSentence,
  closuresInRange,
  type CalendarClosure,
} from "@/lib/calendar-closures";

const outing: CalendarClosure = { id: "a", startDate: "2026-10-20", endDate: "2026-10-20", note: "Betriebsausflug" };
const holiday: CalendarClosure = { id: "b", startDate: "2026-12-24", endDate: "2026-12-26", note: null };

describe("closureOn", () => {
  it("finds the entry that covers a day, first and last day included", () => {
    expect(closureOn([outing, holiday], "2026-10-20")).toBe(outing);
    expect(closureOn([outing, holiday], "2026-12-24")).toBe(holiday);
    expect(closureOn([outing, holiday], "2026-12-25")).toBe(holiday);
    expect(closureOn([outing, holiday], "2026-12-26")).toBe(holiday);
  });

  it("returns null on an ordinary day", () => {
    expect(closureOn([outing, holiday], "2026-10-19")).toBeNull();
    expect(closureOn([outing, holiday], "2026-10-21")).toBeNull();
    expect(closureOn([outing, holiday], "2026-12-27")).toBeNull();
    expect(closureOn([], "2026-10-20")).toBeNull();
  });

  it("prefers the entry with a reason where two cover the same day", () => {
    const plain = { startDate: "2026-12-20", endDate: "2026-12-31" };
    const named = { startDate: "2026-12-24", endDate: "2026-12-24", note: "Heiligabend" };
    expect(closureOn([plain, named], "2026-12-24")).toBe(named);
    expect(closureOn([named, plain], "2026-12-24")).toBe(named);
    expect(closureOn([plain, named], "2026-12-23")).toBe(plain);
  });
});

describe("closureReason and closedLabel", () => {
  it("treats a missing, empty or blank note as no reason", () => {
    expect(closureReason(null)).toBe("");
    expect(closureReason({ note: null })).toBe("");
    expect(closureReason({ note: "   " })).toBe("");
    expect(closureReason({ note: " Betriebsferien " })).toBe("Betriebsferien");
  });

  it("says Geschlossen, with the reason when there is one", () => {
    expect(closedLabel(null)).toBe("Geschlossen");
    expect(closedLabel("")).toBe("Geschlossen");
    expect(closedLabel("Betriebsferien")).toBe("Geschlossen: Betriebsferien");
  });
});

describe("closuresInRange", () => {
  it("keeps the entries that touch the range, earliest first", () => {
    const longOne = { startDate: "2026-10-01", endDate: "2026-11-15", note: "Umbau" };
    expect(closuresInRange([holiday, outing, longOne], "2026-10-19", "2026-10-25")).toEqual([longOne, outing]);
    expect(closuresInRange([holiday, outing], "2026-12-26", "2026-12-31")).toEqual([holiday]);
    expect(closuresInRange([holiday, outing], "2026-11-01", "2026-11-30")).toEqual([]);
  });

  it("does not reorder the list it was given", () => {
    const list = [holiday, outing];
    closuresInRange(list, "2026-01-01", "2026-12-31");
    expect(list).toEqual([holiday, outing]);
  });
});

describe("closureSentence", () => {
  it("names one day or a range, and the reason", () => {
    expect(closureSentence(outing)).toBe("Geschlossen am 20.10.: Betriebsausflug");
    expect(closureSentence(holiday)).toBe("Geschlossen vom 24.12. bis 26.12.");
    expect(closureSentence({ startDate: "2027-01-01", endDate: "2027-01-06", note: "Betriebsferien" })).toBe(
      "Geschlossen vom 1.1. bis 6.1.: Betriebsferien",
    );
  });
});
