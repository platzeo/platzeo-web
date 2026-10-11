/**
 * S3CD-02: the admin store dropped seatedAt and completedAt of a
 * reservation, so the plan's timer, "seit … Uhr" on the card and the panel
 * counted from the reserved time while the server's refusals named when the
 * party really sat down.
 */
import { describe, expect, it } from "vitest";
import { mapApiReservation } from "@/lib/store";
import { seatedMoment } from "@/lib/seated-now";

type Row = Parameters<typeof mapApiReservation>[0];

const row = (extra: Partial<Row>): Row =>
  ({
    id: "r1",
    restaurantId: "x",
    guestId: "g1",
    guest: { id: "g1", firstName: "Greta", lastName: "Gestern" },
    date: "2026-10-11",
    time: "23:45:00",
    partySize: 2,
    durationMinutes: 150,
    tableId: null,
    table: null,
    combinedTableIds: [],
    status: "seated",
    source: "phone",
    createdAt: "2026-10-01T10:00:00.000Z",
    updatedAt: "2026-10-11T22:05:00.000Z",
    ...extra,
  }) as unknown as Row;

describe("a reservation in the admin store", () => {
  it("keeps when the party sat down and left", () => {
    const r = mapApiReservation(
      row({ seatedAt: "2026-10-11T22:05:00.000Z", completedAt: "2026-10-12T00:10:00.000Z" } as unknown as Partial<Row>),
    );
    expect(r.seatedAt).toBe("2026-10-11T22:05:00.000Z");
    expect(r.completedAt).toBe("2026-10-12T00:10:00.000Z");
    // 00:05 in Berlin on the 12th, not the reserved 23:45 of the 11th.
    expect(seatedMoment(r, "Europe/Berlin")).toEqual({ date: "2026-10-12", time: "00:05" });
  });

  it("falls back to the reserved time where nothing was recorded", () => {
    const r = mapApiReservation(row({}));
    expect(r.seatedAt).toBeNull();
    expect(seatedMoment(r, "Europe/Berlin")).toEqual({ date: "2026-10-11", time: "23:45" });
  });
});
