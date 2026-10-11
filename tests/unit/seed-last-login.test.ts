/**
 * A seeded staff login is dated today 08:15. Run before 08:15, that lay in
 * the future (BU-023). It must never lie after the seed's "now".
 */
import { describe, expect, it } from "vitest";
import { userRoleEnum } from "@/lib/db/schema";
import { buildWorld } from "@/lib/db/seed/build";
import { emptyManifest, emptyRows, type Ctx } from "@/lib/db/seed/context";
import { createClock } from "@/lib/db/seed/util";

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

describe("seed: last logins", () => {
  // 06:30 Berlin time (CEST) on 8 October 2026, before the 08:15 of the seed.
  it("never lie after the seed's now", () => {
    const now = new Date("2026-10-08T04:30:00Z");
    const { rows } = world(now.toISOString());
    const logins = rows.users.map((u) => u.lastLoginAt).filter((d): d is Date => d instanceof Date);
    expect(logins.length).toBeGreaterThan(0);
    for (const at of logins) expect(at.getTime()).toBeLessThanOrEqual(now.getTime());
  });
});
