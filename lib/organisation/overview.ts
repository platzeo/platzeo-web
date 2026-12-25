/**
 * What an organisation owner sees on the landing page of the platform area:
 * every location side by side with today's numbers, the plan with the pooled
 * quota of the month, and who works where.
 *
 * Read-only. Every query is limited to `orgId`; the caller (the route) takes
 * it from `authorize()`, never from the request.
 *
 * "Today" is the restaurant's calendar day. Restaurants have no time zone of
 * their own yet, so it is the one day of `lib/dates.ts` for all of them.
 */
import { and, asc, eq, gte, inArray, isNull, ne, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  customRoles,
  organisations,
  passwordResetTokens,
  reservations,
  restaurants,
  userRestaurants,
  users,
} from "@/lib/db/schema";
import {
  ARCHIVED_STATUS,
  bookingGate,
  tenantAccess,
  tenantLockout,
  type GateClosedReason,
} from "@/lib/billing/gate";
import { billingSummary } from "@/lib/billing/overview";
import { countReservationsInPeriod, isMetered, loadUsage } from "@/lib/billing/quota";
import type { BillingState } from "@/lib/billing/state";
import { formatBerlinDate, formatPeriod } from "@/lib/billing/time";
import { planName } from "@/lib/billing/plans";
import { todayStr } from "@/lib/dates";
import { accountPermissions } from "@/lib/permissions/access";
import { roleLabel } from "@/lib/permissions/roles";

export type ReservationStatusCounts = {
  pending: number;
  confirmed: number;
  seated: number;
  completed: number;
  cancelled: number;
  noShow: number;
};

export type OrganisationLocation = {
  id: string;
  name: string;
  city: string;
  slug: string;
  /** Lifecycle status of the restaurant row (active, setup, suspended, …). */
  status: string;
  /** Locked by the platform: nobody of the organisation can open it. */
  locked: boolean;
  today: {
    /** Reservations of today that are neither cancelled nor a no-show. */
    reservations: number;
    /** Guests those reservations bring. */
    covers: number;
    byStatus: ReservationStatusCounts;
  };
  /** Pending reservations from today on. */
  openRequests: number;
  /** The table-booking gate of lib/billing/gate.ts for this restaurant. */
  booking: { open: true } | { open: false; reason: GateClosedReason };
};

export type OrganisationBilling = {
  /** trialing | active | past_due | paused | cancelled; `exempt` wins over it. */
  status: BillingState["status"];
  exempt: boolean;
  /** The state in plain German: a short label and one or two sentences. */
  label: string;
  detail: string;
  plan: {
    id: string;
    name: string;
    reservationQuota: number | null;
    restaurantLimit: number;
  };
  /** A downgrade that has not taken effect yet. */
  pendingPlan: { id: string; name: string; from: string | null } | null;
  usage: {
    /** False: no monthly limit applies (trial, Max, exempt, paused). */
    metered: boolean;
    /** unmetered | plan | pack | over | grace | stopped */
    phase: string;
    /** First day of the month the numbers are for (YYYY-MM-01). */
    period: string;
    /** "Oktober 2026" */
    periodLabel: string;
    /** When the counter starts again: midnight Berlin time on the 1st. */
    resetAt: string;
    /** Counted this month, with those above the quota, without those from packs. */
    used: number;
    quota: number | null;
    planLeft: number;
    /** Balance of pack credits; they never expire. */
    packCredits: number;
    /** Paid with pack credits this month. */
    packUsed: number;
    /** Months in a row above the limit right before this one, at most 2. */
    monthsOver: number;
    graceLeft: number;
    /** Online reservations counted this month, whatever paid for them. */
    countedThisMonth: number;
  };
  restaurants: {
    count: number;
    /** null: no limit applies (billing-exempt organisation). */
    limit: number | null;
    /** How many are offline because the plan allows fewer. */
    overLimit: number;
  };
};

export type OrganisationStaffMember = {
  userId: string;
  firstName: string;
  lastName: string;
  email: string;
  /** Invited, has not set a password yet. */
  pendingInvite: boolean;
  /** Reaches every location through the organisation, with owner rights. */
  organisationWide: boolean;
  /** Label of the account role when `organisationWide`. */
  organisationRoleLabel: string | null;
  memberships: Array<{
    restaurantId: string;
    /** A built-in role key, or "custom". */
    role: string;
    roleLabel: string;
    custom: boolean;
  }>;
};

export type ArchivedLocation = {
  id: string;
  name: string;
  city: string;
  slug: string;
  archivedAt: string | null;
};

export type OrganisationOverviewData = {
  organisation: { id: string; name: string };
  /** The day the location numbers are for (YYYY-MM-DD). */
  today: string;
  /** Oldest first, which is also the order the plan keeps restaurants online in. */
  locations: OrganisationLocation[];
  /** Restaurants taken out of service. They take no place in the plan. */
  archived: ArchivedLocation[];
  billing: OrganisationBilling;
  /** null when the caller may not see the people of the organisation. */
  staff: OrganisationStaffMember[] | null;
};

const EMPTY_COUNTS: ReservationStatusCounts = {
  pending: 0,
  confirmed: 0,
  seated: 0,
  completed: 0,
  cancelled: 0,
  noShow: 0,
};

const STATUS_KEY: Record<string, keyof ReservationStatusCounts> = {
  pending: "pending",
  confirmed: "confirmed",
  seated: "seated",
  completed: "completed",
  cancelled: "cancelled",
  no_show: "noShow",
};

/** The billing state as an owner would say it. Pure. */
export function billingStateWords(
  state: BillingState,
  now: Date = new Date(),
): { label: string; detail: string } {
  if (state.exempt) {
    return {
      label: "Freigestellt",
      detail:
        "Ihre Organisation ist von der Abrechnung freigestellt: keine Kosten und kein monatliches Reservierungslimit.",
    };
  }
  if (state.status === "trialing") {
    return {
      label: state.trialEndsAt ? `Testphase bis ${formatBerlinDate(state.trialEndsAt)}` : "Testphase",
      detail: state.trialEndsAt
        ? "In der Testphase gibt es kein Reservierungslimit. Danach bleibt die Online-Buchung nur mit einem gebuchten Tarif geöffnet."
        : "In der Testphase gibt es kein Reservierungslimit.",
    };
  }
  if (state.status === "past_due") {
    return {
      label: "Zahlung offen",
      detail: state.pausesAt
        ? `Die letzte Zahlung ist fehlgeschlagen. Ohne Zahlung wird die Online-Buchung am ${formatBerlinDate(state.pausesAt)} pausiert.`
        : "Die letzte Zahlung ist fehlgeschlagen.",
    };
  }
  if (state.status === "active") {
    if (state.cancelAtPeriodEnd && state.currentPeriodEnd) {
      return {
        label: `Gekündigt zum ${formatBerlinDate(state.currentPeriodEnd)}`,
        detail: "Bis dahin läuft alles wie gewohnt. Danach wird die Online-Buchung pausiert.",
      };
    }
    if (state.pendingPlan) {
      const from = state.pendingPlanFrom ? ` ab dem ${formatBerlinDate(state.pendingPlanFrom)}` : "";
      return {
        label: "Aktiv",
        detail: `Der Wechsel in den Tarif ${planName(state.pendingPlan)} ist vorgemerkt und gilt${from}.`,
      };
    }
    return {
      label: "Aktiv",
      detail: state.currentPeriodEnd
        ? `Der laufende Abrechnungszeitraum endet am ${formatBerlinDate(state.currentPeriodEnd)}.`
        : "Das Abonnement läuft.",
    };
  }

  // Paused or cancelled: online booking is closed for every location.
  const access = tenantAccess(state, now);
  const staff =
    access.staffCreateUntil == null
      ? ""
      : access.staffCreate
        ? ` Ihre Teams können Reservierungen noch bis zum ${formatBerlinDate(access.staffCreateUntil)} selbst eintragen.`
        : " Neue Reservierungen können auch Ihre Teams erst wieder eintragen, wenn ein Tarif aktiv ist.";
  const why =
    state.pausedReason === "trial_expired"
      ? "Die Testphase ist abgelaufen."
      : state.pausedReason === "payment_failed"
        ? "Die Zahlung ist seit mehr als 14 Tagen offen."
        : "Das Abonnement ist beendet.";
  return {
    label: "Pausiert",
    detail: `${why} Die Online-Buchung ist für alle Standorte geschlossen, bis wieder ein Tarif aktiv ist.${staff}`,
  };
}

async function loadStaff(orgId: string, restaurantIds: string[]): Promise<OrganisationStaffMember[]> {
  // "users"."id" is written out: the second query below selects from one
  // table, and there Drizzle drops the table name of every column in such a
  // fragment ("user_id = id" would compare two columns of the inner table).
  const pendingInvite = sql<boolean>`exists (
    select 1 from ${passwordResetTokens}
    where ${passwordResetTokens.userId} = "users"."id"
      and ${passwordResetTokens.purpose} = 'invite'
      and ${passwordResetTokens.usedAt} is null
  )`;
  const person = {
    userId: users.id,
    firstName: users.firstName,
    lastName: users.lastName,
    email: users.email,
    accountRole: users.role,
    accountOrgId: users.orgId,
    pendingInvite,
  };

  const [memberRows, orgRows] = await Promise.all([
    restaurantIds.length === 0
      ? []
      : db
          .select({
            ...person,
            restaurantId: userRestaurants.restaurantId,
            role: userRestaurants.role,
            customRoleName: customRoles.name,
          })
          .from(userRestaurants)
          .innerJoin(users, eq(users.id, userRestaurants.userId))
          // The join repeats the organisation limit: a membership only shows
          // when its restaurant belongs to this organisation.
          .innerJoin(
            restaurants,
            and(eq(restaurants.id, userRestaurants.restaurantId), eq(restaurants.orgId, orgId)),
          )
          .leftJoin(
            customRoles,
            and(
              eq(customRoles.id, userRestaurants.customRoleId),
              // A custom role only ever applies in its own restaurant.
              eq(customRoles.restaurantId, userRestaurants.restaurantId),
            ),
          )
          .where(inArray(userRestaurants.restaurantId, restaurantIds))
          .orderBy(asc(users.lastName), asc(users.firstName), asc(users.id)),
    // Accounts of the organisation itself: they may reach every location
    // without a membership (decision R3).
    db
      .select(person)
      .from(users)
      .where(eq(users.orgId, orgId))
      .orderBy(asc(users.lastName), asc(users.firstName), asc(users.id)),
  ]);

  const order = new Map(restaurantIds.map((id, i) => [id, i]));
  const people = new Map<string, OrganisationStaffMember>();
  const entry = (row: (typeof orgRows)[number]): OrganisationStaffMember => {
    let member = people.get(row.userId);
    if (!member) {
      const organisationWide =
        row.accountOrgId === orgId &&
        accountPermissions({ role: row.accountRole, orgId: row.accountOrgId }).has(
          "org.restaurants.enter",
        );
      member = {
        userId: row.userId,
        firstName: row.firstName,
        lastName: row.lastName,
        email: row.email,
        pendingInvite: row.pendingInvite,
        organisationWide,
        organisationRoleLabel: organisationWide ? roleLabel(row.accountRole) : null,
        memberships: [],
      };
      people.set(row.userId, member);
    }
    return member;
  };

  for (const row of orgRows) {
    const member = entry(row);
    // Other accounts of the organisation only matter here with a membership.
    if (!member.organisationWide) people.delete(row.userId);
  }
  for (const row of memberRows) {
    entry(row).memberships.push({
      restaurantId: row.restaurantId,
      role: row.customRoleName ? "custom" : row.role,
      roleLabel: row.customRoleName ?? roleLabel(row.role),
      custom: !!row.customRoleName,
    });
  }

  const list = [...people.values()];
  for (const member of list) {
    member.memberships.sort(
      (a, b) => (order.get(a.restaurantId) ?? 0) - (order.get(b.restaurantId) ?? 0),
    );
  }
  // Organisation-wide accounts first, then by name.
  return list.sort(
    (a, b) =>
      Number(b.organisationWide) - Number(a.organisationWide) ||
      a.lastName.localeCompare(b.lastName, "de") ||
      a.firstName.localeCompare(b.firstName, "de") ||
      a.userId.localeCompare(b.userId),
  );
}

/**
 * The overview of one organisation, or null when it does not exist.
 * `staff: false` leaves the people out (caller without `org.users.read`).
 */
export async function loadOrganisationOverview(
  orgId: string,
  options: { staff: boolean; now?: Date },
): Promise<OrganisationOverviewData | null> {
  const now = options.now ?? new Date();
  const base = await billingSummary(orgId, now);
  if (!base) return null;
  const { state, period, quota, summary } = base;

  const [[org], allRows, usage, countedThisMonth] = await Promise.all([
    db
      .select({ name: organisations.name })
      .from(organisations)
      .where(eq(organisations.id, orgId))
      .limit(1),
    db
      .select({
        id: restaurants.id,
        name: restaurants.name,
        city: restaurants.city,
        slug: restaurants.slug,
        status: restaurants.status,
        bookingPageActive: restaurants.bookingPageActive,
        overPlanLimit: restaurants.overPlanLimit,
        archivedAt: restaurants.archivedAt,
      })
      .from(restaurants)
      .where(eq(restaurants.orgId, orgId))
      .orderBy(asc(restaurants.createdAt), asc(restaurants.id)),
    loadUsage(orgId, period),
    countReservationsInPeriod(orgId, period),
  ]);

  // Archived restaurants are listed apart: no numbers of the day, no place
  // in the plan.
  const archivedRows = allRows.filter((r) => r.status === ARCHIVED_STATUS);
  const rows = allRows.filter((r) => r.status !== ARCHIVED_STATUS);
  const ids = rows.map((r) => r.id);
  const today = todayStr();

  const [todayRows, requestRows, staff] = await Promise.all([
    ids.length === 0
      ? []
      : db
          .select({
            restaurantId: reservations.restaurantId,
            status: reservations.status,
            n: sql<number>`count(*)::int`,
            covers: sql<number>`coalesce(sum(${reservations.partySize}), 0)::int`,
          })
          .from(reservations)
          .where(and(inArray(reservations.restaurantId, ids), eq(reservations.date, today)))
          .groupBy(reservations.restaurantId, reservations.status),
    ids.length === 0
      ? []
      : db
          .select({
            restaurantId: reservations.restaurantId,
            n: sql<number>`count(*)::int`,
          })
          .from(reservations)
          .where(
            and(
              inArray(reservations.restaurantId, ids),
              eq(reservations.status, "pending"),
              isNull(reservations.offeredUntil),
              ne(reservations.waitingFor, "payment"),
              gte(reservations.date, today),
            ),
          )
          .groupBy(reservations.restaurantId),
    options.staff ? loadStaff(orgId, ids) : null,
  ]);

  const requests = new Map(requestRows.map((r) => [r.restaurantId, r.n]));
  const gateUsage = isMetered(state) ? usage : null;

  const locations: OrganisationLocation[] = rows.map((r) => {
    const byStatus = { ...EMPTY_COUNTS };
    let active = 0;
    let covers = 0;
    for (const row of todayRows) {
      if (row.restaurantId !== r.id) continue;
      const key = STATUS_KEY[row.status];
      if (key) byStatus[key] = row.n;
      if (row.status !== "cancelled" && row.status !== "no_show") {
        active += row.n;
        covers += row.covers;
      }
    }
    return {
      id: r.id,
      name: r.name,
      city: r.city ?? "",
      slug: r.slug,
      status: r.status,
      locked: tenantLockout(r) !== null,
      today: { reservations: active, covers, byStatus },
      openRequests: requests.get(r.id) ?? 0,
      booking: bookingGate(r, state, gateUsage, "table"),
    };
  });

  const words = billingStateWords(state, now);
  return {
    organisation: { id: orgId, name: org?.name ?? "" },
    today,
    locations,
    archived: archivedRows.map((r) => ({
      id: r.id,
      name: r.name,
      city: r.city ?? "",
      slug: r.slug,
      archivedAt: r.archivedAt ? r.archivedAt.toISOString() : null,
    })),
    billing: {
      status: summary.status,
      exempt: summary.exempt,
      label: words.label,
      detail: words.detail,
      plan: {
        id: state.plan.id,
        name: state.plan.name,
        reservationQuota: state.plan.reservationQuota,
        restaurantLimit: state.plan.restaurantLimit,
      },
      pendingPlan: state.pendingPlan
        ? {
            id: state.pendingPlan,
            name: planName(state.pendingPlan),
            from: state.pendingPlanFrom ? state.pendingPlanFrom.toISOString() : null,
          }
        : null,
      usage: {
        metered: quota.metered,
        phase: quota.phase,
        period,
        periodLabel: formatPeriod(period),
        resetAt: summary.usage.resetAt ?? "",
        used: quota.used,
        quota: quota.quota,
        planLeft: quota.planLeft,
        packCredits: quota.packCredits,
        packUsed: usage.packUsed,
        monthsOver: quota.monthsOver,
        graceLeft: quota.graceLeft,
        countedThisMonth,
      },
      restaurants: {
        count: rows.length,
        limit: state.exempt ? null : state.plan.restaurantLimit,
        overLimit: rows.filter((r) => r.overPlanLimit).length,
      },
    },
    staff,
  };
}
