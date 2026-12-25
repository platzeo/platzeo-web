/**
 * The two decisions an archived restaurant changes, without a database:
 *
 *  - lib/billing/gate.ts: no online booking of any kind, whatever the
 *    organisation's billing state is;
 *  - lib/permissions/tenant.ts: everybody keeps what their role reads and
 *    can still look after the bookings that exist (confirm, change, cancel;
 *    findings V2M-A4 and FA-4) and the staff-app tablets they do it on
 *    (S2SC-07); every other write is refused, except the subscription for
 *    an owner. The public API stays closed.
 */
import { describe, expect, it, vi } from "vitest";

// Both modules import the database client for their loaders; nothing here
// calls those.
vi.mock("@/lib/db", () => ({ db: {} }));

import { ARCHIVED_STATUS, bookingGate, tenantLockout } from "@/lib/billing/gate";
import { orphanBillingState, resolveBillingState, type OrganisationRow } from "@/lib/billing/state";
import { PERMISSIONS, READ_PERMISSIONS, type Permission } from "@/lib/permissions/catalogue";
import { restaurantPermissionsOfRole } from "@/lib/permissions/roles";
import { apiKeyPermissions, devicePermissions, oauthPermissions } from "@/lib/permissions/access";
import {
  ARCHIVED_CLOSED_MESSAGE,
  ARCHIVED_NO_NEW_BOOKING_MESSAGE,
  ARCHIVED_READ_ONLY_MESSAGE,
  allowedWhileArchived,
  archivedAccess,
  archivedBookingRefusal,
  tenantGate,
} from "@/lib/permissions/tenant";

/** The writes that stay open: looking after the bookings an archived restaurant still has. */
const BOOKING_CARE: Permission[] = [
  "reservations.status",
  "reservations.update",
  "reservations.cancel",
  "events.signups.manage",
  "resources.bookings.update",
  "payments.manage",
  // Guests still have money on its vouchers.
  "vouchers.manage",
];

/**
 * The bookings are worked on from the staff app too, so a tablet can still be
 * paired, locked or removed (S2SC-07, replaces "no device can be paired").
 */
const DEVICE_CARE: Permission[] = ["devices.pair", "devices.manage"];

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

  it("owners and the team keep what their role reads", () => {
    const r = { status: ARCHIVED_STATUS };
    expect(archivedAccess(r, "membership", perms("restaurant_owner"))).toBe("read_only");
    expect(archivedAccess(r, "organisation", perms("org_owner"))).toBe("read_only");
    for (const role of ["manager", "host", "service", "viewer", "accountant"]) {
      expect(archivedAccess(r, "membership", perms(role)), role).toBe("read_only");
    }
  });

  it("is closed for somebody who holds nothing that works there", () => {
    const r = { status: ARCHIVED_STATUS };
    expect(archivedAccess(r, "membership", new Set<Permission>())).toBe("closed");
    expect(archivedAccess(r, "membership", new Set<Permission>(["reservations.create", "tables.manage"]))).toBe("closed");
  });

  it("platform staff inside it read, whatever they hold", () => {
    const r = { status: ARCHIVED_STATUS };
    expect(archivedAccess(r, "impersonation", perms("platform_admin"))).toBe("read_only");
    expect(archivedAccess(r, "support", new Set<Permission>())).toBe("read_only");
  });

  it("a staff-app device keeps what its set reads, without the subscription", () => {
    const device = devicePermissions(perms("restaurant_owner"), null);
    expect(device.has("billing.manage")).toBe(false);
    expect(archivedAccess({ status: ARCHIVED_STATUS }, "membership", device)).toBe("read_only");
    // Cut down to the day plan: still enough to look the booking up.
    const dayPlan = devicePermissions(perms("host"), ["reservations.read", "tables.read"]);
    expect(archivedAccess({ status: ARCHIVED_STATUS }, "membership", dayPlan)).toBe("read_only");
  });

  it("the public API stays closed: an API key and an OAuth token open nothing", () => {
    const r = { status: ARCHIVED_STATUS };
    const key = apiKeyPermissions(["api.restaurants.read", "api.availability.read"]);
    expect(key.size).toBe(2);
    expect(archivedAccess(r, "api_key", key)).toBe("closed");
    // A token acts through its person's membership and holds only api.* keys.
    const token = oauthPermissions("restaurants", perms("restaurant_owner"));
    expect(token.size).toBeGreaterThan(0);
    expect(archivedAccess(r, "membership", token)).toBe("closed");
  });

  it("allows every read permission, the subscription, looking after existing bookings and the tablets, and no other write", () => {
    for (const key of Object.keys(PERMISSIONS) as Permission[]) {
      const expected =
        READ_PERMISSIONS.has(key) || key === "billing.manage" || BOOKING_CARE.includes(key) || DEVICE_CARE.includes(key);
      expect(allowedWhileArchived(key), key).toBe(expected);
    }
    expect(allowedWhileArchived("reservations.create")).toBe(false);
    expect(allowedWhileArchived("resources.bookings.delete")).toBe(false);
    expect(allowedWhileArchived("events.manage")).toBe(false);
    expect(allowedWhileArchived("settings.profile")).toBe(false);
    expect(allowedWhileArchived("staff.manage")).toBe(false);
    expect(allowedWhileArchived("reservations.read")).toBe(true);
    expect(allowedWhileArchived("reservations.cancel")).toBe(true);
    expect(allowedWhileArchived("devices.pair")).toBe(true);
    expect(allowedWhileArchived("devices.manage")).toBe(true);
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

  it("lets the team read and look after the bookings that exist", async () => {
    for (const permission of ["reservations.read", "tables.read", "reservations.status", "reservations.cancel"] as const) {
      expect(await tenantGate(restaurant(ARCHIVED_STATUS), "membership", permission, host), permission).toBeNull();
    }
    for (const permission of BOOKING_CARE) {
      expect(await tenantGate(restaurant(ARCHIVED_STATUS), "membership", permission, owner), permission).toBeNull();
    }
  });

  it("refuses the team every other write with the sentence that says what is left", async () => {
    const refused = await tenantGate(restaurant(ARCHIVED_STATUS), "membership", "tables.manage", owner);
    expect(await body(refused)).toEqual({ error: ARCHIVED_READ_ONLY_MESSAGE, code: "RESTAURANT_ARCHIVED", readOnly: true });
    // A new reservation is refused before the billing rules are even asked.
    const create = await tenantGate(restaurant(ARCHIVED_STATUS), "membership", "reservations.create", host);
    expect(create?.status).toBe(403);
    expect(await body(create)).toMatchObject({ code: "RESTAURANT_ARCHIVED", readOnly: true });
  });

  it("refuses an API key everything with the plain sentence", async () => {
    const key = apiKeyPermissions(["api.restaurants.read", "api.availability.read"]);
    const refused = await tenantGate(restaurant(ARCHIVED_STATUS), "api_key", "api.availability.read", key);
    expect(refused?.status).toBe(403);
    expect(await body(refused)).toEqual({ error: ARCHIVED_CLOSED_MESSAGE, code: "RESTAURANT_ARCHIVED", readOnly: false });
  });

  it("the routes that share a permission with a change route refuse a new booking themselves", async () => {
    expect(archivedBookingRefusal({ status: "active" })).toBeNull();
    expect(archivedBookingRefusal({ status: "suspended" })).toBeNull();
    const refused = archivedBookingRefusal({ status: ARCHIVED_STATUS });
    expect(refused?.status).toBe(403);
    expect(await body(refused)).toEqual({
      error: ARCHIVED_NO_NEW_BOOKING_MESSAGE,
      code: "RESTAURANT_ARCHIVED",
      readOnly: true,
    });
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

  it("a lock set before the platform archived the restaurant still holds for the team", async () => {
    const lockedThenArchived = { ...restaurant(ARCHIVED_STATUS), statusBeforeArchive: "suspended" };
    for (const permission of ["reservations.read", "reservations.cancel"] as const) {
      const refused = await tenantGate(lockedThenArchived, "membership", permission, owner);
      expect(refused?.status, permission).toBe(403);
      expect((await refused!.json()).code).toBe("TENANT_LOCKED");
    }
    // Platform staff who entered it still read, as in any locked restaurant.
    expect(await tenantGate(lockedThenArchived, "impersonation", "guests.read", owner)).toBeNull();
    // Archived out of any other state: open to the team as before.
    const wasActive = { ...restaurant(ARCHIVED_STATUS), statusBeforeArchive: "active" };
    expect(await tenantGate(wasActive, "membership", "reservations.read", owner)).toBeNull();
  });

  it("the sentences are German and address staff formally", () => {
    for (const text of [ARCHIVED_CLOSED_MESSAGE, ARCHIVED_READ_ONLY_MESSAGE, ARCHIVED_NO_NEW_BOOKING_MESSAGE]) {
      expect(text).toMatch(/archiviert/);
      expect(text).not.toMatch(/\b(du|dein|dir|dich)\b/i);
    }
  });
});
