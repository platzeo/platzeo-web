import { describe, expect, it } from "vitest";
import {
  ALL_PERMISSIONS,
  API_KEY_PERMISSIONS,
  DEVICE_PERMISSIONS,
  OAUTH_PERMISSIONS,
  PERMISSIONS,
  PERMISSION_GROUPS,
  READ_PERMISSIONS,
  RESTAURANT_PERMISSIONS,
  isPermission,
  missingFrom,
  sanitizePermissions,
  type Permission,
} from "@/lib/permissions/catalogue";
import {
  BUILT_IN_ROLES,
  BUILT_IN_ROLE_KEYS,
  MEMBERSHIP_ROLES,
  isMembershipRole,
  restaurantPermissionsOfRole,
  rolePermissions,
} from "@/lib/permissions/roles";
import {
  accountPermissions,
  apiKeyPermissions,
  devicePermissions,
  membershipPermissions,
  oauthPermissions,
  organisationEntryPermissions,
  personAccess,
  platformEntryPermissions,
  type MembershipRow,
  type RestaurantSummary,
} from "@/lib/permissions/access";
import {
  parseRequestedScopes,
  permissionsOfScopeString,
} from "@/lib/permissions/oauth-scopes";
import {
  decodePlatformEntry,
  decodeSelection,
  encodePlatformEntry,
} from "@/lib/permissions/selection";
import {
  canSeeReservationDate,
  clampToReservationWindow,
  dayPlanWindowAt,
  guestOnReservation,
} from "@/lib/permissions/day-plan";
import { ROUTE_MANIFEST } from "@/lib/permissions/route-manifest";
import type { AccountUser } from "@/lib/permissions/identity";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "22222222-2222-4222-8222-222222222222";
const REST: RestaurantSummary = {
  id: "33333333-3333-4333-8333-333333333333",
  name: "Testhaus",
  slug: "testhaus",
  orgId: ORG,
  status: "active",
};

function user(role: string, orgId: string | null = null): AccountUser {
  return {
    id: "44444444-4444-4444-8444-444444444444",
    email: "person@example.test",
    firstName: "Pia",
    lastName: "Person",
    role,
    orgId,
  };
}

function membership(role: string, custom?: unknown): MembershipRow {
  return {
    restaurantId: REST.id,
    role,
    customRoleId: custom === undefined ? null : "55555555-5555-4555-8555-555555555555",
    customRoleName: custom === undefined ? null : "Schichtleitung",
    customRolePermissions: custom ?? null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
  };
}

const can = (set: Iterable<Permission>) => {
  const s = new Set(set);
  return { can: (p: Permission) => s.has(p) };
};

describe("catalogue", () => {
  it("gives every permission a label and a known group", () => {
    for (const key of ALL_PERMISSIONS) {
      const def = PERMISSIONS[key];
      expect(def.label.length, key).toBeGreaterThan(3);
      expect(Object.keys(PERMISSION_GROUPS), key).toContain(def.group);
    }
  });

  it("keeps devices away from account, team, billing and integration matters (R8)", () => {
    const never = ALL_PERMISSIONS.filter(
      (p) =>
        /^(billing|apikeys|webhooks|devices|staff|roles|audit|org|platform|integrations|api)\./.test(p) ||
        (p.startsWith("settings.") && p !== "settings.read"),
    );
    expect(never.length).toBeGreaterThan(25);
    for (const p of never) expect(DEVICE_PERMISSIONS.has(p), p).toBe(false);
    // What the staff app needs for its daily work stays available.
    for (const p of [
      "reservations.read",
      "reservations.create",
      "reservations.status",
      "tables.set_status",
      "loyalty.scan",
      "loyalty.stamp",
      "settings.read",
    ] as const) {
      expect(DEVICE_PERMISSIONS.has(p), p).toBe(true);
    }
  });

  it("lets API keys and OAuth scopes hold restaurant-scope permissions only", () => {
    for (const p of [...API_KEY_PERMISSIONS, ...OAUTH_PERMISSIONS]) {
      expect(PERMISSIONS[p].scope, p).toBe("restaurant");
    }
    for (const p of ["billing.manage", "staff.manage", "roles.manage", "apikeys.manage"] as const) {
      expect(API_KEY_PERMISSIONS.has(p), p).toBe(false);
      expect(OAUTH_PERMISSIONS.has(p), p).toBe(false);
    }
  });

  it("drops unknown keys from untrusted lists", () => {
    expect(sanitizePermissions(["tables.read", "nope", 7, null, "tables.read"])).toEqual(["tables.read"]);
    expect(sanitizePermissions("tables.read")).toEqual([]);
    expect(isPermission("platform.everything")).toBe(false);
  });
});

describe("built-in roles", () => {
  it("has the nine roles of decision R4", () => {
    expect([...BUILT_IN_ROLE_KEYS].sort()).toEqual(
      [
        "accountant",
        "host",
        "manager",
        "org_owner",
        "platform_admin",
        "platform_support",
        "restaurant_owner",
        "service",
        "viewer",
      ].sort(),
    );
    expect([...MEMBERSHIP_ROLES].sort()).toEqual(
      ["accountant", "host", "manager", "restaurant_owner", "service", "viewer"].sort(),
    );
  });

  it("never lets a restaurant-level role reach organisation or platform scope", () => {
    for (const role of MEMBERSHIP_ROLES) {
      for (const p of rolePermissions(role)) {
        expect(PERMISSIONS[p].scope, `${role}: ${p}`).toBe("restaurant");
      }
    }
  });

  it("gives the owner every restaurant permission", () => {
    expect(missingFrom(RESTAURANT_PERMISSIONS, rolePermissions("restaurant_owner"))).toEqual([]);
  });

  it("takes checkout and portal away from managers (R6)", () => {
    const manager = rolePermissions("manager");
    expect(manager.has("billing.manage")).toBe(false);
    expect(manager.has("billing.read")).toBe(false);
    expect(manager.has("roles.manage")).toBe(false);
    expect(manager.has("staff.manage")).toBe(true);
    expect(manager.has("webhooks.manage")).toBe(true);
  });

  it("lets owner and manager hand out a guest's data and only the owner delete a guest", () => {
    expect(PERMISSIONS["guests.export"].access).toBe("read");
    expect(PERMISSIONS["guests.delete"].access).toBe("write");
    for (const role of ["restaurant_owner", "org_owner", "platform_admin"] as const) {
      expect(rolePermissions(role).has("guests.export"), role).toBe(true);
      expect(rolePermissions(role).has("guests.delete"), role).toBe(true);
    }
    expect(rolePermissions("manager").has("guests.export")).toBe(true);
    expect(rolePermissions("manager").has("guests.delete")).toBe(false);
    for (const role of ["host", "service", "viewer", "accountant", "platform_support"] as const) {
      expect(rolePermissions(role).has("guests.export"), role).toBe(false);
      expect(rolePermissions(role).has("guests.delete"), role).toBe(false);
    }
    // People only: no device, API key or OAuth client.
    for (const p of ["guests.export", "guests.delete"] as const) {
      expect(DEVICE_PERMISSIONS.has(p), p).toBe(false);
      expect(API_KEY_PERMISSIONS.has(p), p).toBe(false);
      expect(OAUTH_PERMISSIONS.has(p), p).toBe(false);
    }
  });

  it("removes from the host exactly what R5 lists", () => {
    const host = rolePermissions("host");
    for (const p of [
      "tables.manage",
      "loyalty.adjust",
      "webhooks.read",
      "apikeys.read",
      "billing.read",
      "loyalty.export",
      "resources.bookings.delete",
    ] as const) {
      expect(host.has(p), p).toBe(false);
    }
    // Everything else a host could do stays.
    for (const p of [
      "reservations.read_all",
      "reservations.create",
      "reservations.update",
      "reservations.cancel",
      "guests.read",
      "guests.update",
      "analytics.read",
      "events.signups.manage",
      "resources.bookings.update",
      "loyalty.cards.issue",
      "loyalty.cards.update",
      "loyalty.redeem",
    ] as const) {
      expect(host.has(p), p).toBe(true);
    }
  });

  it("limits service to the day plan, status changes and loyalty stamps (R4)", () => {
    expect([...rolePermissions("service")].sort()).toEqual(
      [
        "loyalty.scan",
        "loyalty.stamp",
        "reservations.read",
        "reservations.status",
        "settings.read",
        "tables.read",
        "tables.set_status",
        "vouchers.redeem",
      ].sort(),
    );
  });

  it("makes viewer, accountant and support read-only", () => {
    for (const role of ["viewer", "accountant", "platform_support"] as const) {
      for (const p of rolePermissions(role)) {
        expect(READ_PERMISSIONS.has(p), `${role}: ${p}`).toBe(true);
      }
    }
    expect(rolePermissions("accountant").has("billing.read")).toBe(true);
    expect(rolePermissions("accountant").has("billing.manage")).toBe(false);
    expect(rolePermissions("platform_support").has("platform.support.enter")).toBe(true);
    expect(rolePermissions("platform_support").has("platform.impersonate")).toBe(false);
  });

  it("does not let a platform admin act on a customer's contract (B14)", () => {
    expect(rolePermissions("platform_admin").has("billing.manage")).toBe(false);
    expect(rolePermissions("platform_admin").has("billing.read")).toBe(true);
    expect(rolePermissions("org_owner").has("billing.manage")).toBe(true);
  });

  it("holds nothing for an unknown role", () => {
    expect(rolePermissions("kitchen_god").size).toBe(0);
    expect(rolePermissions(null).size).toBe(0);
    expect(isMembershipRole("org_owner")).toBe(false);
    expect(isMembershipRole("platform_support")).toBe(false);
  });
});

describe("permission resolution", () => {
  it("uses the membership role, not the account role (R1)", () => {
    // Account role manager, membership host: host rights in this restaurant.
    const access = personAccess(user("manager"), REST, membership("host"), null);
    expect(access?.role).toBe("host");
    expect(access?.via).toBe("membership");
    expect(access?.permissions.has("settings.profile")).toBe(false);
    expect(access?.permissions.has("reservations.create")).toBe(true);
  });

  it("gives no access without a membership, an organisation or an entry", () => {
    expect(personAccess(user("manager"), REST, null, null)).toBeNull();
    expect(personAccess(user("platform_admin"), REST, null, null)).toBeNull();
    expect(personAccess(user("org_owner", OTHER_ORG), REST, null, null)).toBeNull();
    expect(personAccess(user("org_owner", null), REST, null, null)).toBeNull();
  });

  it("gives an organisation owner owner rights in the organisation's restaurants (R3)", () => {
    const access = personAccess(user("org_owner", ORG), REST, null, null);
    expect(access?.via).toBe("organisation");
    expect(missingFrom(RESTAURANT_PERMISSIONS, access!.permissions)).toEqual([]);
    // A lower membership does not cut that down.
    const withHost = personAccess(user("org_owner", ORG), REST, membership("host"), null);
    expect(withHost?.permissions.has("billing.manage")).toBe(true);
  });

  it("does not let an organisation owner into a restaurant without an organisation", () => {
    expect(organisationEntryPermissions(user("org_owner", ORG), null)).toBeNull();
  });

  it("does not let a restaurant-level account use the organisation path", () => {
    expect(organisationEntryPermissions(user("restaurant_owner", ORG), ORG)).toBeNull();
    expect(organisationEntryPermissions(user("platform_admin", ORG), ORG)).toBeNull();
  });

  it("uses a custom role instead of the built-in role", () => {
    const m = membership("viewer", ["reservations.read", "guests.read", "tables.manage"]);
    expect([...membershipPermissions(m)].sort()).toEqual(
      ["guests.read", "reservations.read", "tables.manage"].sort(),
    );
    const access = personAccess(user("host"), REST, m, null);
    expect(access?.role).toBe("custom");
    expect(access?.customRole?.name).toBe("Schichtleitung");
  });

  it("keeps a custom role inside the restaurant whatever the column holds (R7)", () => {
    const m = membership("viewer", [
      "reservations.read",
      "platform.impersonate",
      "org.users.manage",
      "made.up",
    ]);
    expect([...membershipPermissions(m)]).toEqual(["reservations.read"]);
  });

  it("falls back to the built-in role when the custom role is gone", () => {
    const orphaned: MembershipRow = { ...membership("viewer", []), customRoleName: null };
    const access = personAccess(user("host"), REST, orphaned, null);
    expect(access?.role).toBe("viewer");
    expect([...access!.permissions].sort()).toEqual([...rolePermissions("viewer")].sort());
  });

  it("honours a platform entry only for its restaurant, mode and lifetime", () => {
    const future = new Date(Date.now() + 60_000);
    const admin = user("platform_admin");
    const ok = personAccess(admin, REST, null, { restaurantId: REST.id, mode: "admin", expiresAt: future });
    expect(ok?.via).toBe("impersonation");
    expect(ok?.permissions.has("settings.profile")).toBe(true);
    expect(ok?.permissions.has("billing.manage")).toBe(false);

    const elsewhere = { restaurantId: "66666666-6666-4666-8666-666666666666", mode: "admin" as const, expiresAt: future };
    expect(personAccess(admin, REST, null, elsewhere)).toBeNull();
    const expired = { restaurantId: REST.id, mode: "admin" as const, expiresAt: new Date(Date.now() - 1) };
    expect(personAccess(admin, REST, null, expired)).toBeNull();
    // An entry is worth nothing to an account that may not impersonate.
    expect(
      personAccess(user("manager"), REST, null, { restaurantId: REST.id, mode: "admin", expiresAt: future }),
    ).toBeNull();
  });

  it("makes a support entry read-only", () => {
    const support = user("platform_support");
    expect(platformEntryPermissions(support, "admin")).toBeNull();
    const set = platformEntryPermissions(support, "support")!;
    expect(set.size).toBeGreaterThan(10);
    for (const p of set) expect(READ_PERMISSIONS.has(p), p).toBe(true);
    const access = personAccess(support, REST, null, {
      restaurantId: REST.id,
      mode: "support",
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect(access?.via).toBe("support");
    expect(access?.permissions.has("reservations.create")).toBe(false);
  });

  it("gives organisation permissions only to an account that has an organisation", () => {
    expect(accountPermissions(user("org_owner", ORG)).has("org.users.manage")).toBe(true);
    expect(accountPermissions(user("org_owner", null)).size).toBe(0);
    expect(accountPermissions(user("manager", ORG)).size).toBe(0);
    const admin = accountPermissions(user("platform_admin"));
    expect(admin.has("platform.users.manage")).toBe(true);
    for (const p of admin) expect(PERMISSIONS[p].scope, p).toBe("platform");
  });

  it("cuts a device down to the device limit and its own set (R8)", () => {
    const owner = restaurantPermissionsOfRole("restaurant_owner");
    const unlimited = devicePermissions(owner, null);
    expect(unlimited.has("reservations.create")).toBe(true);
    for (const p of ["billing.manage", "apikeys.manage", "webhooks.read", "staff.manage", "roles.manage", "settings.profile", "devices.pair"] as const) {
      expect(unlimited.has(p), p).toBe(false);
    }
    const limited = devicePermissions(owner, ["reservations.read", "tables.set_status", "billing.manage"]);
    expect([...limited].sort()).toEqual(["reservations.read", "tables.set_status"]);
    // The device set cannot add what the person does not hold.
    const viewer = restaurantPermissionsOfRole("viewer");
    expect([...devicePermissions(viewer, ["reservations.read", "reservations.create"])]).toEqual([
      "reservations.read",
    ]);
    expect(devicePermissions(owner, []).size).toBe(0);
  });

  it("limits an API key to scopes a key may carry", () => {
    expect([...apiKeyPermissions(["api.restaurants.read", "billing.manage", "staff.manage"])]).toEqual([
      "api.restaurants.read",
    ]);
  });

  it("limits an OAuth token to its scopes and to what the granter still holds", () => {
    const host = restaurantPermissionsOfRole("host");
    expect([...oauthPermissions("restaurants", host)].sort()).toEqual(
      ["api.availability.read", "api.restaurants.read"].sort(),
    );
    expect(oauthPermissions("anything", host).size).toBe(0);
    expect(oauthPermissions("", host).size).toBe(0);
    // The granter was demoted to a role without reservations.create.
    const viewer = restaurantPermissionsOfRole("viewer");
    expect([...oauthPermissions("reservations", viewer)]).toEqual(["reservations.read"]);
  });
});

describe("OAuth scopes", () => {
  it("accepts the known scopes and refuses unknown ones (R9)", () => {
    expect(parseRequestedScopes("restaurants reservations")).toEqual({
      ok: true,
      scopes: ["restaurants", "reservations"],
    });
    expect(parseRequestedScopes("reservations+restaurants")).toMatchObject({ ok: true });
    expect(parseRequestedScopes("restaurants admin")).toEqual({ ok: false, unknown: ["admin"] });
    expect(parseRequestedScopes("")).toEqual({ ok: true, scopes: [] });
  });

  it("maps scopes to permissions an OAuth token may hold", () => {
    for (const p of permissionsOfScopeString("restaurants reservations")) {
      expect(OAUTH_PERMISSIONS.has(p), p).toBe(true);
    }
  });
});

describe("selection cookies", () => {
  const userId = "77777777-7777-4777-8777-777777777777";
  process.env.AUTH_SECRET ||= "unit-test-secret";

  it("accepts a selection only for the account it was written for", () => {
    expect(decodeSelection(`${userId}.${REST.id}`, userId)).toBe(REST.id);
    expect(decodeSelection(`${userId}.${REST.id}`, "88888888-8888-4888-8888-888888888888")).toBeNull();
    expect(decodeSelection(REST.id, userId)).toBeNull();
    expect(decodeSelection(`${userId}.not-a-uuid`, userId)).toBeNull();
    expect(decodeSelection(undefined, userId)).toBeNull();
  });

  it("round-trips a platform entry and rejects tampering, other accounts and expiry", () => {
    const entry = { restaurantId: REST.id, mode: "admin" as const, expiresAt: new Date(Date.now() + 60_000) };
    const value = encodePlatformEntry(userId, entry)!;
    expect(decodePlatformEntry(value, userId)).toEqual(entry);
    expect(decodePlatformEntry(value, "88888888-8888-4888-8888-888888888888")).toBeNull();
    expect(decodePlatformEntry(value, userId, Date.now() + 120_000)).toBeNull();

    const [payload, mac] = value.split(".");
    const forged = Buffer.from(
      JSON.stringify({ u: userId, r: "66666666-6666-4666-8666-666666666666", m: "admin", e: Date.now() + 60_000 }),
    ).toString("base64url");
    expect(decodePlatformEntry(`${forged}.${mac}`, userId)).toBeNull();
    expect(decodePlatformEntry(`${payload}.AAAA`, userId)).toBeNull();
    expect(decodePlatformEntry(REST.id, userId)).toBeNull();
  });
});

describe("day plan", () => {
  // 2026-07-15 is summer time: Berlin is UTC+2.
  it("covers today, and yesterday too before 06:00 in the restaurant", () => {
    expect(dayPlanWindowAt(new Date("2026-07-15T12:00:00Z"))).toMatchObject({ to: expect.any(String) });
    const noon = dayPlanWindowAt(new Date("2026-07-15T10:00:00Z"));
    expect(noon.from).toBe(noon.to);
    const night = dayPlanWindowAt(new Date("2026-07-15T01:30:00Z")); // 03:30 in Berlin
    expect(night.from < night.to).toBe(true);
  });

  it("limits dates only for callers without reservations.read_all", () => {
    const dayOnly = can(["reservations.read"]);
    const everything = can(["reservations.read", "reservations.read_all"]);
    const now = new Date();
    const today = dayPlanWindowAt(now).to;
    expect(canSeeReservationDate(dayOnly, today, now)).toBe(true);
    expect(canSeeReservationDate(dayOnly, "2020-01-01", now)).toBe(false);
    expect(canSeeReservationDate(dayOnly, "2099-01-01", now)).toBe(false);
    expect(canSeeReservationDate(everything, "2020-01-01", now)).toBe(true);
    expect(clampToReservationWindow(everything, "2020-01-01", "2030-01-01", now)).toEqual({
      from: "2020-01-01",
      to: "2030-01-01",
    });
    expect(clampToReservationWindow(dayOnly, "2020-01-01", "2030-01-01", now)).toEqual(
      dayPlanWindowAt(now),
    );
    expect(clampToReservationWindow(dayOnly, "2020-01-01", "2020-12-31", now)).toBeNull();
  });

  it("shows only the guest's name without guests.read", () => {
    const guest = { id: "g1", firstName: "Anna", lastName: "Schmidt", email: "anna@example.com", phone: "0170" };
    expect(guestOnReservation(can(["reservations.read"]), guest)).toEqual({
      id: "g1",
      firstName: "Anna",
      lastName: "Schmidt",
    });
    expect(guestOnReservation(can(["reservations.read", "guests.read"]), guest)).toBe(guest);
    expect(guestOnReservation(can([]), null)).toBeNull();
  });
});

describe("route manifest", () => {
  it("names only catalogue permissions and has no duplicate entries", () => {
    const seen = new Set<string>();
    for (const entry of ROUTE_MANIFEST) {
      const key = `${entry.method} ${entry.path}`;
      expect(seen.has(key), key).toBe(false);
      seen.add(key);
      if (entry.access.kind === "permission") {
        expect(entry.access.anyOf.length, key).toBeGreaterThan(0);
        for (const p of entry.access.anyOf) expect(isPermission(p), `${key}: ${p}`).toBe(true);
      }
      for (const probe of entry.probes ?? []) {
        for (const p of probe.needs) expect(isPermission(p), `${key}: ${p}`).toBe(true);
      }
    }
  });

  it("does not mix restaurant keys with keys above the restaurant in one gate", () => {
    for (const entry of ROUTE_MANIFEST) {
      if (entry.access.kind !== "permission") continue;
      const scopes = new Set(entry.access.anyOf.map((p) => PERMISSIONS[p].scope === "restaurant"));
      expect(scopes.size, `${entry.method} ${entry.path}`).toBe(1);
    }
  });

  it("opens every admin permission to at least one built-in role", () => {
    for (const p of ALL_PERMISSIONS) {
      const holders = BUILT_IN_ROLE_KEYS.filter((r) => BUILT_IN_ROLES[r].permissions.includes(p as never));
      expect(holders.length, p).toBeGreaterThan(0);
    }
  });
});
