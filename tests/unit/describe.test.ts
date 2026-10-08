import { describe, expect, it } from "vitest";
import {
  API_KEY_PERMISSIONS,
  DEVICE_PERMISSIONS,
  PERMISSIONS,
  RESTAURANT_PERMISSIONS,
  type Permission,
} from "@/lib/permissions/catalogue";
import {
  API_SCOPES_IN_USE,
  DEVICE_PERMISSION_LIST,
  DEVICE_PRESETS,
  PERMISSION_REQUIRES,
  accessErrorMessage,
  allRequirementsOf,
  blockedBy,
  devicePresetOf,
  effectiveDevicePermissions,
  groupPermissions,
  missingRequirements,
  summarisePermissions,
  togglePermission,
} from "@/lib/permissions/describe";
import { BUILT_IN_ROLES, MEMBERSHIP_ROLES, restaurantPermissionsOfRole } from "@/lib/permissions/roles";
import { ROUTE_MANIFEST } from "@/lib/permissions/route-manifest";
import { devicePermissions } from "@/lib/permissions/access";

const ALL = new Set<Permission>(RESTAURANT_PERMISSIONS);

describe("permission dependencies", () => {
  it("only name restaurant permissions, and never a permission itself", () => {
    for (const [key, needs] of Object.entries(PERMISSION_REQUIRES)) {
      expect(PERMISSIONS[key as Permission].scope, key).toBe("restaurant");
      for (const p of needs!) {
        expect(PERMISSIONS[p].scope, `${key} -> ${p}`).toBe("restaurant");
        expect(allRequirementsOf(p), `${key} <-> ${p}`).not.toContain(key);
      }
    }
  });

  it("a needed permission never changes data", () => {
    for (const needs of Object.values(PERMISSION_REQUIRES)) {
      for (const p of needs!) expect(PERMISSIONS[p].access, p).toBe("read");
    }
  });

  it("every built-in role is complete: it holds what its permissions need", () => {
    for (const role of MEMBERSHIP_ROLES) {
      expect(missingRequirements(restaurantPermissionsOfRole(role)), role).toEqual([]);
    }
  });

  it("stays inside what a device and an API key may hold", () => {
    for (const p of DEVICE_PERMISSIONS) {
      for (const needed of allRequirementsOf(p)) expect(DEVICE_PERMISSIONS.has(needed), `${p} -> ${needed}`).toBe(true);
    }
    for (const p of API_KEY_PERMISSIONS) {
      for (const needed of allRequirementsOf(p)) expect(API_KEY_PERMISSIONS.has(needed), `${p} -> ${needed}`).toBe(true);
    }
  });

  it("selecting a permission selects what it needs", () => {
    const result = togglePermission(new Set(), "events.signups.manage", true, ALL);
    expect([...result.next].sort()).toEqual(["events.read", "events.signups.manage", "events.signups.read"]);
    expect(result.added.sort()).toEqual(["events.read", "events.signups.read"]);
    expect(result.removed).toEqual([]);
  });

  it("names nothing as added when the needed permission is already selected", () => {
    const result = togglePermission(new Set<Permission>(["guests.read"]), "guests.update", true, ALL);
    expect(result.added).toEqual([]);
    expect(result.next.has("guests.update")).toBe(true);
  });

  it("clearing a needed permission clears what builds on it, and nothing else", () => {
    const start = new Set<Permission>([
      "reservations.read",
      "reservations.update",
      "reservations.cancel",
      "tables.read",
      "tables.set_status",
    ]);
    const result = togglePermission(start, "reservations.read", false, ALL);
    expect([...result.next].sort()).toEqual(["tables.read", "tables.set_status"]);
    expect(result.removed.sort()).toEqual(["reservations.cancel", "reservations.update"]);
  });

  it("reaches across groups: pairing devices needs the team list", () => {
    const result = togglePermission(new Set(), "devices.pair", true, ALL);
    expect(result.next.has("staff.read")).toBe(true);
    expect(result.next.has("devices.read")).toBe(true);
  });

  it("says what stands in the way when a needed permission cannot be picked", () => {
    const available = new Set<Permission>(["reservations.update"]);
    expect(blockedBy("reservations.update", available)).toEqual(["reservations.read"]);
    expect(blockedBy("reservations.read", available)).toEqual([]);
  });

  it("reports a selection that was made without its needs", () => {
    expect(missingRequirements(new Set<Permission>(["guests.update"]))).toEqual([
      { permission: "guests.update", needs: ["guests.read"] },
    ]);
  });
});

describe("groups", () => {
  it("lists every restaurant permission exactly once", () => {
    const rows = groupPermissions(RESTAURANT_PERMISSIONS).flatMap((g) => g.rows.map((r) => r.key));
    expect([...rows].sort()).toEqual([...RESTAURANT_PERMISSIONS].sort());
  });

  it("puts a permission below the one it builds on", () => {
    const events = groupPermissions(RESTAURANT_PERMISSIONS).find((g) => g.key === "events")!;
    const depth = Object.fromEntries(events.rows.map((r) => [r.key, r.depth]));
    expect(depth["events.read"]).toBe(0);
    expect(depth["events.signups.read"]).toBe(1);
    expect(depth["events.signups.manage"]).toBe(2);
    const order = events.rows.map((r) => r.key);
    expect(order.indexOf("events.signups.manage")).toBe(order.indexOf("events.signups.read") + 1);
  });

  it("starts at depth 0 when the parent is not offered", () => {
    const groups = groupPermissions(["reservations.update", "reservations.cancel"]);
    expect(groups[0].rows.map((r) => r.depth)).toEqual([0, 0]);
  });
});

describe("summaries", () => {
  it("calls a fully held group „Alles“ and names what an owner lacks nowhere", () => {
    const summary = summarisePermissions(BUILT_IN_ROLES.restaurant_owner.permissions);
    expect(summary.without).toEqual([]);
    expect(summary.groups.find((g) => g.key === "reservations")?.text).toBe("Alles");
  });

  it("spells out a partly held group and lists the groups without access", () => {
    const summary = summarisePermissions(BUILT_IN_ROLES.service.permissions);
    expect(summary.groups.find((g) => g.key === "reservations")?.text).toBe("Tagesplan ansehen, Status ändern");
    expect(summary.groups.find((g) => g.key === "loyalty")?.text).toBe(
      "Karten scannen, Stempel oder Punkte gutschreiben",
    );
    expect(summary.without).toContain("Abrechnung");
    expect(summary.without).toContain("Team und Rollen");
  });

  it("has a text for every group a role holds something in", () => {
    for (const role of MEMBERSHIP_ROLES) {
      for (const group of summarisePermissions(BUILT_IN_ROLES[role].permissions).groups) {
        expect(group.text.length, `${role} ${group.key}`).toBeGreaterThan(0);
      }
    }
  });

  it("only speaks about the groups of the given universe", () => {
    const summary = summarisePermissions(BUILT_IN_ROLES.restaurant_owner.permissions, DEVICE_PERMISSION_LIST);
    const labels = [...summary.groups.map((g) => g.label), ...summary.without];
    expect(labels).not.toContain("Abrechnung");
    expect(labels).not.toContain("Team und Rollen");
    expect(labels).not.toContain("Integrationen");
  });
});

describe("device presets", () => {
  it("contain only what a device may hold", () => {
    for (const preset of DEVICE_PRESETS) {
      for (const p of preset.permissions ?? []) expect(DEVICE_PERMISSIONS.has(p), `${preset.key} ${p}`).toBe(true);
    }
  });

  it("Service and Empfang match the roles of the same name on a device", () => {
    const service = DEVICE_PRESETS.find((p) => p.key === "service")!;
    const host = DEVICE_PRESETS.find((p) => p.key === "host")!;
    expect([...service.permissions!].sort()).toEqual(
      [...devicePermissions(restaurantPermissionsOfRole("service"), null)].sort(),
    );
    expect([...host.permissions!].sort()).toEqual(
      [...devicePermissions(restaurantPermissionsOfRole("host"), null)].sort(),
    );
  });

  it("recognises a stored set", () => {
    expect(devicePresetOf(null)).toBe("lead");
    expect(devicePresetOf(DEVICE_PRESETS[0].permissions)).toBe("service");
    expect(devicePresetOf([...DEVICE_PRESETS[1].permissions!].reverse())).toBe("host");
    expect(devicePresetOf(["reservations.read"])).toBe("custom");
  });

  it("gives a device what the server gives it", () => {
    for (const role of MEMBERSHIP_ROLES) {
      for (const preset of DEVICE_PRESETS) {
        const role_ = restaurantPermissionsOfRole(role);
        expect(effectiveDevicePermissions(role_, preset.permissions).sort(), `${role} ${preset.key}`).toEqual(
          [...devicePermissions(role_, preset.permissions)].sort(),
        );
      }
    }
  });

  it("never gives a device billing, keys, webhooks, team, roles or settings changes", () => {
    const never = RESTAURANT_PERMISSIONS.filter((p) =>
      /^(billing|apikeys|webhooks|staff|roles|devices|audit)\.|^settings\.(profile|hours|booking_rules|booking_page)$/.test(p),
    );
    expect(never.length).toBeGreaterThan(10);
    const owner = effectiveDevicePermissions(restaurantPermissionsOfRole("restaurant_owner"), null);
    for (const p of never) expect(owner, p).not.toContain(p);
  });
});

describe("API scopes in use", () => {
  it("are exactly what the routes of the public API ask for", () => {
    const asked = new Set<Permission>();
    for (const entry of ROUTE_MANIFEST) {
      if (entry.api && entry.access.kind === "permission") entry.access.anyOf.forEach((p) => asked.add(p));
    }
    expect([...asked].sort()).toEqual([...API_SCOPES_IN_USE].sort());
  });

  it("can be carried by a key", () => {
    for (const p of API_SCOPES_IN_USE) expect(API_KEY_PERMISSIONS.has(p), p).toBe(true);
  });
});

describe("refusals in German", () => {
  const codes = [
    "CANNOT_GRANT",
    "CANNOT_MANAGE_MEMBER",
    "LAST_OWNER",
    "ROLE_IN_USE",
    "ROLE_NAME_TAKEN",
    "PERMISSION_OUT_OF_SCOPE",
    "INVALID_ROLE",
    "NO_RESTAURANT",
    "TENANT_LOCKED",
    "ALREADY_MEMBER",
    "ALREADY_ACTIVE",
    "OWN_ROLE",
    "OWN_MEMBERSHIP",
    "UNKNOWN_PERMISSION",
    "NOT_A_DEVICE_PERMISSION",
    "NOT_AN_API_KEY_PERMISSION",
    "FORBIDDEN",
    "NOT_FOUND",
    "UNAUTHENTICATED",
  ];

  it("has its own sentence for every code, in formal German", () => {
    const seen = new Set<string>();
    for (const code of codes) {
      const text = accessErrorMessage(400, { code, error: "ignored english text" });
      expect(text, code).not.toContain("ignored");
      expect(text.length, code).toBeGreaterThan(30);
      expect(text, code).not.toMatch(/\b(du|dein|deine|dir|dich)\b/i);
      seen.add(text);
    }
    expect(seen.size).toBe(codes.length);
  });

  it("names the missing permissions by their labels", () => {
    const text = accessErrorMessage(403, { code: "CANNOT_GRANT", missing: ["billing.manage", "roles.manage"] });
    expect(text).toContain("Tarif ändern, Zahlungsdaten verwalten, kündigen");
    expect(text).toContain("Eigene Rollen anlegen, bearbeiten und löschen");
    expect(text).not.toContain("billing.manage");
  });

  it("says how many people still hold a role", () => {
    expect(accessErrorMessage(409, { code: "ROLE_IN_USE", members: 1 })).toContain("Eine Person");
    expect(accessErrorMessage(409, { code: "ROLE_IN_USE", members: 3 })).toContain("3 Personen");
  });

  it("keeps a German server message and replaces an English one", () => {
    expect(accessErrorMessage(400, { error: "E-Mail-Adresse ist ungültig" })).toBe("E-Mail-Adresse ist ungültig");
    expect(accessErrorMessage(400, { error: "Name is required and must be at most 100 characters" })).not.toContain(
      "required",
    );
    expect(accessErrorMessage(500, null)).toContain("nicht funktioniert");
    expect(accessErrorMessage(429, {})).toContain("zu viele Versuche");
  });
});
