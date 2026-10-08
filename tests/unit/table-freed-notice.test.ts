/**
 * S2PP-1: the sentence after a table was set free by hand, from what the
 * table route says it closed. The list and the panel share it.
 */
import { describe, expect, it } from "vitest";
import { tableFreedNotice } from "@/lib/table-freed-notice";

const visit = (guestName: string) => ({ id: "r", guestName, time: "19:00", partySize: 2 });

describe("the notice after freeing a table", () => {
  it("says nothing when no visit was closed", () => {
    expect(tableFreedNotice("T3", [])).toBeNull();
  });

  it("names the guest of one visit", () => {
    expect(tableFreedNotice("T3", [visit("Anna Schmidt")])).toBe(
      "Tisch T3 ist frei. Der Besuch von Anna Schmidt wurde abgeschlossen.",
    );
  });

  it("does without a name where there is none", () => {
    expect(tableFreedNotice("T3", [visit(" ")])).toBe("Tisch T3 ist frei. Der Besuch dort wurde abgeschlossen.");
  });

  it("counts several visits", () => {
    expect(tableFreedNotice("T3", [visit("A"), visit("B")])).toBe("Tisch T3 ist frei. 2 Besuche wurden abgeschlossen.");
  });
});
