/**
 * Applying the state of a Stripe subscription to an organisation.
 *
 * One function, `applySubscriptionSnapshot`, is used by the webhook (state
 * from the event payload), by the billing routes (state from the API response
 * of the change they just made) and by the nightly reconcile (state fetched
 * from Stripe). It is the only code that maps Stripe's subscription status to
 * ours and the only code that adopts or refuses a subscription.
 *
 * Rules:
 * - Ordering: `stripe_objects` remembers the newest event applied per
 *   subscription. An older event is ignored. A subscription that ended never
 *   changes state again, so a late `updated` cannot revive it.
 * - One subscription per organisation: only the stored subscription may change
 *   the organisation. Another one is adopted only when the stored one is gone
 *   or ended and the new one is live. A second live subscription is left alone
 *   and reported.
 * - Plan and add-on come from the subscription items, by price, in any order.
 * - Upgrade: the plan changes at once. Downgrade: the plan stays until the
 *   period end (`pending_plan`). Past due: 14 days of service from the first
 *   failure, kept across further events.
 */
import { and, asc, eq, gte, inArray } from "drizzle-orm";
import type Stripe from "stripe";
import { organisations, restaurants, stripeObjects } from "@/lib/db/schema";
import type { BillingMailContext, BillingMailKind } from "@/lib/email/billing-templates";
import { recordBillingStateChanged, restaurantsOverLimit } from "@/lib/events/billing";
import { PermanentBillingError } from "./errors";
import { applyRestaurantLimit, countsAgainstPlan } from "./gate";
import {
  PLANS,
  STAFF_ENTRY_GRACE_DAYS,
  comparePlans,
  formatEur,
  isPlanId,
  type PlanId,
} from "./plans";
import {
  isLiveSubscriptionStatus,
  resolveBillingState,
  type OrganisationRow,
  type Tx,
} from "./state";
import { logStatusChange, organisationStatusChange } from "./status-log";
import { PLATFORM_ACCOUNT } from "./stripe-events";
import { classifyPrice } from "./stripe-prices";
import { addDays, formatBerlinDate } from "./time";

/** A mail (or alert) to send once the transaction has committed. */
export interface BillingEffect {
  /** `null` only for platform alerts that belong to no organisation. */
  orgId: string | null;
  kind: BillingMailKind;
  /** Dedupe key: the mail goes out once per (organisation, kind, key). */
  key: string;
  ctx: Partial<BillingMailContext>;
}

export interface SubscriptionSnapshot {
  id: string;
  customerId: string | null;
  /** Stripe status: active, trialing, past_due, unpaid, canceled, incomplete, incomplete_expired, paused. */
  status: string;
  plan: PlanId | null;
  planItemId: string | null;
  hasLoyalty: boolean;
  loyaltyItemId: string | null;
  /** The subscription is set to end (at period end or at a fixed date). */
  cancelling: boolean;
  /** End of the paid period; when cancelling, the date the subscription ends. */
  periodEnd: Date | null;
  /** `metadata.orgId`, set at checkout. */
  orgId: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

const fromUnix = (s: number | null | undefined): Date | null =>
  typeof s === "number" && Number.isFinite(s) ? new Date(s * 1000) : null;

/** The ordering record of an object in our own Stripe account. */
export const platformObject = (objectId: string) =>
  and(eq(stripeObjects.accountId, PLATFORM_ACCOUNT), eq(stripeObjects.objectId, objectId));

/** Reduce a Stripe subscription object (event payload or API response) to what billing needs. */
export function snapshotOf(sub: Stripe.Subscription): SubscriptionSnapshot {
  let plan: PlanId | null = null;
  let planItemId: string | null = null;
  let hasLoyalty = false;
  let loyaltyItemId: string | null = null;
  let itemPeriodEnd: number | null = null;

  for (const item of sub.items?.data ?? []) {
    const role = classifyPrice(item.price);
    if (role?.kind === "plan" && !plan) {
      plan = role.plan;
      planItemId = item.id;
      // Since API version 2025-03-31 the period lives on the items.
      itemPeriodEnd = item.current_period_end ?? itemPeriodEnd;
    } else if (role?.kind === "addon") {
      hasLoyalty = true;
      loyaltyItemId = item.id;
    }
    if (itemPeriodEnd == null && typeof item.current_period_end === "number") {
      itemPeriodEnd = item.current_period_end;
    }
  }
  // Older API versions carry it on the subscription itself.
  const legacyPeriodEnd = (sub as unknown as { current_period_end?: number }).current_period_end;
  const cancelAt = typeof sub.cancel_at === "number" ? sub.cancel_at : null;
  const cancelling = !!sub.cancel_at_period_end || cancelAt != null;
  const customer = sub.customer;
  const metaOrg = sub.metadata?.orgId;

  return {
    id: sub.id,
    customerId: !customer ? null : typeof customer === "string" ? customer : customer.id,
    status: sub.status,
    plan,
    planItemId,
    hasLoyalty,
    loyaltyItemId,
    cancelling,
    periodEnd: fromUnix(cancelling && cancelAt != null ? cancelAt : (itemPeriodEnd ?? legacyPeriodEnd)),
    orgId: isUuid(metaOrg) ? metaOrg : null,
  };
}

export type ApplyOutcome =
  /** State written. */
  | "applied"
  /** An older event than the newest one applied for this subscription. */
  | "stale"
  /** The subscription already ended; nothing can change it. */
  | "ended"
  /** Not the organisation's subscription, and that one is live. */
  | "foreign"
  /** Not live (incomplete, or ended before it was ever adopted); noted only. */
  | "not_adopted";

export interface ApplyResult {
  outcome: ApplyOutcome;
  effects: BillingEffect[];
}

/** Where the snapshot comes from. Decides ties between events of the same second. */
export type SnapshotSource = "created" | "updated" | "deleted" | "sync";

const SOURCE_RANK: Record<string, number> = { created: 0, updated: 1, sync: 2, deleted: 3 };

function sourceOfType(type: string): number {
  if (type.endsWith(".created")) return SOURCE_RANK.created;
  if (type.endsWith(".deleted")) return SOURCE_RANK.deleted;
  if (type === "sync") return SOURCE_RANK.sync;
  return SOURCE_RANK.updated;
}

const ENDED_STATUSES = new Set(["canceled", "incomplete_expired"]);

/**
 * Apply a subscription snapshot to an organisation. Runs inside the caller's
 * transaction and locks the organisation row.
 *
 * `at` is the time the snapshot is from on Stripe's clock: `event.created`
 * for webhooks, the `Date` response header for API calls. Pass `null` when
 * that is unknown (the snapshot is then applied without ordering checks and
 * does not move the ordering mark).
 */
export async function applySubscriptionSnapshot(
  tx: Tx,
  args: {
    orgId: string;
    snap: SubscriptionSnapshot;
    at: Date | null;
    source: SnapshotSource;
    /** Event type for the ordering record; defaults to the source. */
    eventType?: string;
  },
): Promise<ApplyResult> {
  const { snap, source } = args;
  const eventType = args.eventType ?? source;
  const now = new Date();
  const at = args.at ?? now;
  const effects: BillingEffect[] = [];

  const [org] = await tx
    .select()
    .from(organisations)
    .where(eq(organisations.id, args.orgId))
    .for("update");
  if (!org) throw new PermanentBillingError(`organisation ${args.orgId} not found`);

  // ── Ordering ──────────────────────────────────────────────────────
  const [seen] = await tx
    .select()
    .from(stripeObjects)
    .where(platformObject(snap.id))
    .for("update");
  if (seen?.ended) return { outcome: "ended", effects };
  if (seen && args.at) {
    const last = seen.lastEventCreated.getTime();
    const older = args.at.getTime() < last;
    const sameSecondButEarlierKind =
      args.at.getTime() === last && sourceOfType(eventType) < sourceOfType(seen.lastEventType);
    if (older || sameSecondButEarlierKind) return { outcome: "stale", effects };
  }
  const ended = source === "deleted" || ENDED_STATUSES.has(snap.status);
  if (args.at || !seen) {
    await tx
      .insert(stripeObjects)
      .values({
        accountId: PLATFORM_ACCOUNT,
        objectId: snap.id,
        kind: "subscription",
        orgId: org.id,
        lastEventCreated: at,
        lastEventType: eventType,
        lastStatus: snap.status,
        ended,
      })
      .onConflictDoUpdate({
        target: [stripeObjects.accountId, stripeObjects.objectId],
        set: {
          orgId: org.id,
          lastEventCreated: at,
          lastEventType: eventType,
          lastStatus: snap.status,
          ended,
          updatedAt: now,
        },
      });
  } else {
    await tx
      .update(stripeObjects)
      .set({ lastStatus: snap.status, ended, updatedAt: now })
      .where(platformObject(snap.id));
  }

  // ── Whose subscription is this? ───────────────────────────────────
  const isCurrent = org.stripeSubscriptionId === snap.id;
  const currentLive =
    !!org.stripeSubscriptionId && isLiveSubscriptionStatus(org.stripeSubscriptionStatus);
  const snapLive = !ended && isLiveSubscriptionStatus(snap.status);

  if (!isCurrent) {
    if (currentLive) {
      if (snapLive) {
        effects.push({
          orgId: org.id,
          kind: "alert_duplicate_subscription",
          key: snap.id,
          ctx: {
            orgName: org.name,
            detail: `Organisation ${org.id}. Gespeichertes Abonnement: ${org.stripeSubscriptionId}. Zweites Abonnement: ${snap.id} (Status ${snap.status}).`,
          },
        });
      }
      return { outcome: "foreign", effects };
    }
    if (!snapLive) return { outcome: "not_adopted", effects };
  }

  const prev = resolveBillingState(org, at);
  const set: Partial<typeof organisations.$inferInsert> = {
    stripeSubscriptionId: snap.id,
    stripeSubscriptionStatus: ended ? "canceled" : snap.status,
    stripeSyncedAt: at,
    updatedAt: now,
  };
  if (snap.customerId && (!org.stripeCustomerId || !isCurrent)) {
    set.stripeCustomerId = snap.customerId;
  }

  // ── Ended ─────────────────────────────────────────────────────────
  if (ended) {
    const pausedAt = prev.pausedAt ?? at;
    Object.assign(set, {
      billingStatus: "cancelled",
      pausedAt,
      pausedReason: "subscription_ended",
      cancelAtPeriodEnd: false,
      pastDueSince: null,
      pendingPlan: null,
      pendingPlanFrom: null,
      pendingKeepRestaurants: null,
      // A downgrade that was due takes effect before the plan is frozen.
      plan: prev.plan.id,
    } satisfies Partial<typeof organisations.$inferInsert>);
    if (org.addonLoyalty) {
      const end = org.addonLoyaltyEndedAt;
      set.addonLoyalty = false;
      set.addonLoyaltyEndedAt = end && end.getTime() < at.getTime() ? end : at;
    }
    await tx.update(organisations).set(set).where(eq(organisations.id, org.id));
    await logStatusChange(tx, organisationStatusChange("stripe", org.id, org, { ...org, ...set }, at));
    await recordBillingStateChanged(
      { system: "stripe" },
      { organisation: org, before: org, after: { ...org, ...set } },
      tx,
    );
    effects.push({
      orgId: org.id,
      kind: "subscription_ended",
      key: snap.id,
      ctx: { date2: formatBerlinDate(addDays(pausedAt, STAFF_ENTRY_GRACE_DAYS)) },
    });
    return { outcome: "applied", effects };
  }

  // ── Live ──────────────────────────────────────────────────────────
  if (!snap.plan) {
    throw new PermanentBillingError(
      `subscription ${snap.id} has no item with a known plan price (lookup key, pinned price id or metadata)`,
    );
  }
  const adopting = !isCurrent || !currentLive;
  // `prev.plan` already has a due downgrade applied.
  const currentPlan = prev.plan.id;
  let plan: PlanId = currentPlan;
  let planChanged = false;

  if (adopting) {
    plan = snap.plan;
    planChanged = plan !== org.plan;
    Object.assign(set, { pendingPlan: null, pendingPlanFrom: null, pendingKeepRestaurants: null });
  } else {
    const cmp = comparePlans(currentPlan, snap.plan);
    if (cmp > 0) {
      plan = snap.plan;
      planChanged = true;
      Object.assign(set, { pendingPlan: null, pendingPlanFrom: null, pendingKeepRestaurants: null });
      effects.push({
        orgId: org.id,
        kind: "plan_upgraded",
        key: `${snap.id}:${currentPlan}>${plan}:${at.toISOString().slice(0, 10)}`,
        ctx: {
          oldPlanName: PLANS[currentPlan].name,
          planName: PLANS[plan].name,
          planPrice: formatEur(PLANS[plan].priceCents),
          date: snap.periodEnd ? formatBerlinDate(snap.periodEnd) : undefined,
        },
      });
    } else if (cmp < 0) {
      // Downgrade: the plan stays until the paid period is over.
      const from = snap.periodEnd ?? at;
      set.pendingPlan = snap.plan;
      set.pendingPlanFrom = from;
      if (prev.pendingPlan !== snap.plan) {
        set.pendingKeepRestaurants = null;
        const n = (
          await tx
            .select({ id: restaurants.id })
            .from(restaurants)
            .where(and(eq(restaurants.orgId, org.id), countsAgainstPlan))
        ).length;
        effects.push({
          orgId: org.id,
          kind: "downgrade_scheduled",
          key: `${snap.id}:${snap.plan}:${from.toISOString().slice(0, 10)}`,
          ctx: {
            oldPlanName: PLANS[currentPlan].name,
            planName: PLANS[snap.plan].name,
            planPrice: formatEur(PLANS[snap.plan].priceCents),
            date: formatBerlinDate(from),
            restaurantLimit: PLANS[snap.plan].restaurantLimit,
            restaurantCount: n,
          },
        });
      }
    } else if (org.pendingPlan) {
      // Back on the current plan: a scheduled downgrade is off (or was just applied).
      Object.assign(set, { pendingPlan: null, pendingPlanFrom: null, pendingKeepRestaurants: null });
      planChanged = org.plan !== currentPlan;
    }
  }
  set.plan = plan;

  // Status (decision B9): past due and unpaid keep full service for 14 days
  // from the first failure; the clock does not restart with later events.
  const wasPausedForPayment = org.billingStatus === "paused" && org.pausedReason === "payment_failed";
  if (snap.status === "past_due" || snap.status === "unpaid") {
    // A paid invoice recovered the organisation after this snapshot was taken
    // (`invoice.paid` arrived first, then this older "past due" event). The
    // payment is the newer fact: delivered in order, the two end as active
    // too. Without this the organisation went past due again until the next
    // event, with a new start of the 14 days and a second recovery mail.
    const paidSince =
      !adopting && args.at && org.billingStatus === "active" && !org.pastDueSince
        ? await paidInvoiceSince(tx, org.id, args.at)
        : false;
    if (paidSince) {
      // Stay active; the stored Stripe status follows the payment as well.
      set.stripeSubscriptionStatus = org.stripeSubscriptionStatus;
    } else if (!wasPausedForPayment) {
      set.billingStatus = "past_due";
      set.pastDueSince = org.pastDueSince ?? at;
      set.pausedAt = null;
      set.pausedReason = null;
    }
  } else if (snap.status === "paused") {
    set.billingStatus = "paused";
    set.pausedAt = prev.pausedAt ?? at;
    set.pausedReason = "stripe_paused";
  } else if (
    !adopting &&
    args.at &&
    org.pastDueSince &&
    (org.billingStatus === "past_due" || wasPausedForPayment) &&
    args.at.getTime() < org.pastDueSince.getTime()
  ) {
    // The payment failed after this snapshot was taken (`invoice.payment_failed`
    // arrived first, then this older "active" event). It says nothing about
    // the failure: stay past due. The event that follows the failure, or the
    // payment, settles the state.
  } else {
    set.billingStatus = "active";
    set.pastDueSince = null;
    set.pausedAt = null;
    set.pausedReason = null;
    if (!adopting && (org.billingStatus === "past_due" || wasPausedForPayment)) {
      effects.push({
        orgId: org.id,
        kind: "payment_recovered",
        key: `${snap.id}:${(org.pastDueSince ?? at).toISOString().slice(0, 10)}`,
        ctx: {},
      });
    }
  }

  // Cancellation at period end.
  set.cancelAtPeriodEnd = snap.cancelling;
  set.currentPeriodEnd = snap.periodEnd;
  if (snap.cancelling && (!org.cancelAtPeriodEnd || adopting) && snap.periodEnd) {
    effects.push({
      orgId: org.id,
      kind: "cancellation_scheduled",
      key: `${snap.id}:${snap.periodEnd.toISOString().slice(0, 10)}`,
      ctx: { date: formatBerlinDate(snap.periodEnd) },
    });
  }

  // Loyalty add-on: an item on the subscription. Removed means it runs to
  // the end of the paid period and is then frozen (decision B13).
  const addonRunning = prev.addonLoyalty;
  if (snap.hasLoyalty) {
    set.addonLoyalty = true;
    set.addonLoyaltyEndedAt = null;
    if (!adopting && (!addonRunning || prev.addonLoyaltyEndsAt)) {
      effects.push({
        orgId: org.id,
        kind: "addon_activated",
        key: `${snap.id}:${at.toISOString().slice(0, 10)}`,
        ctx: {},
      });
    }
  } else if (adopting) {
    if (org.addonLoyalty) {
      set.addonLoyalty = false;
      set.addonLoyaltyEndedAt = prev.addonLoyaltyEndedAt ?? at;
    }
  } else if (addonRunning && !prev.addonLoyaltyEndsAt) {
    const end = snap.periodEnd && snap.periodEnd.getTime() > at.getTime() ? snap.periodEnd : at;
    set.addonLoyaltyEndedAt = end;
    effects.push({
      orgId: org.id,
      kind: "addon_ending",
      key: `${snap.id}:${end.toISOString().slice(0, 10)}`,
      ctx: { date: formatBerlinDate(end) },
    });
  }

  await tx.update(organisations).set(set).where(eq(organisations.id, org.id));
  await logStatusChange(tx, organisationStatusChange("stripe", org.id, org, { ...org, ...set }, at));

  // A different plan may allow more or fewer restaurants online. When a
  // scheduled downgrade takes effect here (the renewal event arrived before
  // the cron ran), the owner's choice of restaurants to keep applies.
  const downgradeTookEffect =
    !adopting && !!org.pendingPlan && org.plan !== plan && plan === org.pendingPlan;
  let overLimit: { before: string[]; after: string[] } | undefined;
  if (planChanged || adopting) {
    const overBefore = await restaurantsOverLimit(tx, org.id);
    const overIds = await applyRestaurantLimit(
      tx,
      org.id,
      PLANS[plan].restaurantLimit,
      downgradeTookEffect ? (org.pendingKeepRestaurants ?? []) : [],
    );
    overLimit = { before: overBefore, after: await restaurantsOverLimit(tx, org.id) };
    if (downgradeTookEffect) {
      effects.push(
        await downgradeAppliedEffect(tx, org, plan, overIds, org.pendingPlanFrom ?? at),
      );
    }
  }

  // One entry for whatever this snapshot changed; nothing when it changed nothing.
  await recordBillingStateChanged(
    { system: "stripe" },
    { organisation: org, before: org, after: { ...org, ...set }, overLimit },
    tx,
  );

  if (adopting && set.billingStatus === "active") {
    effects.push({
      orgId: org.id,
      kind: "subscription_started",
      key: snap.id,
      ctx: {
        planName: PLANS[plan].name,
        planPrice: formatEur(PLANS[plan].priceCents),
        withLoyalty: snap.hasLoyalty,
        date: snap.periodEnd ? formatBerlinDate(snap.periodEnd) : undefined,
      },
    });
  }

  return { outcome: "applied", effects };
}

/**
 * Whether `invoice.paid` was recorded for the organisation at or after `at`
 * (Stripe's clock, whole seconds). In the same second the payment wins: Stripe
 * reports "past due" before the payment that ends it, never after.
 */
async function paidInvoiceSince(tx: Tx, orgId: string, at: Date): Promise<boolean> {
  const [row] = await tx
    .select({ id: stripeObjects.objectId })
    .from(stripeObjects)
    .where(
      and(
        eq(stripeObjects.orgId, orgId),
        eq(stripeObjects.kind, "invoice"),
        eq(stripeObjects.lastEventType, "invoice.paid"),
        gte(stripeObjects.lastEventCreated, at),
      ),
    )
    .limit(1);
  return !!row;
}

/** The "downgrade applied" mail; same key from the webhook and the cron, so it goes out once. */
export async function downgradeAppliedEffect(
  tx: Tx,
  org: Pick<OrganisationRow, "id" | "plan">,
  newPlan: PlanId,
  overRestaurantIds: readonly string[],
  effectiveFrom: Date,
): Promise<BillingEffect> {
  const names =
    overRestaurantIds.length > 0
      ? (
          await tx
            .select({ name: restaurants.name })
            .from(restaurants)
            .where(inArray(restaurants.id, [...overRestaurantIds]))
            // The order the limit was applied in, so the mail reads the same every time.
            .orderBy(asc(restaurants.createdAt), asc(restaurants.id))
        ).map((r) => r.name)
      : [];
  return {
    orgId: org.id,
    kind: "downgrade_applied",
    key: `${newPlan}:${effectiveFrom.toISOString().slice(0, 10)}`,
    ctx: {
      oldPlanName: PLANS[isPlanId(org.plan) ? org.plan : "starter"].name,
      planName: PLANS[newPlan].name,
      planPrice: formatEur(PLANS[newPlan].priceCents),
      restaurantLimit: PLANS[newPlan].restaurantLimit,
      restaurantNames: names,
    },
  };
}

/**
 * The organisation a subscription belongs to: by stored subscription id, by
 * what was recorded for that subscription before, by `metadata.orgId` set at
 * checkout, and last by customer id.
 */
export async function findOrgForSubscription(
  tx: Tx,
  snap: Pick<SubscriptionSnapshot, "id" | "orgId" | "customerId">,
): Promise<OrganisationRow | null> {
  const [bySub] = await tx
    .select()
    .from(organisations)
    .where(eq(organisations.stripeSubscriptionId, snap.id))
    .limit(1);
  if (bySub) return bySub;

  const [seen] = await tx
    .select({ orgId: stripeObjects.orgId })
    .from(stripeObjects)
    .where(platformObject(snap.id))
    .limit(1);
  const orgId = seen?.orgId ?? snap.orgId;
  if (orgId) {
    const [byId] = await tx.select().from(organisations).where(eq(organisations.id, orgId)).limit(1);
    if (byId) return byId;
  }
  if (snap.customerId) {
    const [byCustomer] = await tx
      .select()
      .from(organisations)
      .where(eq(organisations.stripeCustomerId, snap.customerId))
      .limit(1);
    if (byCustomer) return byCustomer;
  }
  return null;
}

