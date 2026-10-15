/**
 * An organisation's data from end to end (session 3, agent billing2):
 *
 *  - S3PR-03: a platform admin marks an organisation as founding partner;
 *    the switch is logged, and with a running subscription it needs Stripe.
 *  - S3PR-05: the owner downloads all data of a restaurant (or, as
 *    organisation owner, of every restaurant) as one ZIP without secrets;
 *    rate-limited and logged.
 *  - S3PR-06: a platform admin deletes an organisation with everything in it,
 *    only after typing its name and never while a subscription runs; other
 *    organisations keep every row.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db, resetDb, schema, sql } from "../helpers/db";
import { createUser, type TestUser } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";
import {
  addMember,
  createFullRestaurant,
  createOrganisation,
  enterRestaurant,
  sessionOf,
  type RestaurantRows,
} from "../helpers/roles";
import { readZip } from "../helpers/zip-reader";
import { WEB_DIR } from "../../scripts/test-env.mjs";

type Refusal = { error: string; code: string; errors?: Record<string, string> };

let admin: CookieJar;
let support: CookieJar;

beforeAll(async () => {
  await resetDb();
  admin = await sessionOf(await createUser({ role: "platform_admin" }));
  support = await sessionOf(await createUser({ role: "platform_support" }));
});

// ── Founding partner (S3PR-03) ─────────────────────────────────────────

describe("the founding-partner switch on /platform", () => {
  it("is set and removed by a platform admin and lands in the log", async () => {
    const org = await createOrganisation(`Partnerprobe ${Date.now()}`);
    await db.update(schema.organisations).set({ billingExempt: false, billingStatus: "trialing" }).where(eq(schema.organisations.id, org.id));

    const on = await request(`/api/platform/organisations/${org.id}/billing`, { method: "PATCH", jar: admin, json: { foundingPartner: true } });
    expect(on.status, on.body).toBe(200);
    expect(on.json<{ foundingPartner: boolean }>().foundingPartner).toBe(true);
    const [row] = await db.select().from(schema.organisations).where(eq(schema.organisations.id, org.id));
    expect(row.foundingPartner).toBe(true);

    const list = (await request("/api/platform/organisations", { jar: admin })).json<{ id: string; foundingPartner: boolean }[]>();
    expect(list.find((o) => o.id === org.id)?.foundingPartner).toBe(true);

    const entries = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organisationId, org.id), eq(schema.auditLog.action, "platform.billing.updated")));
    expect(entries).toHaveLength(1);
    expect(entries[0].changes).toEqual([{ field: "foundingPartner", from: false, to: true }]);

    const off = await request(`/api/platform/organisations/${org.id}/billing`, { method: "PATCH", jar: admin, json: { foundingPartner: false } });
    expect(off.status, off.body).toBe(200);
    expect(off.json<{ foundingPartner: boolean }>().foundingPartner).toBe(false);
  });

  it("is refused while a subscription runs and Stripe cannot be reached, and changes nothing", async () => {
    const org = await createOrganisation(`Partner mit Abo ${Date.now()}`);
    await db
      .update(schema.organisations)
      .set({ billingExempt: false, stripeCustomerId: `cus_fp_${org.id.slice(0, 8)}`, stripeSubscriptionId: `sub_fp_${org.id.slice(0, 8)}`, stripeSubscriptionStatus: "active" })
      .where(eq(schema.organisations.id, org.id));
    const res = await request(`/api/platform/organisations/${org.id}/billing`, { method: "PATCH", jar: admin, json: { foundingPartner: true } });
    expect(res.status, res.body).toBe(503);
    expect(res.json<Refusal>().code).toBe("stripe_not_configured");
    const [row] = await db.select().from(schema.organisations).where(eq(schema.organisations.id, org.id));
    expect(row.foundingPartner).toBe(false);
  });

  it("is not open to platform support", async () => {
    const org = await createOrganisation(`Partner Support ${Date.now()}`);
    const res = await request(`/api/platform/organisations/${org.id}/billing`, { method: "PATCH", jar: support, json: { foundingPartner: true } });
    expect(res.status).toBe(403);
  });
});

// ── Export (S3PR-05) ───────────────────────────────────────────────────

describe("the export of all data", () => {
  let e1: RestaurantRows;
  let e2: RestaurantRows;
  let owner: TestUser;
  let manager: TestUser;
  let orgOwner: TestUser;
  let orgId: string;

  beforeAll(async () => {
    const org = await createOrganisation("Exportprobe GmbH");
    orgId = org.id;
    e1 = await createFullRestaurant(org.id, "e1");
    e2 = await createFullRestaurant(org.id, "e2");
    await db.insert(schema.loyaltyTransactions).values({ cardId: e1.card.id, type: "earn", delta: 1, note: "Besuch" });
    owner = await createUser({ role: "restaurant_owner", restaurantId: e1.restaurant.id });
    manager = await createUser({ role: "manager", restaurantId: e1.restaurant.id });
    orgOwner = await createUser({ role: "org_owner", orgId: org.id });
  });

  it("gives the restaurant owner one ZIP with JSON and CSV of the restaurant, without secrets", async () => {
    const jar = await sessionOf(owner);
    const res = await request("/api/admin/export", { jar });
    expect(res.status, res.body.slice(0, 300)).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    expect(res.headers["content-disposition"]).toMatch(/^attachment; filename="Platzeo-Export_.+\.zip"$/);
    const files = readZip(res.buffer);
    expect(Object.keys(files).sort()).toEqual(["daten.json", "gaeste.csv", "reservierungen.csv", "restaurant.json"]);

    const settings = JSON.parse(files["restaurant.json"]);
    expect(settings.restaurant.id).toBe(e1.restaurant.id);
    expect(settings.tische.map((t: { name: string }) => t.name)).toEqual(["T1"]);
    expect(settings.oeffnungszeiten).toHaveLength(7);
    expect(settings.veranstaltungen.map((e: { title: string }) => e.title)).toEqual(["Weinabend"]);
    expect(settings.aktivitaeten.map((r: { name: string }) => r.name)).toEqual(["Bahn 1"]);

    const data = JSON.parse(files["daten.json"]);
    expect(data.gaeste.map((g: { lastName: string }) => g.lastName)).toEqual(["Gast-e1"]);
    expect(data.reservierungen).toHaveLength(2);
    expect(data.treuekarten).toHaveLength(1);
    expect(data.treuekartenBuchungen.map((t: { note: string }) => t.note)).toEqual(["Besuch"]);
    expect(data.veranstaltungsAnmeldungen.map((s: { lastName: string }) => s.lastName)).toEqual(["Event"]);
    expect(data.aktivitaetenBuchungen).toHaveLength(1);

    expect(files["reservierungen.csv"].split("\r\n").filter(Boolean)).toHaveLength(3);
    expect(files["reservierungen.csv"]).toContain("Gast-e1");
    expect(files["gaeste.csv"]).toContain("Greta;Gast-e1");

    // Nothing of the other restaurant, and no secret anywhere.
    const everything = Object.values(files).join("\n");
    expect(everything).not.toContain("Gast-e2");
    expect(everything).not.toContain(e1.card.qrToken);
    expect(everything).not.toContain(e1.webhook.secret);
    expect(everything).not.toContain("secret-e1");
    expect(everything).not.toMatch(/qrToken|passwordHash|"secret"/);

    const logged = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.restaurantId, e1.restaurant.id), eq(schema.auditLog.action, "settings.exported")));
    expect(logged).toHaveLength(1);
    expect(logged[0].actorUserId).toBe(owner.user.id);
    expect(logged[0].meta).toEqual({ scope: "restaurant" });
  });

  it("is not for a manager, and the whole organisation is not for a restaurant owner", async () => {
    const asManager = await request("/api/admin/export", { jar: await sessionOf(manager) });
    expect(asManager.status).toBe(403);
    expect(asManager.json<Refusal>().code).toBe("FORBIDDEN");
    const wide = await request("/api/admin/export?scope=organisation", { jar: await sessionOf(owner) });
    expect(wide.status).toBe(403);
    const odd = await request("/api/admin/export?scope=alles", { jar: await sessionOf(owner) });
    expect(odd.status).toBe(400);
  });

  it("gives the organisation owner every restaurant in its own folder", async () => {
    const jar = await sessionOf(orgOwner);
    expect(await enterRestaurant(jar, e1.restaurant.id)).toBe(200);
    const res = await request("/api/admin/export?scope=organisation", { jar });
    expect(res.status, res.body.slice(0, 300)).toBe(200);
    const files = readZip(res.buffer);
    const names = Object.keys(files).sort();
    expect(names).toContain("organisation.json");
    for (const r of [e1, e2]) {
      for (const f of ["restaurant.json", "daten.json", "reservierungen.csv", "gaeste.csv"]) {
        expect(names).toContain(`${r.restaurant.slug}/${f}`);
      }
    }
    const org = JSON.parse(files["organisation.json"]);
    expect(org.organisation.id).toBe(orgId);
    expect(org.organisation).not.toHaveProperty("stripeCustomerId");
    const logged = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.restaurantId, e2.restaurant.id), eq(schema.auditLog.action, "settings.exported")));
    expect(logged.map((l) => l.meta)).toEqual([{ scope: "organisation" }]);
  });

  it("allows five exports an hour per person", async () => {
    const someone = await createUser({ role: "restaurant_owner", restaurantId: e2.restaurant.id });
    const jar = await sessionOf(someone);
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await request("/api/admin/export", { jar })).status);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    const last = await request("/api/admin/export", { jar });
    expect(last.json<Refusal>().code).toBe("RATE_LIMITED");
    expect(Number(last.headers["retry-after"])).toBeGreaterThan(0);
  });
});

// ── Deletion (S3PR-06) ─────────────────────────────────────────────────

/** Every table that has the column, with the number of rows whose value is in `ids`. */
async function rowsReferencing(column: string, ids: string[]): Promise<Record<string, number>> {
  const tables = await sql<{ table_name: string }[]>`
    select table_name from information_schema.columns
    where table_schema = 'public' and column_name = ${column}
    order by table_name`;
  const out: Record<string, number> = {};
  for (const { table_name } of tables) {
    const [{ n }] = await sql.unsafe<{ n: number }[]>(
      `select count(*)::int as n from "${table_name}" where "${column}"::text = any($1::text[])`,
      [ids],
    );
    out[`${table_name}.${column}`] = n;
  }
  return out;
}

/** The ids of everything an organisation owns, read now. */
async function idsOf(orgId: string) {
  const one = async (query: Promise<{ id: string }[]>) => (await query).map((r) => r.id);
  const restaurantIds = await one(sql`select id from restaurants where org_id = ${orgId}`);
  const any = (ids: string[]) => (ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]);
  return {
    org: [orgId],
    restaurants: restaurantIds,
    guests: await one(sql`select id from guests where restaurant_id = any(${any(restaurantIds)}::uuid[])`),
    reservations: await one(sql`select id from reservations where restaurant_id = any(${any(restaurantIds)}::uuid[])`),
    events: await one(sql`select id from events where restaurant_id = any(${any(restaurantIds)}::uuid[])`),
    programs: await one(sql`select id from loyalty_programs where restaurant_id = any(${any(restaurantIds)}::uuid[])`),
    cards: await one(
      sql`select c.id from loyalty_cards c join loyalty_programs p on p.id = c.program_id where p.restaurant_id = any(${any(restaurantIds)}::uuid[])`,
    ),
    resources: await one(sql`select id from resources where restaurant_id = any(${any(restaurantIds)}::uuid[])`),
    webhooks: await one(sql`select id from webhooks where restaurant_id = any(${any(restaurantIds)}::uuid[])`),
  };
}

/** How many rows anywhere belong to the organisation, by table and column. */
async function footprint(ids: Awaited<ReturnType<typeof idsOf>>): Promise<Record<string, number>> {
  return {
    ...(await rowsReferencing("org_id", ids.org)),
    ...(await rowsReferencing("organisation_id", ids.org)),
    organisations: (await rowsReferencing("id", ids.org))["organisations.id"],
    ...(await rowsReferencing("restaurant_id", ids.restaurants)),
    ...(await rowsReferencing("guest_id", ids.guests)),
    ...(await rowsReferencing("reservation_id", ids.reservations)),
    ...(await rowsReferencing("event_id", ids.events)),
    ...(await rowsReferencing("program_id", ids.programs)),
    ...(await rowsReferencing("card_id", ids.cards)),
    ...(await rowsReferencing("resource_id", ids.resources)),
    ...(await rowsReferencing("webhook_id", ids.webhooks)),
  };
}

const total = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0);

describe("deleting an organisation with everything in it", () => {
  const NAME = "Löschprobe Gastro GmbH";
  let orgId: string;
  let d1: RestaurantRows;
  let other: { orgId: string; o1: RestaurantRows };
  let orgOwner: TestUser;
  let staff: TestUser;
  let shared: TestUser;
  let otherOwner: TestUser;
  const uploadDir = () => join(WEB_DIR, "public", "uploads", d1.restaurant.id);

  beforeAll(async () => {
    const org = await createOrganisation(NAME);
    orgId = org.id;
    d1 = await createFullRestaurant(org.id, "d1");
    await createFullRestaurant(org.id, "d2");
    await db.insert(schema.loyaltyTransactions).values({ cardId: d1.card.id, type: "earn", delta: 1 });
    orgOwner = await createUser({ role: "org_owner", orgId: org.id });
    staff = await createUser({ role: "viewer", orgId: org.id });
    await addMember(staff.user.id, d1.restaurant.id, "host");

    const otherOrg = await createOrganisation("Bleibt bestehen GmbH");
    other = { orgId: otherOrg.id, o1: await createFullRestaurant(otherOrg.id, "o1") };
    otherOwner = await createUser({ role: "restaurant_owner", restaurantId: other.o1.restaurant.id, orgId: otherOrg.id });
    // Works in both: stays, because a restaurant elsewhere is left.
    shared = await createUser({ role: "viewer" });
    await addMember(shared.user.id, d1.restaurant.id, "manager");
    await addMember(shared.user.id, other.o1.restaurant.id, "host");

    // The log names guests; an upload sits on disk.
    await db.insert(schema.auditLog).values({
      restaurantId: d1.restaurant.id,
      organisationId: org.id,
      area: "guests",
      action: "guest.updated",
      actorKind: "user",
      actorName: "Test",
      summary: "Gast geändert: Greta Gast-d1",
    });
    // What the staff member did outside any restaurant, and in the other
    // organisation's restaurant (an invitation declined there).
    await db.insert(schema.auditLog).values([
      { area: "access", action: "auth.login", actorKind: "user", actorUserId: staff.user.id, actorId: staff.user.id, actorName: "Tamara Löschbar", summary: "Angemeldet: Tamara Löschbar" },
      {
        restaurantId: other.o1.restaurant.id,
        organisationId: otherOrg.id,
        area: "team",
        action: "team.invitation.declined",
        actorKind: "user",
        actorUserId: staff.user.id,
        actorId: staff.user.id,
        actorName: "Tamara Löschbar",
        summary: "Einladung abgelehnt",
      },
    ]);
    mkdirSync(uploadDir(), { recursive: true });
    writeFileSync(join(uploadDir(), "logo.webp"), "not really a picture");
  });

  it("is refused while a subscription runs, even with the right name", async () => {
    const ids = await idsOf(orgId);
    const before = await footprint(ids);
    await db
      .update(schema.organisations)
      .set({ stripeCustomerId: "cus_erase_probe", stripeSubscriptionId: "sub_erase_probe", stripeSubscriptionStatus: "active" })
      .where(eq(schema.organisations.id, orgId));
    const res = await request(`/api/platform/organisations/${orgId}`, { method: "DELETE", jar: admin, json: { confirmName: NAME } });
    expect(res.status, res.body).toBe(409);
    expect(res.json<Refusal>().code).toBe("ORGANISATION_HAS_SUBSCRIPTION");
    expect(await footprint(ids)).toEqual(before);
    // Ended at Stripe: from now on it may go.
    await db.update(schema.organisations).set({ stripeSubscriptionStatus: "canceled" }).where(eq(schema.organisations.id, orgId));
  });

  it("is refused without the typed name or with another one", async () => {
    const ids = await idsOf(orgId);
    const before = await footprint(ids);
    for (const body of [undefined, {}, { confirmName: "" }, { confirmName: "Löschprobe" }, { confirmName: NAME.toUpperCase() }]) {
      const res = await request(`/api/platform/organisations/${orgId}`, { method: "DELETE", jar: admin, ...(body ? { json: body } : {}) });
      expect(res.status, `${JSON.stringify(body)}: ${res.body}`).toBe(400);
      expect(res.json<Refusal>().code).toBe("ORGANISATION_NAME_MISMATCH");
    }
    expect(await footprint(ids)).toEqual(before);
    expect(existsSync(uploadDir())).toBe(true);
  });

  it("is only for a platform admin", async () => {
    for (const jar of [support, await sessionOf(orgOwner)]) {
      const res = await request(`/api/platform/organisations/${orgId}`, { method: "DELETE", jar, json: { confirmName: NAME } });
      expect(res.status).toBe(403);
    }
  });

  it("removes the restaurants, their data and the accounts with nothing left, and nothing of anyone else", async () => {
    const ids = await idsOf(orgId);
    const otherIds = await idsOf(other.orgId);
    const before = await footprint(ids);
    const otherBefore = await footprint(otherIds);
    // The test means something only if there was a lot to delete and to keep.
    expect(total(before)).toBeGreaterThan(40);
    expect(total(otherBefore)).toBeGreaterThan(20);

    const res = await request(`/api/platform/organisations/${orgId}`, {
      method: "DELETE",
      jar: admin,
      json: { confirmName: `  ${NAME} ` },
    });
    expect(res.status, res.body).toBe(200);
    expect(res.json<{ deleted: Record<string, number> }>().deleted).toEqual({ restaurants: 2, users: 2, guests: 2, reservations: 4 });

    // Gone: every row that pointed at the organisation or anything in it,
    // except the one new entry of the platform log and the billing status
    // log's last rows (BU-016), which hold ids and statuses only.
    const after = await footprint(ids);
    expect(Object.entries(after).filter(([, n]) => n > 0).sort()).toEqual([
      ["audit_log.organisation_id", 1],
      ["billing_status_log.org_id", 3],
      ["billing_status_log.restaurant_id", 2],
    ]);
    const statusRows = await db.select().from(schema.billingStatusLog).where(eq(schema.billingStatusLog.orgId, orgId));
    expect(statusRows.map((r) => [r.subject, r.toStatus, r.cause]).sort()).toEqual([
      ["organisation", "deleted", "platform_admin"],
      ["restaurant", "deleted", "platform_admin"],
      ["restaurant", "deleted", "platform_admin"],
    ]);
    expect(Object.keys(statusRows[0]).sort()).toEqual(
      ["cause", "changedAt", "createdAt", "fromStatus", "id", "orgId", "reason", "restaurantId", "subject", "toStatus"],
    );
    const [entry] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.organisationId, orgId));
    expect(entry.action).toBe("platform.organisation.deleted");
    expect(entry.restaurantId).toBeNull();
    const written = JSON.stringify(entry);
    for (const personal of ["Löschprobe", "Greta", "Gast-d1", "Haus D1", d1.guest.email, orgOwner.email, staff.email]) {
      expect(written, personal).not.toContain(personal);
    }
    expect(entry.meta).toMatchObject({ restaurants: 2, users: 2 });

    // Accounts: the organisation's own and the staff of only this one go;
    // somebody with a restaurant elsewhere stays.
    const accounts = await db.select({ id: schema.users.id }).from(schema.users);
    const left = new Set(accounts.map((a) => a.id));
    expect(left.has(orgOwner.user.id)).toBe(false);
    expect(left.has(staff.user.id)).toBe(false);
    expect(left.has(shared.user.id)).toBe(true);
    expect(left.has(otherOwner.user.id)).toBe(true);

    expect(existsSync(uploadDir())).toBe(false);

    // The staff member's sign-in entry goes with the account; the other
    // organisation's restaurant keeps its own entry as it was.
    const signIns = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.actorUserId, staff.user.id), eq(schema.auditLog.action, "auth.login")));
    expect(signIns).toEqual([]);
    const declined = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.restaurantId, other.o1.restaurant.id), eq(schema.auditLog.action, "team.invitation.declined")));
    expect(declined).toHaveLength(1);

    // The other organisation: every row as before.
    expect(await footprint(otherIds)).toEqual(otherBefore);

    // And a second request finds nothing.
    const again = await request(`/api/platform/organisations/${orgId}`, { method: "DELETE", jar: admin, json: { confirmName: NAME } });
    expect(again.status).toBe(404);
  });
});
