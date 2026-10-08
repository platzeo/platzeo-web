/**
 * The restaurants of the platform (or of one organisation) for the list and
 * the detail page of the platform area: what the row says, whether guests
 * can book there right now and why not, and the numbers next to it.
 *
 * "Bookable" is computed by `bookingHealth` (lib/platform/overview.ts), the
 * function the overview uses, so list, page and overview cannot disagree.
 * Nothing here calls Stripe.
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  billingPeriods,
  organisations,
  reservationUsage,
  reservations,
  restaurants,
  shifts,
  tables,
} from "@/lib/db/schema";
import type { GateClosedReason } from "@/lib/billing/gate";
import { planName } from "@/lib/billing/plans";
import { orphanBillingState, resolveBillingState, type PausedReason } from "@/lib/billing/state";
import { billingPeriodFor, formatPeriod } from "@/lib/billing/time";
import { matchesSearch } from "@/lib/search";
import { bookingHealth } from "./overview";

export const RESTAURANT_PAGE_SIZE = 25;

export type PlatformRestaurantRow = {
  id: string;
  slug: string;
  name: string;
  status: string;
  city: string | null;
  ownerEmail: string | null;
  logoUrl: string | null;
  orgId: string | null;
  orgName: string | null;
  /** The plan that applies: the organisation's. null without an organisation. */
  orgPlan: string | null;
  orgPlanName: string | null;
  createdAt: string;
  tableCount: number;
  /** At least one active opening time (shift). Without one no time is offered. */
  hasHours: boolean;
  /** Every reservation the restaurant ever had, any source. */
  reservationCount: number;
  /** Online reservations counted against the plan in the current month. */
  countedThisMonth: number;
  booking: { open: boolean; reasons: GateClosedReason[]; pausedReason: PausedReason | null };
};

export type RestaurantFilter = "all" | "open" | "closed" | "setup" | "locked" | "archived";

export const RESTAURANT_FILTERS: readonly RestaurantFilter[] = [
  "all",
  "open",
  "closed",
  "setup",
  "locked",
  "archived",
];

export function isRestaurantFilter(value: unknown): value is RestaurantFilter {
  return typeof value === "string" && (RESTAURANT_FILTERS as readonly string[]).includes(value);
}

export type RestaurantSummary = {
  /** Restaurants in scope, archived ones included. */
  total: number;
  /** Guests can book online right now. */
  open: number;
  /** Not bookable online, for any reason; archived ones are counted apart. */
  closed: number;
  setup: number;
  locked: number;
  archived: number;
  /** Closed although the restaurant itself is in operation: the organisation is paused, over its limit or out of quota. */
  closedByBilling: number;
  /** Closed by the restaurant's own switch. */
  switchedOff: number;
  reservations: number;
  countedThisMonth: number;
  periodLabel: string;
};

const test: Record<RestaurantFilter, (r: PlatformRestaurantRow) => boolean> = {
  all: () => true,
  open: (r) => r.booking.open,
  closed: (r) => !r.booking.open && r.status !== "archived",
  setup: (r) => r.status === "setup",
  locked: (r) => r.status === "suspended",
  archived: (r) => r.status === "archived",
};

const BILLING_REASONS: readonly GateClosedReason[] = ["paused", "over_plan_limit", "quota"];

/** Pure: the numbers above the list. */
export function summariseRestaurants(rows: PlatformRestaurantRow[], periodLabel: string): RestaurantSummary {
  const live = rows.filter((r) => r.status !== "archived");
  return {
    total: rows.length,
    open: rows.filter(test.open).length,
    closed: rows.filter(test.closed).length,
    setup: rows.filter(test.setup).length,
    locked: rows.filter(test.locked).length,
    archived: rows.filter(test.archived).length,
    closedByBilling: live.filter(
      (r) =>
        !r.booking.open &&
        r.status !== "setup" &&
        r.status !== "suspended" &&
        r.booking.reasons.some((reason) => BILLING_REASONS.includes(reason)),
    ).length,
    switchedOff: live.filter((r) => r.booking.reasons.includes("restaurant_off")).length,
    reservations: rows.reduce((sum, r) => sum + r.reservationCount, 0),
    countedThisMonth: rows.reduce((sum, r) => sum + r.countedThisMonth, 0),
    periodLabel,
  };
}

/** Pure: does a row match what was typed into the search field? */
export function restaurantMatches(row: PlatformRestaurantRow, query: string): boolean {
  if (!query.trim()) return true;
  return matchesSearch(query, [row.name, row.slug, row.city ?? "", row.orgName ?? "", row.ownerEmail ?? ""]);
}

/**
 * Every restaurant in scope, oldest first. `orgId` limits the list to one
 * organisation (an organisation owner's view); `ids` to given restaurants.
 */
export async function loadPlatformRestaurants(
  scope: { orgId?: string | null; ids?: string[] } = {},
  now: Date = new Date(),
): Promise<{ rows: PlatformRestaurantRow[]; periodLabel: string }> {
  const period = billingPeriodFor(now);
  const where = and(
    scope.orgId ? eq(restaurants.orgId, scope.orgId) : undefined,
    scope.ids ? inArray(restaurants.id, scope.ids.length > 0 ? scope.ids : ["00000000-0000-0000-0000-000000000000"]) : undefined,
  );

  const base = await db
    .select({
      id: restaurants.id,
      slug: restaurants.slug,
      name: restaurants.name,
      status: restaurants.status,
      city: restaurants.city,
      ownerEmail: restaurants.ownerEmail,
      logoUrl: restaurants.logoUrl,
      orgId: restaurants.orgId,
      createdAt: restaurants.createdAt,
      bookingPageActive: restaurants.bookingPageActive,
      overPlanLimit: restaurants.overPlanLimit,
      // The outer table is written out: in a select from one table Drizzle
      // drops the table name of every column in such a fragment, and
      // "restaurant_id = id" would compare two columns of the inner table.
      tableCount: sql<number>`(select count(*)::int from ${tables} where ${tables.restaurantId} = "restaurants"."id")`,
      hasHours: sql<boolean>`exists (select 1 from ${shifts} where ${shifts.restaurantId} = "restaurants"."id" and ${shifts.isActive})`,
      reservationCount: sql<number>`(select count(*)::int from ${reservations} where ${reservations.restaurantId} = "restaurants"."id")`,
      countedThisMonth: sql<number>`(
        select count(*)::int from ${reservationUsage}
        where ${reservationUsage.restaurantId} = "restaurants"."id"
          and ${reservationUsage.period} = ${period}
          and ${reservationUsage.releasedAt} is null
      )`,
    })
    .from(restaurants)
    .where(where)
    .orderBy(asc(restaurants.createdAt), asc(restaurants.id));

  const orgIds = [...new Set(base.map((r) => r.orgId).filter((id): id is string => !!id))];
  const [orgRows, periodRows] = orgIds.length
    ? await Promise.all([
        db.select().from(organisations).where(inArray(organisations.id, orgIds)),
        db
          .select({
            orgId: billingPeriods.orgId,
            used: billingPeriods.used,
            packUsed: billingPeriods.packUsed,
            overage: billingPeriods.overage,
          })
          .from(billingPeriods)
          .where(and(eq(billingPeriods.period, period), inArray(billingPeriods.orgId, orgIds))),
      ])
    : [[], []];
  const orgById = new Map(orgRows.map((o) => [o.id, o]));
  const stateByOrg = new Map(orgRows.map((o) => [o.id, resolveBillingState(o, now)]));
  const usageByOrg = new Map(periodRows.map((u) => [u.orgId, u]));

  const rows = base.map((r): PlatformRestaurantRow => {
    const org = r.orgId ? orgById.get(r.orgId) : undefined;
    const state = (r.orgId ? stateByOrg.get(r.orgId) : null) ?? orphanBillingState();
    const counter = r.orgId ? usageByOrg.get(r.orgId) : undefined;
    const usageNow = counter
      ? { period, used: counter.used, packUsed: counter.packUsed, overage: counter.overage }
      : null;
    return {
      id: r.id,
      slug: r.slug,
      name: r.name,
      status: r.status,
      city: r.city,
      ownerEmail: r.ownerEmail,
      logoUrl: r.logoUrl,
      orgId: r.orgId,
      orgName: org?.name ?? null,
      // The plan that applies is the organisation's; the column on the
      // restaurant is a copy nothing keeps in step and is not read.
      orgPlan: org?.plan ?? null,
      orgPlanName: org ? planName(org.plan) : null,
      createdAt: r.createdAt.toISOString(),
      tableCount: r.tableCount,
      hasHours: r.hasHours,
      reservationCount: r.reservationCount,
      countedThisMonth: r.countedThisMonth,
      booking: bookingHealth(r, state, usageNow),
    };
  });
  return { rows, periodLabel: formatPeriod(period) };
}

export type RestaurantPage = {
  rows: PlatformRestaurantRow[];
  /** Rows that match the search and the filter. */
  total: number;
  page: number;
  pageSize: number;
  pages: number;
  /** Over every restaurant in scope, whatever was searched. */
  summary: RestaurantSummary;
};

/** Pure: search, filter and cut one page out of the loaded rows. */
export function pageOfRestaurants(
  all: PlatformRestaurantRow[],
  periodLabel: string,
  options: { query?: string; filter?: RestaurantFilter; page?: number; pageSize?: number },
): RestaurantPage {
  const pageSize = Math.min(100, Math.max(1, options.pageSize ?? RESTAURANT_PAGE_SIZE));
  const filter = options.filter ?? "all";
  const matching = all
    .filter(test[filter])
    .filter((r) => restaurantMatches(r, options.query ?? ""))
    // Newest first: the restaurant somebody just created is on top.
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  const pages = Math.max(1, Math.ceil(matching.length / pageSize));
  const page = Math.min(pages, Math.max(1, Math.floor(options.page ?? 1)));
  return {
    rows: matching.slice((page - 1) * pageSize, page * pageSize),
    total: matching.length,
    page,
    pageSize,
    pages,
    summary: summariseRestaurants(all, periodLabel),
  };
}
