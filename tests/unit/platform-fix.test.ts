/**
 * The pure parts behind the platform fixes: the one path to going live, the
 * booking gate's "in setup", the role above the restaurants, the restaurant
 * list's search, paging and numbers, the usage sentence of a paused
 * organisation, and the seed's additions (built in memory, no database).
 */
import { describe, expect, it } from "vitest";
import { bookingGate } from "@/lib/billing/gate";
import { usageText, type BillingOverviewPayload } from "@/lib/billing/page-texts";
import { orphanBillingState } from "@/lib/billing/state";
import { userRoleEnum } from "@/lib/db/schema";
import { buildWorld } from "@/lib/db/seed/build";
import { emptyManifest, emptyRows, type Ctx } from "@/lib/db/seed/context";
import { seedPlatform } from "@/lib/db/seed/platform";
import { createClock } from "@/lib/db/seed/util";
import {
  NEW_RESTAURANT,
  bookingPageOn,
  goLiveColumns,
  goLiveProblem,
  guideSteps,
  statusAfterUnlock,
} from "@/lib/organisation/setup";
import {
  ACCOUNT_LEVELS,
  accountLevelLabel,
  accountLevelOf,
  storedRoleFor,
} from "@/lib/platform/account-roles";
import {
  pageOfRestaurants,
  restaurantMatches,
  summariseRestaurants,
  type PlatformRestaurantRow,
} from "@/lib/platform/restaurants";

describe("going live", () => {
  it("starts every restaurant in setup with the page off", () => {
    expect(NEW_RESTAURANT).toEqual({ status: "setup", bookingPageActive: false, phoneRequired: true });
  });

  it("never calls the page on while the restaurant is in setup", () => {
    // What the platform wizard used to create: setup with the column's default.
    expect(bookingPageOn({ status: "setup", bookingPageActive: true })).toBe(false);
    expect(bookingPageOn({ status: "setup", bookingPageActive: false })).toBe(false);
    expect(bookingPageOn({ status: "active", bookingPageActive: true })).toBe(true);
    expect(bookingPageOn({ status: "active", bookingPageActive: false })).toBe(false);
    expect(bookingPageOn({ status: "trial", bookingPageActive: null })).toBe(true);
  });

  it("lists the last step for a restaurant in setup until it is taken", () => {
    const steps = guideSteps({ status: "setup", hasHours: true, hasTables: true, bookingPageActive: false });
    expect(steps).toEqual([
      { id: "hours", done: true },
      { id: "tables", done: true },
      { id: "bookingPage", done: false },
    ]);
    // In operation there is nothing to nag about, also with the page off.
    expect(guideSteps({ status: "active", hasHours: true, hasTables: true, bookingPageActive: false })).toBeNull();
  });

  it("goes live in one step and ends the setup with it", () => {
    expect(goLiveColumns("setup")).toEqual({ bookingPageActive: true, status: "active" });
    expect(goLiveColumns("active")).toEqual({ bookingPageActive: true });
    expect(goLiveProblem({ hasHours: false, hasTables: true })?.missing).toEqual(["hours"]);
    expect(goLiveProblem({ hasHours: true, hasTables: true })).toBeNull();
  });

  it("gives a restaurant its earlier status back when a lock is lifted", () => {
    const ready = { hasHours: true, hasTables: true };
    const empty = { hasHours: false, hasTables: false };
    expect(statusAfterUnlock("setup", ready)).toBe("setup");
    expect(statusAfterUnlock("active", empty)).toBe("active");
    expect(statusAfterUnlock("trial", ready)).toBe("trial");
    // Without a known earlier status the facts decide; never "suspended" or "archived".
    expect(statusAfterUnlock(null, empty)).toBe("setup");
    expect(statusAfterUnlock(undefined, ready)).toBe("active");
    expect(statusAfterUnlock("suspended", empty)).toBe("setup");
    expect(statusAfterUnlock("archived", ready)).toBe("active");
  });
});

describe("the booking gate", () => {
  const state = orphanBillingState();
  const restaurant = (status: string, bookingPageActive = true) => ({ status, bookingPageActive, overPlanLimit: false });

  it("is closed for a restaurant in setup, for tables and for events, whatever the switch says", () => {
    expect(bookingGate(restaurant("setup"), state, null, "table")).toEqual({ open: false, reason: "setup" });
    expect(bookingGate(restaurant("setup"), state, null, "extra")).toEqual({ open: false, reason: "setup" });
    expect(bookingGate(restaurant("setup", false), state, null)).toEqual({ open: false, reason: "setup" });
  });

  it("keeps the other reasons as they were", () => {
    expect(bookingGate(restaurant("active"), state, null)).toEqual({ open: true });
    expect(bookingGate(restaurant("active", false), state, null)).toEqual({ open: false, reason: "restaurant_off" });
    expect(bookingGate(restaurant("suspended"), state, null)).toEqual({ open: false, reason: "platform_lock" });
    expect(bookingGate(restaurant("archived"), state, null)).toEqual({ open: false, reason: "archived" });
  });
});

describe("the role above the restaurants", () => {
  it("reads every restaurant-level account role as none", () => {
    expect(ACCOUNT_LEVELS).toEqual(["platform_admin", "platform_support", "org_owner", "none"]);
    for (const role of ["restaurant_owner", "manager", "host", "accountant", "service", "viewer", "", "bogus"]) {
      expect(accountLevelOf(role), role).toBe("none");
    }
    expect(accountLevelOf("platform_admin")).toBe("platform_admin");
    expect(accountLevelOf("platform_support")).toBe("platform_support");
    expect(accountLevelOf("org_owner")).toBe("org_owner");
    expect(accountLevelOf(null)).toBe("none");
  });

  it("has German names", () => {
    expect(ACCOUNT_LEVELS.map(accountLevelLabel)).toEqual(["Plattform-Admin", "Plattform-Support", "Organisationsinhaber", "Keine"]);
  });

  it("stores the weakest value when a role above is taken away, and leaves the rest alone", () => {
    expect(storedRoleFor("none", "org_owner")).toBe("viewer");
    expect(storedRoleFor("none", "platform_admin")).toBe("viewer");
    expect(storedRoleFor("none", "manager")).toBe("manager");
    expect(storedRoleFor("org_owner", "host")).toBe("org_owner");
    expect(storedRoleFor("platform_support", "org_owner")).toBe("platform_support");
  });
});

describe("the restaurant list", () => {
  const base: PlatformRestaurantRow = {
    id: "",
    slug: "",
    name: "",
    status: "active",
    city: "Köln",
    ownerEmail: null,
    logoUrl: null,
    orgId: "o1",
    orgName: "Wirtshausgruppe Rhein-Main GmbH",
    orgPlan: "kette",
    orgPlanName: "Max",
    createdAt: "",
    hasHours: true,
    tableCount: 0,
    reservationCount: 0,
    countedThisMonth: 0,
    booking: { open: true, reasons: [], pausedReason: null },
  };
  const make = (i: number, extra: Partial<PlatformRestaurantRow> = {}): PlatformRestaurantRow => ({
    ...base,
    id: `id-${String(i).padStart(3, "0")}`,
    slug: `haus-${i}`,
    name: `Haus ${i}`,
    createdAt: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(),
    reservationCount: i,
    countedThisMonth: 1,
    ...extra,
  });
  const rows = [
    ...Array.from({ length: 30 }, (_, i) => make(i)),
    make(30, { name: "Müllers Stube", status: "setup", booking: { open: false, reasons: ["setup"], pausedReason: null } }),
    make(31, { name: "Gesperrt", status: "suspended", booking: { open: false, reasons: ["platform_lock"], pausedReason: null } }),
    make(32, { name: "Pausiert", booking: { open: false, reasons: ["paused"], pausedReason: "trial_expired" } }),
    make(33, { name: "Winterpause", booking: { open: false, reasons: ["restaurant_off"], pausedReason: null } }),
    make(34, { name: "Im Archiv", status: "archived", booking: { open: false, reasons: ["archived"], pausedReason: null } }),
  ];

  it("counts what the overview counts", () => {
    expect(summariseRestaurants(rows, "Oktober 2026")).toEqual({
      total: 35,
      open: 30,
      closed: 4,
      setup: 1,
      locked: 1,
      archived: 1,
      closedByBilling: 1,
      switchedOff: 1,
      reservations: rows.reduce((sum, r) => sum + r.reservationCount, 0),
      countedThisMonth: 35,
      periodLabel: "Oktober 2026",
    });
  });

  it("finds by name, address, place and organisation, with or without umlauts", () => {
    const stube = rows[30];
    for (const q of ["müllers", "muellers", "Stube mueller", "haus-30", "köln", "wirtshausgruppe", ""]) {
      expect(restaurantMatches(stube, q), q).toBe(true);
    }
    expect(restaurantMatches(stube, "zzz-nichts")).toBe(false);
  });

  it("pages newest first and keeps the numbers of the whole list", () => {
    const first = pageOfRestaurants(rows, "Oktober 2026", { page: 1 });
    expect(first).toMatchObject({ total: 35, page: 1, pageSize: 25, pages: 2 });
    expect(first.rows[0].name).toBe("Im Archiv");
    expect(first.rows).toHaveLength(25);
    const second = pageOfRestaurants(rows, "Oktober 2026", { page: 2 });
    expect(second.rows).toHaveLength(10);
    // A page past the end is the last page, not an empty one.
    expect(pageOfRestaurants(rows, "Oktober 2026", { page: 99 }).page).toBe(2);

    const search = pageOfRestaurants(rows, "Oktober 2026", { query: "zzz-nichts", page: 1 });
    expect(search).toMatchObject({ total: 0, rows: [], pages: 1 });
    expect(search.summary.total).toBe(35);

    expect(pageOfRestaurants(rows, "x", { filter: "closed" }).total).toBe(4);
    expect(pageOfRestaurants(rows, "x", { filter: "setup" }).rows.map((r) => r.name)).toEqual(["Müllers Stube"]);
    expect(pageOfRestaurants(rows, "x", { filter: "archived" }).total).toBe(1);
    expect(pageOfRestaurants(rows, "x", { filter: "open", pageSize: 7 })).toMatchObject({ total: 30, pages: 5, pageSize: 7 });
  });
});

describe("the usage sentence on the billing page", () => {
  const payload = (extra: Record<string, unknown>) =>
    ({
      exempt: false,
      status: "paused",
      bookingPaused: true,
      plan: { id: "pro", name: "Pro" },
      subscription: { exists: true },
      usage: { metered: false, quota: null, period: "2026-10-01", resetAt: "2026-11-01T00:00:00.000Z", countedThisMonth: 0 },
      ...extra,
    }) as unknown as BillingOverviewPayload;

  it("does not tell a paused Pro organisation that its plan has no limit (VB-001)", () => {
    const text = usageText(payload({}));
    expect(text.detail).toBe("Solange die Online-Reservierung pausiert ist, wird nichts gezählt.");
    expect(text.detail).not.toContain("kein Limit");
  });

  it("still says so for the plan that has none", () => {
    const text = usageText(payload({ status: "active", bookingPaused: false, plan: { id: "kette", name: "Max" } }));
    expect(text.detail).toBe("Der Tarif Max hat kein Limit.");
  });
});

describe("seed: invitations and an archived restaurant", () => {
  function world(): Ctx {
    const ctx: Ctx = {
      clock: createClock(new Date("2026-10-08T11:10:00Z")),
      rows: emptyRows(),
      manifest: emptyManifest(),
      availableRoles: new Set<string>(userRoleEnum.enumValues),
      staffPasswordHash: "staff-hash",
      guestPasswordHash: "guest-hash",
      unusablePasswordHash: "unusable-hash",
    };
    buildWorld(ctx);
    seedPlatform(ctx);
    return ctx;
  }

  it("seeds one open, one expired and one declined team invitation at alte-muehle", () => {
    const { rows, clock, manifest } = world();
    const muehle = rows.restaurants.find((r) => r.slug === "alte-muehle")!;
    expect(rows.teamInvitations).toHaveLength(3);
    // "Expired" is pending past its date (lib/team-invitations.ts).
    const states = rows.teamInvitations.map((i) =>
      i.status === "pending" && i.expiresAt.getTime() <= clock.now.getTime() ? "expired" : i.status,
    );
    expect(states.sort()).toEqual(["declined", "expired", "pending"]);
    for (const invitation of rows.teamInvitations) {
      expect(invitation.restaurantId).toBe(muehle.id);
      // The inviter is a seeded account, and the address belongs to nobody.
      expect(rows.users.some((u) => u.id === invitation.invitedBy)).toBe(true);
      expect(rows.users.some((u) => u.email === invitation.email)).toBe(false);
      // Stored hashed, like the app stores it.
      expect(invitation.token).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(manifest.secrets.filter((s) => s.group === "Team invitation links")).toHaveLength(3);
  });

  it("seeds an archived restaurant that keeps the status it had", () => {
    const { rows, manifest } = world();
    const archived = rows.restaurants.filter((r) => r.status === "archived");
    expect(archived).toHaveLength(1);
    expect(archived[0]).toMatchObject({ slug: "wirtshaus-am-dom", statusBeforeArchive: "active" });
    expect(archived[0].archivedAt).toBeInstanceOf(Date);
    expect(rows.organisations.some((o) => o.id === archived[0].orgId)).toBe(true);
    expect(new Set(rows.restaurants.map((r) => r.slug)).size).toBe(rows.restaurants.length);
    expect(manifest.restaurants.find((r) => r.slug === "wirtshaus-am-dom")?.status).toBe("archived");
  });
});
