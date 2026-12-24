import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { isStale, type ReservationField } from "@/lib/reservation-revision";

/** Seen at revision 3; `changed` was changed by somebody else after it. */
const stale = (changed: ReservationField[], touched: ReservationField[], current = "confirmed", after = current) =>
  isStale(
    { status: current, fieldRevisions: { notes: 2, ...Object.fromEntries(changed.map((f) => [f, 4])) } },
    3,
    touched,
    after,
  );

describe("does a change meet somebody else's", () => {
  it("the same field does, another one does not", () => {
    expect(stale(["notes"], ["notes"])).toBe(true);
    expect(stale(["notes"], ["time"])).toBe(false);
    expect(stale(["time"], ["notes", "occasion"])).toBe(false);
    expect(stale([], ["notes"])).toBe(false);
  });

  it("day, time, length and tables are one slot", () => {
    expect(stale(["time"], ["tables"])).toBe(true);
    expect(stale(["tables"], ["date"])).toBe(true);
    expect(stale(["partySize"], ["tables"])).toBe(true);
    expect(stale(["partySize"], ["time"])).toBe(false);
  });

  it("a status button means the visit at the time on the screen", () => {
    expect(stale(["time"], ["status"], "confirmed", "no_show")).toBe(true);
    expect(stale(["tables"], ["status"], "confirmed", "no_show")).toBe(false);
    expect(stale(["tables"], ["status"], "confirmed", "seated")).toBe(true);
  });

  it("a visit somebody has cancelled is not moved unseen, one that was confirmed is", () => {
    expect(stale(["status"], ["time"], "cancelled")).toBe(true);
    expect(stale(["status"], ["time"], "confirmed")).toBe(false);
  });
});

describe("one way to change a reservation", () => {
  // The reminder job only marks which mails went out. Everything else goes
  // through lib/reservation-change.ts, which checks and locks.
  const ALLOWED = ["lib/reservation-change.ts", "lib/reminders.ts"];

  it("no other file writes to the table", () => {
    const root = resolve(__dirname, "../..");
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
      });
    const writing = ["app", "lib", "components"]
      .flatMap((dir) => files(join(root, dir)))
      .filter((path) => /\.update\(\s*(schema\.)?reservations\s*\)|update\s+"?reservations"?\s+set/i.test(readFileSync(path, "utf8")))
      .map((path) => relative(root, path).replaceAll("\\", "/"));
    expect(writing.filter((path) => !ALLOWED.includes(path))).toEqual([]);
    expect(writing).toContain("lib/reservation-change.ts");
  });
});
