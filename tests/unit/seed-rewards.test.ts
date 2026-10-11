/**
 * The seeded points programme of hafenkueche had two rewards called
 * "Dessert nach Wahl": the main reward (takes nothing) and a listed one
 * (takes 100). At the till they stood under each other and one looked like a
 * bug (S2SS-04). Every programme's rewards can be told apart by name.
 */
import { describe, expect, it } from "vitest";
import { userRoleEnum } from "@/lib/db/schema";
import { buildWorld } from "@/lib/db/seed/build";
import { emptyManifest, emptyRows, type Ctx } from "@/lib/db/seed/context";
import { createClock } from "@/lib/db/seed/util";

function world(): Ctx {
  const ctx: Ctx = {
    clock: createClock(new Date("2026-10-09T18:00:00Z")),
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

describe("seeded rewards (S2SS-04)", () => {
  it("gives every reward of the points programme its own name, the main reward included", () => {
    const { rows } = world();
    // The points programme of hafenkueche. The stamp programme of
    // alte-muehle mirrors its main reward in a row of the same name and
    // cost on purpose (the sign-up page leaves such a row out, V2G-307).
    const points = rows.loyaltyPrograms.filter((p) => p.mode === "points" && p.active);
    expect(points.length).toBeGreaterThan(0);
    for (const program of points) {
      const titles = [
        program.rewardTitle,
        ...rows.loyaltyRewards.filter((r) => r.programId === program.id && r.active !== false).map((r) => r.title),
      ].filter((t): t is string => !!t);
      expect(new Set(titles).size, `${program.slug}: ${titles.join(", ")}`).toBe(titles.length);
    }
  });
});
