/**
 * The two decisions an archived restaurant changes, without a database:
 *
 *  - lib/billing/gate.ts: no online booking of any kind, whatever the
 *    organisation's billing state is;
 *  - lib/permissions/tenant.ts: read-only for owners and for platform staff
 *    inside it, closed for everybody else, with the subscription as the one
 *    thing an owner can still manage.
 */
import { describe, expect, it, vi } from "vitest";

// Both modules import the database client for their loaders; nothing here
// calls those.
vi.mock("@/lib/db", () => ({ db: {} }));

import { ARCHIVED_STATUS, bookingGate, tenantLockout } from "@/lib/billing/gate";
import { orphanBillingState, resolveBillingState, type OrganisationRow } from "@/lib/billing/state";
import { PERMISSIONS, READ_PERMISSIONS, type Permission } from "@/lib/permissions/catalogue";
import { restaurantPermissionsOfRole } from "@/lib/permissions/roles";
import { devicePermissions } from "@/lib/permissions/access";
import {
  ARCHIVED_CLOSED_MESSAGE,
  ARCHIVED_READ_ONLY_MESSAGE,
  allowedWhileArchived,
  archivedAccess,
  tenantGate,
} from "@/lib/permissions/tenant";

const NOW = new Date("2026-10-08T10:00:00Z");

function org(overrides: Partial<OrganisationRow> = {}): OrganisationRow {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Testwirtschaft GmbH",
    plan: "pro",
    billingEmail: "rechnung@platzeo-test.example",
    billingStatus: "active",
    trialEndsAt: null,
    billingExempt: false,
    foundingPartner: false,
    stripeCustomerId: "cus_test",
    stripeSubscriptionId: "sub_test",
    stripeSubscriptionStatus: "active",
    stripeSyncedAt: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    pendingPlan: null,
    pendingPlanFrom: null,
    pendingKeepRestaurants: null,
    pastDueSince: null,
    pausedAt: null,
    pausedReason: null,
    addonLoyalty: false,
    addonLoyaltyEndedAt: null,
    packCredits: 0,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  } as OrganisationRow;
}

const restaurant = (status: string) => ({
  id: "00000000-0000-4000-8000-0000000000aa",
  name: "Alte Post",
  slug: "alte-post",
  orgId: "00000000-0000-4000-8000-000000000001",
  status,
});

describe("bookingGate for an archived restaurant", () => {
  const open = { bookingPageActive: true, status: "active", overPlanLimit: false };
  const archived = { ...open, status: ARCHIVED_STATUS };

  it("is closed for table bookings and for events and activities, in every billing state", () => {
    const states = [
      resolveBillingState(org(), NOW),
      resolveBillingState(org({ billingExempt: true }), NOW),
      resolveBillingState(org({ billingStatus: "trialing", stripeSubscriptionId: null, trialEndsAt: new Date("2026-10-20T00:00:00Z") }), NOW),
      orphanBillingState(),
    ];
    for (const state of states) {
      expect(bookingGate(open, state, null, "table")).toEqual({ open: true });
      expect(bookingGate(archived, state, null, "table")).toEqual({ open: false, reason: "archived" });
      expect(bookingGate(archived, state, null, "extra")).toEqual({ open: false, reason: "archived" });
    }
  });

  it("names the archive before the restaurant's own switch and before a pause", () => {
    const paused = resolveBillingState(org({ billingStatus: "cancelled", stripeSubscriptionId: null, pausedAt: NOW }), NOW);
    expect(bookingGate({ ...archived, bookingPageActive: false }, paused, null)).toEqual({ open: false, reason: "archived" });
  });

  it("is not a platform lock", () => {
    expect(tenantLockout({ status: ARCHIVED_STATUS })).toBeNull();
    expect(tenantLockout({ status: "suspended" })).toBe("platform_lock");
  });
});

describe("who can still open an archived restaurant", () => {
  const perms = (role: string) => restaurantPermissionsOfRole(role);

  it("nothing changes for a restaurant that is not archived", () => {
    for (const status of ["active", "setup", "trial", "suspended"]) {
      expect(archivedAccess({ status }, "membership", perms("host"))).toBeNull();
    }
  });

  it("owners read, everybody else is closed out", () => {
    const r = { status: ARCHIVED_STATUS };
    expect(archivedAccess(r, "membership", perms("restaurant_owner"))).toBe("read_only");
    expect(archivedAccess(r, "organisation", perms("org_owner"))).toBe("read_only");
    for (const role of ["manager", "host", "service", "viewer", "accountant"]) {
      expect(archivedAccess(r, "membership", perms(role)), role).toBe("closed");
    }
  });

  it("platform staff inside it read, whatever they hold", () => {
    const r = { status: ARCHIVED_STATUS };
    expect(archivedAccess(r, "impersonation", perms("platform_admin"))).toBe("read_only");
    expect(archivedAccess(r, "support", new Set<Permission>())).toBe("read_only");
  });

  it("a staff-app device is always closed out, also the owner's", () => {
    const device = devicePermissions(perms("restaurant_owner"), null);
    expect(device.has("billing.manage")).toBe(false);
    expect(archivedAccess({ status: ARCHIVED_STATUS }, "membership", device)).toBe("closed");
  });

  it("allows every read permission and the subscription, and no other write", () => {
    for (const key of Object.keys(PERMISSIONS) as Permission[]) {
      const expected = READ_PERMISSIONS.has(key) || key === "billing.manage";
      expect(allowedWhileArchived(key), key).toBe(expected);
    }
    expect(allowedWhileArchived("reservations.create")).toBe(false);
    expect(allowedWhileArchived("settings.profile")).toBe(false);
    expect(allowedWhileArchived("staff.manage")).toBe(false);
    expect(allowedWhileArchived("reservations.read")).toBe(true);
  });
});

describe("tenantGate for an archived restaurant", () => {
  const body = async (res: Response | null) => (res ? ((await res.json()) as Record<string, unknown>) : null);
  const owner = restaurantPermissionsOfRole("restaurant_owner");
  const host = restaurantPermissionsOfRole("host");

  it("lets an owner read and refuses a write with the read-only sentence", async () => {
    expect(await tenantGate(restaurant(ARCHIVED_STATUS), "membership", "reservations.read", owner)).toBeNull();
    expect(await tenantGate(restaurant(ARCHIVED_STATUS), "membership", "audit.read", owner)).toBeNull();
    const refused = await tenantGate(restaurant(ARCHIVED_STATUS), "membership", "settings.profile", owner);
    expect(refused?.status).toBe(403);
    expect(await body(refused)).toEqual({ error: ARCHIVED_READ_ONLY_MESSAGE, code: "RESTAURANT_ARCHIVED", readOnly: true });
  });

  it("refuses staff everything, reading included, with the plain sentence", async () => {
    for (const permission of ["reservations.read", "tables.read", "reservations.status"] as const) {
      const refused = await tenantGate(restaurant(ARCHIVED_STATUS), "membership", permission, host);
      expect(refused?.status, permission).toBe(403);
      expect(await body(refused), permission).toEqual({
        error: ARCHIVED_CLOSED_MESSAGE,
        code: "RESTAURANT_ARCHIVED",
        readOnly: false,
      });
    }
  });

  it("is closed for a caller whose permissions are not passed (fails closed)", async () => {
    const refused = await tenantGate(restaurant(ARCHIVED_STATUS), "membership", "reservations.read");
    expect((await body(refused))?.code).toBe("RESTAURANT_ARCHIVED");
  });

  it("keeps platform staff read-only inside it", async () => {
    const admin = restaurantPermissionsOfRole("platform_admin");
    expect(await tenantGate(restaurant(ARCHIVED_STATUS), "impersonation", "guests.read", admin)).toBeNull();
    const refused = await tenantGate(restaurant(ARCHIVED_STATUS), "impersonation", "tables.manage", admin);
    expect((await body(refused))?.readOnly).toBe(true);
  });

  it("a platform lock still wins, and says so", async () => {
    const refused = await tenantGate(restaurant("suspended"), "membership", "reservations.read", owner);
    expect((await body(refused))?.code).toBe("TENANT_LOCKED");
  });

  it("the sentences are German and address staff formally", () => {
    for (const text of [ARCHIVED_CLOSED_MESSAGE, ARCHIVED_READ_ONLY_MESSAGE]) {
      expect(text).toMatch(/archiviert/);
      expect(text).not.toMatch(/\b(du|dein|dir|dich)\b/i);
    }
  });
});
