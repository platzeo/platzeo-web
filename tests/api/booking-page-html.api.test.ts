/**
 * What the booking page says before any script has run (finding M-016): the
 * server has asked for no availability yet, so the HTML it sends must show
 * the loading line and never "no date is free".
 */
import { beforeAll, describe, expect, it } from "vitest";
import { resetDb } from "../helpers/db";
import { tenantRequest } from "../helpers/http";
import { buildRolesWorld, type RolesWorld } from "../helpers/roles";

let world: RolesWorld;

beforeAll(async () => {
  await resetDb();
  world = await buildRolesWorld();
}, 120_000);

describe("the server-rendered booking form (M-016)", () => {
  it("shows the loading line, not an empty month, on the page and in the embed", async () => {
    for (const path of ["/", "/embed"]) {
      const res = await tenantRequest(world.a1.restaurant.slug, path);
      expect(res.status, path).toBe(200);
      expect(res.body, path).toContain("Verfügbarkeit wird geprüft");
      expect(res.body, path).not.toMatch(/kein Termin frei|keine Termine/);
    }
  });
});
