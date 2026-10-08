/**
 * The seeded world has to look like a restaurant a moment into its day:
 * a party that is seated sits at a table that is occupied, and the words on
 * the floor plan do not lie across the tables. Both were wrong (seated
 * reservations at "free" tables, labels with a font size of 12 plan units).
 * The world is built in memory, without a database.
 */
import { describe, expect, it } from "vitest";
import { getTableDims } from "@/components/admin/floor-plan/table-dims";
import { labelHalfSize } from "@/components/admin/floor-plan/geometry";
import { migrateFloorPlanElements } from "@/lib/floor-plan-migrate";
import { userRoleEnum } from "@/lib/db/schema";
import { buildWorld } from "@/lib/db/seed/build";
import { emptyManifest, emptyRows, type Ctx } from "@/lib/db/seed/context";
import { createClock } from "@/lib/db/seed/util";
import type { Table } from "@/lib/types";

function world(now: string): Ctx {
  const ctx: Ctx = {
    clock: createClock(new Date(now)),
    rows: emptyRows(),
    manifest: emptyManifest(),
    availableRoles: new Set<string>(userRoleEnum.enumValues),
    staffPasswordHash: "staff-hash",
    guestPasswordHash: "guest-hash",
    unusablePasswordHash: "unusable-hash",
  };
  buildWorld(ctx);
  return ctx;
}

// Berlin times on 8 October 2026 (CEST): the night the audit ran, lunch, the
// evening rush and shortly before midnight.
const MOMENTS = {
  "03:25": "2026-10-08T01:25:00Z",
  "13:10": "2026-10-08T11:10:00Z",
  "19:40": "2026-10-08T17:40:00Z",
  "23:50": "2026-10-08T21:50:00Z",
};

describe("seed: tables and seated reservations agree", () => {
  for (const [label, now] of Object.entries(MOMENTS)) {
    it(`at ${label}`, () => {
      const { rows } = world(now);
      const tableById = new Map(rows.tables.map((t) => [t.id, t]));
      const seatedTables = new Set<string>();
      const seated = rows.reservations.filter((r) => r.status === "seated");
      expect(seated.length).toBeGreaterThan(0);

      for (const r of seated) {
        const ids = new Set([...(r.tableId ? [r.tableId] : []), ...((r.combinedTableIds as string[] | null) ?? [])]);
        for (const id of ids) {
          seatedTables.add(id);
          const table = tableById.get(id)!;
          expect(table, `table of reservation ${r.id}`).toBeDefined();
          // A table in maintenance is never seated in the seed, but if it were
          // it would keep its status.
          if (table.status !== "maintenance") {
            expect(table.status, `${table.name} with a party seated on ${r.date} at ${r.time}`).toBe("occupied");
          }
        }
      }

      // And the other way round: nothing is occupied without a party.
      for (const t of rows.tables) {
        if (t.status === "occupied") expect(seatedTables.has(t.id ?? ""), `${t.name} is occupied`).toBe(true);
      }
    });
  }

  it("keeps yesterday's party that was never closed at an occupied table", () => {
    const { rows, clock } = world(MOMENTS["13:10"]);
    const stale = rows.reservations.filter((r) => r.status === "seated" && r.date < clock.today);
    expect(stale.length).toBe(1);
    expect(rows.tables.find((t) => t.id === stale[0].tableId)?.status).toBe("occupied");
  });
});

describe("seed: labels on the floor plan", () => {
  const { rows } = world(MOMENTS["13:10"]);
  const plans = rows.restaurants
    .map((r) => ({
      name: r.slug,
      labels: migrateFloorPlanElements(r.floorPlanElements as unknown[]).filter((e) => e.type === "label"),
      tables: rows.tables.filter((t) => t.restaurantId === r.id && t.posX != null && t.posY != null),
    }))
    .filter((p) => p.labels.length > 0);

  it("exist in at least one restaurant", () => {
    expect(plans.map((p) => p.name)).toContain("alte-muehle");
  });

  it("do not cover a table", () => {
    for (const plan of plans) {
      for (const label of plan.labels) {
        if (label.type !== "label") continue;
        const half = labelHalfSize(label);
        for (const t of plan.tables) {
          const { w, h } = getTableDims(t as unknown as Table);
          const apart =
            label.x + half.w <= t.posX! ||
            label.x - half.w >= t.posX! + w ||
            label.y + half.h <= t.posY! ||
            label.y - half.h >= t.posY! + h;
          expect(apart, `${plan.name}: "${label.text}" lies on ${t.name}`).toBe(true);
        }
      }
    }
  });

  it("are no larger than a table is deep", () => {
    for (const plan of plans) {
      for (const label of plan.labels) {
        if (label.type !== "label") continue;
        // Plan units: the smallest table is 5 deep.
        expect(label.fontSize ?? 2.6, `${plan.name}: "${label.text}"`).toBeLessThanOrEqual(4);
      }
    }
  });
});

describe("seed: walk-ins", () => {
  it("share one guest row per restaurant, with an address that receives no mail", () => {
    const { rows } = world(MOMENTS["19:40"]);
    const guestById = new Map(rows.guests.map((g) => [g.id, g]));
    const walkIns = rows.reservations.filter((r) => r.source === "walkin");
    expect(walkIns.length).toBeGreaterThan(50);

    const guestPerRestaurant = new Map<string, Set<string>>();
    for (const r of walkIns) {
      const guest = guestById.get(r.guestId)!;
      expect(guest.email).toBe("walk-in@platzeo.invalid");
      expect(guest.restaurantId).toBe(r.restaurantId);
      const ids = guestPerRestaurant.get(r.restaurantId) ?? new Set<string>();
      ids.add(r.guestId);
      guestPerRestaurant.set(r.restaurantId, ids);
    }
    for (const [restaurant, ids] of guestPerRestaurant) expect(ids.size, restaurant).toBe(1);

    // None of the made-up addresses the walk-in dialog once wrote.
    expect(rows.guests.filter((g) => g.email.endsWith("@walkin.platzeo.de"))).toEqual([]);
  });
});
