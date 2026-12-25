/**
 * What the admin shows about billing: the banner (every member of the
 * restaurant) and the billing page (owners). Read-only, no Stripe call.
 */
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { organisations, restaurants } from "@/lib/db/schema";
import { stripeConfigured } from "@/lib/stripe";
import { listCreditLedger } from "./credits";
import { countsAgainstPlan, loyaltyAccess, tenantAccess } from "./gate";
import { LOYALTY_ADDON, PLAN_LIST, RESERVATION_PACK, SMS_PACK } from "./plans";
import { smsConfigured } from "@/lib/sms/seven";
import { countReservationsInPeriod, loadUsage, quotaStatus } from "./quota";
import { resolveBillingState } from "./state";
import { billingPeriodFor, billingPeriodResetAt } from "./time";

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** Banner-level view: no amounts, no Stripe data, no ledger. */
export async function billingSummary(orgId: string, now: Date = new Date()) {
  const [org] = await db.select().from(organisations).where(eq(organisations.id, orgId)).limit(1);
  if (!org) return null;
  const state = resolveBillingState(org, now);
  const period = billingPeriodFor(now);
  const usage = await loadUsage(orgId, period);
  const quota = quotaStatus(state, usage);
  const access = tenantAccess(state, now);
  return {
    state,
    period,
    usage,
    quota,
    summary: {
      /**
       * trialing | active | past_due | paused | cancelled. An exempt
       * organisation is never paused and reads "active" here, whatever its
       * stored trial or subscription says: a client that looks at `status`
       * alone must not show a pause that does not exist.
       */
      status: state.exempt ? ("active" as const) : state.status,
      exempt: state.exempt,
      /** Online booking is closed for the whole organisation. */
      bookingPaused: !state.serviceActive,
      pausedReason: state.exempt ? null : state.pausedReason,
      trialEndsAt: state.status === "trialing" ? iso(state.trialEndsAt) : null,
      /** While past due: when online booking pauses. */
      pausesAt: iso(state.pausesAt),
      access: {
        level: access.level,
        staffCreate: access.staffCreate,
        staffCreateUntil: iso(access.staffCreateUntil),
      },
      usage: {
        metered: quota.metered,
        /** unmetered | plan | pack | over | grace | stopped */
        phase: quota.phase,
        used: quota.used,
        quota: quota.quota,
        /** Months in a row above the limit right before this one, at most 2. */
        monthsOver: quota.monthsOver,
        resetAt: iso(billingPeriodResetAt(period)),
      },
      loyalty: { access: loyaltyAccess(state, now) },
    },
  };
}

/** Everything the billing page needs. Owners and platform admins only. */
export async function billingOverview(orgId: string, now: Date = new Date()) {
  const base = await billingSummary(orgId, now);
  if (!base) return null;
  const { state, period, usage, quota, summary } = base;

  const [org] = await db
    .select({
      name: organisations.name,
      billingEmail: organisations.billingEmail,
      keep: organisations.pendingKeepRestaurants,
      smsCredits: organisations.smsCredits,
    })
    .from(organisations)
    .where(eq(organisations.id, orgId))
    .limit(1);
  const rows = await db
    .select({
      id: restaurants.id,
      name: restaurants.name,
      slug: restaurants.slug,
      overPlanLimit: restaurants.overPlanLimit,
      status: restaurants.status,
    })
    .from(restaurants)
    // Archived restaurants take no place in the plan and cannot be "kept".
    .where(and(eq(restaurants.orgId, orgId), countsAgainstPlan))
    .orderBy(asc(restaurants.createdAt), asc(restaurants.id));
  const keep = new Set(org?.keep ?? []);

  return {
    ...summary,
    organisation: { id: orgId, name: org?.name ?? "", billingEmail: org?.billingEmail ?? "" },
    foundingPartner: state.foundingPartner,
    plan: {
      id: state.plan.id,
      name: state.plan.name,
      priceCents: state.plan.priceCents,
      reservationQuota: state.plan.reservationQuota,
      restaurantLimit: state.plan.restaurantLimit,
    },
    /** A downgrade that has not taken effect yet. */
    pendingPlan: state.pendingPlan
      ? { id: state.pendingPlan, from: iso(state.pendingPlanFrom) }
      : null,
    subscription: {
      exists: state.hasLiveSubscription,
      hasCustomer: !!state.stripeCustomerId,
      currentPeriodEnd: iso(state.currentPeriodEnd),
      cancelAtPeriodEnd: state.cancelAtPeriodEnd,
      pastDueSince: iso(state.pastDueSince),
      pausedAt: iso(state.pausedAt),
    },
    usage: {
      ...summary.usage,
      period,
      planLeft: quota.planLeft,
      packCredits: quota.packCredits,
      /** Pack credits used this month. */
      packUsed: usage.packUsed,
      graceLeft: quota.graceLeft,
      /** Online reservations counted this month, whatever paid for them. */
      countedThisMonth: await countReservationsInPeriod(orgId, period),
    },
    loyalty: {
      ...summary.loyalty,
      booked: state.addonLoyalty,
      endsAt: iso(state.addonLoyaltyEndsAt),
      endedAt: iso(state.addonLoyaltyEndedAt),
      priceCents: LOYALTY_ADDON.priceCents,
    },
    restaurants: rows.map(({ status, ...r }) => ({
      ...r,
      keepOnDowngrade: keep.has(r.id),
      // Locked by the platform: it keeps its place in the plan (BU-012).
      platformLocked: status === "suspended",
    })),
    credits: {
      balance: state.packCredits,
      ledger: await listCreditLedger(orgId, 50),
    },
    /** Text messages; null where Platzeo sends none. */
    sms: smsConfigured()
      ? {
          balance: org?.smsCredits ?? 0,
          ledger: await listCreditLedger(orgId, 50, "sms"),
          pack: { size: SMS_PACK.size, priceCents: SMS_PACK.priceCents, maxQuantity: SMS_PACK.maxQuantity },
        }
      : null,
    catalogue: {
      plans: PLAN_LIST.map((p) => ({
        id: p.id,
        name: p.name,
        priceCents: p.priceCents,
        reservationQuota: p.reservationQuota,
        restaurantLimit: p.restaurantLimit,
      })),
      pack: {
        size: RESERVATION_PACK.size,
        priceCents: RESERVATION_PACK.priceCents,
        maxQuantity: RESERVATION_PACK.maxQuantity,
      },
    },
    /** False: checkout, plan change and portal answer 503. */
    paymentsAvailable: stripeConfigured(),
  };
}
