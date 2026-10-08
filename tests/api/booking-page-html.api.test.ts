/**
 * What the booking page says before any script has run (finding M-016): the
 * server has asked for no availability yet, so the HTML it sends must show
 * the loading line and never "no date is free".
 */
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, resetDb, schema } from "../helpers/db";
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

  // S2GP-3: without scripts that line would stay for good. A <noscript>
  // block says why there is no form and names the phone number.
  it("tells a guest without scripts why there is no form, with the phone number", async () => {
    const { restaurant } = world.a1;
    await db.update(schema.restaurants).set({ phone: "0611 123456" }).where(eq(schema.restaurants.id, restaurant.id));
    for (const path of ["/", "/embed"]) {
      const res = await tenantRequest(restaurant.slug, path);
      const block = /<noscript>([\s\S]*?)<\/noscript>/.exec(res.body)?.[1] ?? "";
      expect(block, path).toContain("muss JavaScript in Ihrem Browser eingeschaltet sein");
      expect(block, path).toContain('href="tel:0611123456"');
      // The form (with its loading line) is hidden by the same block.
      expect(block, path).toContain("[data-needs-script]{display:none}");
      expect(res.body, path).toMatch(/<div data-needs-script=""[^>]*>[\s\S]*Verfügbarkeit wird geprüft/);
    }
    await db.update(schema.restaurants).set({ phone: "" }).where(eq(schema.restaurants.id, restaurant.id));
    const res = await tenantRequest(restaurant.slug, "/");
    const block = /<noscript>([\s\S]*?)<\/noscript>/.exec(res.body)?.[1] ?? "";
    expect(block).toContain("muss JavaScript in Ihrem Browser eingeschaltet sein");
    expect(block).not.toContain("tel:");
  });
});
