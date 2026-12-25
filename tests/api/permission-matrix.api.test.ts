/**
 * The matrix test: every staff-facing API method, called as every built-in
 * role, must allow or deny exactly as lib/permissions says.
 *
 * - The route files and their exported methods are found on disk. A method
 *   that is not declared in lib/permissions/route-manifest.ts fails the test,
 *   and so does a declared method that no longer exists.
 * - Every method is called as each of the nine built-in roles in a browser
 *   session, as a staff-app device of each restaurant-level role, and without
 *   any credentials.
 * - Calls use ids that do not exist and empty bodies. authorize() runs before
 *   anything else in a route, so a denied call answers 401 or 403 and an
 *   allowed call anything else (400, 404, 200, …) without changing data.
 * - Where a method decides by its body, the manifest lists probes: a body and
 *   the permissions that body needs. Those run against real rows.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { buildIsCurrent } from "../../scripts/test-server.mjs";
import { WEB_DIR } from "../../scripts/test-env.mjs";
import { db, resetDb, schema } from "../helpers/db";
import { request, type CookieJar, type TestResponse } from "../helpers/http";
import { apiRoutes } from "../helpers/routes";
import {
  MEMBER_ROLES,
  buildRolesWorld,
  createOAuthToken,
  createScopedApiKey,
  enterRestaurant,
  pairDevice,
  sessionOf,
  type RolesWorld,
} from "../helpers/roles";
import { PERMISSIONS, type Permission } from "@/lib/permissions/catalogue";
import { accountPermissions, devicePermissions } from "@/lib/permissions/access";
import { BUILT_IN_ROLE_KEYS, restaurantPermissionsOfRole, type BuiltInRole } from "@/lib/permissions/roles";
import {
  ROUTE_MANIFEST,
  ROUTE_MANIFEST_INDEX,
  manifestKey,
  type RouteEntry,
} from "@/lib/permissions/route-manifest";

const AREAS = ["app/api/admin", "app/api/platform", "app/api/billing", "app/api/v1"];
const discovered = AREAS.flatMap((dir) => apiRoutes(dir));
const discoveredKeys = discovered.flatMap((r) => r.methods.map((m) => manifestKey(m, r.pattern)));

// With --no-build the server may run an older build than the files on disk.
const staleBuild = !buildIsCurrent();

const NOWHERE = "00000000-0000-4000-8000-000000000000";

// ── Actors ──────────────────────────────────────────────────────────

type Actor =
  | { kind: "session"; role: BuiltInRole; label: string }
  | { kind: "device"; role: (typeof MEMBER_ROLES)[number]; label: string }
  | { kind: "anonymous"; label: string };

const ACTORS: Actor[] = [
  ...BUILT_IN_ROLE_KEYS.map((role) => ({ kind: "session" as const, role, label: role })),
  ...MEMBER_ROLES.map((role) => ({ kind: "device" as const, role, label: `device of ${role}` })),
  { kind: "anonymous", label: "no credentials" },
];

/** What the actor holds inside restaurant A1. */
function restaurantSet(actor: Actor): ReadonlySet<Permission> {
  if (actor.kind === "anonymous") return new Set();
  const person = restaurantPermissionsOfRole(actor.role);
  return actor.kind === "device" ? devicePermissions(person, null) : person;
}

/** What the actor holds above the restaurant. */
function accountSet(actor: Actor): ReadonlySet<Permission> {
  if (actor.kind !== "session") return new Set();
  // Organisation permissions need an organisation; the org owner has one.
  return accountPermissions({ role: actor.role, orgId: actor.role === "org_owner" ? "org" : null });
}

function holds(actor: Actor, permission: Permission): boolean {
  return PERMISSIONS[permission].scope === "restaurant"
    ? restaurantSet(actor).has(permission)
    : accountSet(actor).has(permission);
}

/** Should the plain call of this method be let in? */
function expectedAllowed(entry: RouteEntry, actor: Actor): boolean {
  if (entry.api) return false; // sessions and devices never reach /api/v1
  switch (entry.access.kind) {
    case "public":
      return true;
    case "identity":
      return actor.kind !== "anonymous";
    case "self":
      return actor.kind === "session";
    case "device":
      return actor.kind === "device";
    case "permission":
      return entry.access.anyOf.some((p) => holds(actor, p));
  }
}

// ── Calls ───────────────────────────────────────────────────────────

let world: RolesWorld;
/** An uploaded file with reservations and no columns chosen, so nothing is ever imported. */
let importId = "";
const jars = new Map<BuiltInRole, CookieJar>();
const deviceTokens = new Map<string, string>();

function credentials(actor: Actor): { jar?: CookieJar; bearer?: string } {
  if (actor.kind === "session") return { jar: jars.get(actor.role)! };
  if (actor.kind === "device") return { bearer: deviceTokens.get(actor.role)! };
  return {};
}

/** Accounts above the restaurant work in A1 through an entry; renew it. */
async function ensureInside(role: BuiltInRole) {
  if (role === "org_owner" || role === "platform_admin" || role === "platform_support") {
    const status = await enterRestaurant(jars.get(role)!, world.a1.restaurant.id);
    if (status !== 200) throw new Error(`${role} could not enter A1: ${status}`);
  }
}

function pathFor(pattern: string, ids: Record<string, string> = {}): string {
  return pattern.replace(/\[([^\]]+)\]/g, (_m, name: string) => ids[name] ?? NOWHERE);
}

async function call(
  entry: RouteEntry,
  actor: Actor,
  body: unknown,
  ids: Record<string, string> = {},
): Promise<TestResponse> {
  const withBody = entry.method !== "GET" && entry.method !== "DELETE";
  const res = await request(pathFor(entry.path, ids), {
    method: entry.method,
    ...credentials(actor),
    ...(withBody ? { json: body } : {}),
  });
  // Leaving a restaurant is itself a route under test; step back in so the
  // next call of this role still has its restaurant.
  if (actor.kind === "session" && entry.path.startsWith("/api/platform/impersonate")) {
    await ensureInside(actor.role);
  }
  // Signing out is a route under test too, and it works: the device needs a
  // new session for the calls that follow.
  if (actor.kind === "device" && entry.method === "DELETE" && entry.path === "/api/admin/staff-app/session") {
    const device = await pairDevice(world.members[actor.role].user.id, world.a1.restaurant.id);
    deviceTokens.set(actor.role, device.token);
  }
  return res;
}

const denied = (res: TestResponse) => res.status === 401 || res.status === 403;

function describeOutcome(res: TestResponse): string {
  return `${res.status} ${res.body.slice(0, 160)}`;
}

/** Real rows for probes, by route pattern: the branch has to be reached. */
function probeIds(pattern: string): Record<string, string> {
  const a = world.a1;
  if (pattern.startsWith("/api/admin/reservations/")) return { id: a.reservation.id };
  if (pattern.startsWith("/api/admin/tables/")) return { id: a.table.id };
  if (pattern.startsWith("/api/admin/resources/")) return { id: a.resource.id };
  if (pattern.startsWith("/api/admin/loyalty/cards/")) return { id: a.card.id };
  if (pattern.startsWith("/api/admin/import/")) return { id: importId };
  return {};
}

beforeAll(async () => {
  await resetDb();
  world = await buildRolesWorld();
  const [upload] = await db
    .insert(schema.dataImports)
    .values({ restaurantId: world.a1.restaurant.id, kind: "reservations", file: Buffer.from("Name;Datum"), fileName: "matrix.csv" })
    .returning();
  importId = upload.id;

  const accounts: Record<BuiltInRole, RolesWorld["orgOwner"]> = {
    platform_admin: world.platformAdmin,
    platform_support: world.platformSupport,
    org_owner: world.orgOwner,
    ...world.members,
  };
  for (const role of BUILT_IN_ROLE_KEYS) {
    jars.set(role, await sessionOf(accounts[role]));
    await ensureInside(role);
  }
  for (const role of MEMBER_ROLES) {
    const device = await pairDevice(world.members[role].user.id, world.a1.restaurant.id);
    deviceTokens.set(role, device.token);
  }
}, 120_000);

// ── Completeness ────────────────────────────────────────────────────

describe("route manifest", () => {
  it("finds the routes on disk", () => {
    expect(discoveredKeys.length).toBeGreaterThan(150);
  });

  it("declares a permission for every method on disk", () => {
    const undeclared = discoveredKeys.filter((key) => !ROUTE_MANIFEST_INDEX.has(key));
    expect(undeclared, "add these to lib/permissions/route-manifest.ts").toEqual([]);
  });

  it("declares nothing that is not on disk", () => {
    const onDisk = new Set(discoveredKeys);
    const gone = ROUTE_MANIFEST.map((e) => manifestKey(e.method, e.path)).filter((key) => !onDisk.has(key));
    expect(gone, "remove these from lib/permissions/route-manifest.ts").toEqual([]);
  });

  it("every declared route calls authorize(), with the declared keys", () => {
    const problems: string[] = [];
    for (const route of discovered) {
      const file = join(WEB_DIR, "app", ...route.pattern.split("/").filter(Boolean), "route.ts");
      const source = readFileSync(file, "utf8");
      for (const method of route.methods) {
        const entry = ROUTE_MANIFEST_INDEX.get(manifestKey(method, route.pattern));
        if (!entry || entry.access.kind !== "permission") continue;
        // The billing routes go through one wrapper of their own until they
        // call authorize() directly; their behaviour is checked below.
        if (route.pattern.startsWith("/api/billing")) continue;
        if (!/\bauthorize\(/.test(source)) {
          problems.push(`${method} ${route.pattern}: no authorize() call in the file`);
          continue;
        }
        for (const key of entry.access.anyOf) {
          if (!source.includes(`"${key}"`)) {
            problems.push(`${method} ${route.pattern}: "${key}" is declared but not in the file`);
          }
        }
      }
      if (/@\/lib\/api-auth/.test(source)) problems.push(`${route.pattern}: still imports lib/api-auth`);
    }
    expect(problems).toEqual([]);
  });
});

// ── The matrix ──────────────────────────────────────────────────────

// One test per actor. Its calls go one after the other, since signing out and
// leaving a restaurant change what the next call may do; the actors do not
// touch each other and go side by side. A failure lists every wrong answer.
const PER_ACTOR = 240_000;

const gateEntries = ROUTE_MANIFEST.filter((e) => !e.api);

/** The older build of a --no-build run does not have this route yet. */
const missingInBuild = (res: TestResponse) => staleBuild && res.status === 404 && res.body.includes("<html");

describe("every route and method", () => {
  it.concurrent.each(ACTORS)("as $label", { timeout: PER_ACTOR }, async (actor) => {
    const wrong: string[] = [];
    for (const entry of gateEntries) {
      const res = await call(entry, actor, {});
      if (missingInBuild(res)) continue;
      const allowed = expectedAllowed(entry, actor);
      // A method that decides by its body sends an empty body down whichever
      // branch is its default, which may need more than the entry does. For
      // those, the empty call only has to keep out who holds none of the
      // keys; who gets in with which body is what the probes below check.
      const branchDecides = (entry.probes?.length ?? 0) > 0 && allowed;
      if (!branchDecides && denied(res) === allowed) {
        wrong.push(`${entry.method} ${entry.path}: expected ${allowed ? "allowed" : "denied"}, got ${describeOutcome(res)}`);
      }
      if (actor.kind === "anonymous" && entry.access.kind !== "public" && res.status !== 401) {
        wrong.push(`${entry.method} ${entry.path}: expected 401 without credentials, got ${describeOutcome(res)}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

const probeCases = ROUTE_MANIFEST.flatMap((entry) => (entry.probes ?? []).map((probe) => ({ entry, probe })));

describe("methods that decide by their body", () => {
  it.concurrent.each(ACTORS.filter((a) => a.kind !== "anonymous"))("as $label", { timeout: PER_ACTOR }, async (actor) => {
    const wrong: string[] = [];
    for (const { entry, probe } of probeCases) {
      const res = await call(entry, actor, probe.body, probeIds(entry.path));
      if (missingInBuild(res)) continue;
      const allowed = expectedAllowed(entry, actor) && probe.needs.every((p) => holds(actor, p));
      if (denied(res) === allowed) {
        wrong.push(`${entry.method} ${entry.path} (${probe.label}): expected ${allowed ? "allowed" : "denied"}, got ${describeOutcome(res)}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

// ── /api/v1: API keys and OAuth tokens ──────────────────────────────

describe("public API credentials", () => {
  const v1 = () => ({
    list: "/api/v1/restaurants",
    info: `/api/v1/restaurant/${world.a1.restaurant.slug}/info`,
    availability: `/api/v1/restaurant/${world.a1.restaurant.slug}/availability`,
  });

  it("a key reaches exactly what its scopes name", async () => {
    const both = await createScopedApiKey(world.a1.restaurant.id, ["api.restaurants.read", "api.availability.read"]);
    const infoOnly = await createScopedApiKey(world.a1.restaurant.id, ["api.restaurants.read"]);
    const none = await createScopedApiKey(world.a1.restaurant.id, []);
    const paths = v1();

    expect((await request(paths.list, { apiKey: both.key })).status).toBe(200);
    expect((await request(paths.info, { apiKey: both.key })).status).toBe(200);
    expect((await request(paths.availability, { apiKey: both.key })).status).toBe(200);

    expect((await request(paths.info, { apiKey: infoOnly.key })).status).toBe(200);
    expect((await request(paths.availability, { apiKey: infoOnly.key })).status).toBe(403);

    for (const path of Object.values(paths)) {
      expect((await request(path, { apiKey: none.key })).status, path).toBe(403);
    }
  });

  it("a key with admin permissions in its scopes still gets nowhere in the admin API", async () => {
    // Scopes a key may never hold are ignored even if they are in the column.
    const key = await createScopedApiKey(world.a1.restaurant.id, ["api.restaurants.read", "billing.manage", "staff.manage"]);
    for (const path of ["/api/admin/team", "/api/admin/restaurant", "/api/billing/status", "/api/platform/users"]) {
      expect((await request(path, { apiKey: key.key })).status, path).toBe(401);
    }
  });

  it("an OAuth token reaches what its scope maps to and its granter still holds", async () => {
    const host = world.members.host.user.id;
    const paths = v1();
    const restaurants = await createOAuthToken(host, world.a1.restaurant.id, "restaurants");
    const reservations = await createOAuthToken(host, world.a1.restaurant.id, "reservations");
    const junk = await createOAuthToken(host, world.a1.restaurant.id, "anything");
    const unbound = await createOAuthToken(host, null, "restaurants");

    expect((await request(paths.info, { bearer: restaurants })).status).toBe(200);
    expect((await request(paths.availability, { bearer: restaurants })).status).toBe(200);
    expect((await request(paths.info, { bearer: reservations })).status).toBe(403);
    expect((await request(paths.info, { bearer: junk })).status).toBe(403);
    expect((await request(paths.info, { bearer: unbound })).status).toBe(401);

    // Granted by somebody whose role does not hold the API permissions.
    const viewer = await createOAuthToken(world.members.viewer.user.id, world.a1.restaurant.id, "restaurants");
    expect((await request(paths.info, { bearer: viewer })).status).toBe(403);
  });

  it("sessions, devices and made-up credentials are refused on /api/v1", async () => {
    const paths = v1();
    for (const path of Object.values(paths)) {
      expect((await request(path, { jar: jars.get("restaurant_owner")! })).status, path).toBe(401);
      expect((await request(path, { bearer: deviceTokens.get("restaurant_owner")! })).status, path).toBe(401);
      expect((await request(path, { apiKey: "plz_live_made-up" })).status, path).toBe(401);
      expect((await request(path)).status, path).toBe(401);
    }
  });
});
