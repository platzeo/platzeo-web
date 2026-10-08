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

// S2CB-01: the booking page itself reads `?lang=`, and the pages a mail
// links to hand the guest's language back to it.
describe("the guest's language on the way back to the booking page (S2CB-01)", () => {
  it("renders the booking page in the language of ?lang=, and ignores anything else", async () => {
    const slug = world.a1.restaurant.slug;
    const english = await tenantRequest(slug, "/?lang=en");
    expect(english.status).toBe(200);
    expect(english.body).toContain("Checking availability");
    expect(english.body).not.toContain("Verfügbarkeit wird geprüft");
    expect(english.body).toContain('document.documentElement.lang="en"');
    for (const path of ["/?lang=de", "/?lang=fr", "/?lang=", "/"]) {
      const res = await tenantRequest(slug, path);
      expect(res.status, path).toBe(200);
      expect(res.body, path).toContain("Verfügbarkeit wird geprüft");
    }
  });

  it("links back with the language from the manage and verify pages, and without one when none was given", async () => {
    const slug = world.a1.restaurant.slug;
    // Without a token both pages render their dead-end state on the server,
    // with the link back.
    for (const page of ["/manage", "/verify"]) {
      const english = await tenantRequest(slug, `${page}?lang=en`);
      expect(english.status, page).toBe(200);
      expect(english.body, page).toContain(`href="/${slug}?lang=en"`);
      const plain = await tenantRequest(slug, page);
      expect(plain.body, page).not.toContain("?lang=");
    }
  });
});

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
