/**
 * Billing events: the one place that decides how a change of an
 * organisation's billing state is worded in the audit log and what its diff
 * contains. The state code (lib/billing: webhook, sync, cron) and the
 * platform's billing switches call one function each.
 *
 * The entries belong to the organisation (`restaurantId` null), so they show
 * in the log of every restaurant of it. Values in the diff are written the
 * way a person reads them: plan names ("Max", not "kette"), a German word
 * for the status, dates as "31.10.2026". Stripe ids, amounts and payloads
 * never get in.
 *
 * What counts as a state change: billing status, paused reason, plan, a
 * scheduled plan change, cancellation at period end, past due since, the
 * loyalty add-on, exemption, trial end, and which restaurants are offline
 * over the plan's limit. The end of the paid period moves with every renewal
 * and is not one. An event that changes none of them records nothing.
 */
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { organisations, restaurants, stripeEvents } from "@/lib/db/schema";
import { PLANS, isPlanId } from "@/lib/billing/plans";
import { formatBerlinDate } from "@/lib/billing/time";
import type { EventBy } from "./actor";
import { change, type Change } from "./diff";
import { recordEvent, type EventInput, type Tx } from "./record";

type OrganisationRow = typeof organisations.$inferSelect;

/** The columns of an organisation a billing entry looks at. */
export type BillingFields = Pick<
  OrganisationRow,
  | "billingStatus"
  | "pausedReason"
  | "plan"
  | "pendingPlan"
  | "pendingPlanFrom"
  | "cancelAtPeriodEnd"
  | "currentPeriodEnd"
  | "pastDueSince"
  | "addonLoyalty"
  | "addonLoyaltyEndedAt"
  | "billingExempt"
  | "trialEndsAt"
>;

type OrganisationRef = { id: string; name: string | null };

export const BILLING_STATUS_LABELS: Record<string, string> = {
  trialing: "Testphase",
  active: "Aktiv",
  past_due: "Zahlung offen",
  paused: "Pausiert",
  cancelled: "Beendet",
};

export const PAUSED_REASON_LABELS: Record<string, string> = {
  trial_expired: "Testphase abgelaufen",
  payment_failed: "Zahlung nicht eingegangen",
  subscription_ended: "Abo beendet",
  stripe_paused: "Bei Stripe pausiert",
};

/** "Max" for "kette"; the raw value for anything unknown. */
export function planLabel(plan: string | null | undefined): string | null {
  if (!plan) return null;
  return isPlanId(plan) ? PLANS[plan].name : plan;
}

const statusLabel = (v: string | null | undefined) => (v ? (BILLING_STATUS_LABELS[v] ?? v) : null);
const reasonLabel = (v: string | null | undefined) => (v ? (PAUSED_REASON_LABELS[v] ?? v) : null);
const dateLabel = (v: Date | null | undefined) => (v ? formatBerlinDate(v) : null);
const sameInstant = (a: Date | null | undefined, b: Date | null | undefined) =>
  (a?.getTime() ?? null) === (b?.getTime() ?? null);

/**
 * Names of the organisation's restaurants that are offline over the plan's
 * limit. Read for the audit entry only, so it never throws: it runs in a
 * savepoint, and a failure leaves the caller's transaction usable.
 */
export async function restaurantsOverLimit(tx: Tx, orgId: string): Promise<string[]> {
  try {
    return await tx.transaction(async (savepoint) => {
      const rows = await savepoint
        .select({ name: restaurants.name })
        .from(restaurants)
        .where(and(eq(restaurants.orgId, orgId), eq(restaurants.overPlanLimit, true)))
        .orderBy(asc(restaurants.createdAt), asc(restaurants.id));
      return rows.map((r) => r.name);
    });
  } catch (err) {
    console.error("[events] could not read the restaurants over the plan limit:", err);
    return [];
  }
}

type OverLimit = { before: readonly string[]; after: readonly string[] };

function overLimitChange(over: OverLimit | undefined): Change[] {
  if (!over) return [];
  return change(
    "restaurantsOverLimit",
    over.before.length > 0 ? [...over.before] : null,
    over.after.length > 0 ? [...over.after] : null,
  );
}

/** The diff of the billing state between two versions of an organisation row. */
export function billingChanges(before: BillingFields, after: BillingFields, over?: OverLimit): Change[] {
  const pendingChanged = (before.pendingPlan ?? null) !== (after.pendingPlan ?? null);
  return [
    ...change("billingStatus", statusLabel(before.billingStatus), statusLabel(after.billingStatus)),
    ...change("pausedReason", reasonLabel(before.pausedReason), reasonLabel(after.pausedReason)),
    ...change("plan", planLabel(before.plan), planLabel(after.plan)),
    ...change("pendingPlan", planLabel(before.pendingPlan), planLabel(after.pendingPlan)),
    // The date belongs to the scheduled change; on its own it is not one.
    ...(pendingChanged
      ? change("pendingPlanFrom", dateLabel(before.pendingPlanFrom), dateLabel(after.pendingPlanFrom))
      : []),
    ...change("cancelAtPeriodEnd", before.cancelAtPeriodEnd, after.cancelAtPeriodEnd),
    ...change("pastDueSince", dateLabel(before.pastDueSince), dateLabel(after.pastDueSince)),
    ...change("addonLoyalty", before.addonLoyalty, after.addonLoyalty),
    ...change(
      "addonLoyaltyEndedAt",
      dateLabel(before.addonLoyaltyEndedAt),
      dateLabel(after.addonLoyaltyEndedAt),
    ),
    ...change("billingExempt", before.billingExempt, after.billingExempt),
    ...change("trialEndsAt", dateLabel(before.trialEndsAt), dateLabel(after.trialEndsAt)),
    ...overLimitChange(over),
  ];
}

/** One line in plain German for what changed, most important first. */
export function billingSummary(before: BillingFields, after: BillingFields, over?: OverLimit): string {
  const parts: string[] = [];
  const statusChanged = before.billingStatus !== after.billingStatus;
  const planChanged = before.plan !== after.plan;
  let planNamed = false;

  if (statusChanged) {
    switch (after.billingStatus) {
      case "paused":
        parts.push(
          after.pausedReason === "trial_expired"
            ? "Abo pausiert: Testphase abgelaufen"
            : after.pausedReason === "payment_failed"
              ? "Abo pausiert: Zahlung nicht eingegangen"
              : "Abo pausiert",
        );
        break;
      case "cancelled":
        parts.push("Abo beendet");
        break;
      case "past_due":
        parts.push("Zahlung fehlgeschlagen");
        break;
      case "active":
        if (
          before.billingStatus === "past_due" ||
          (before.billingStatus === "paused" && before.pausedReason === "payment_failed")
        ) {
          parts.push("Zahlung eingegangen, Abo wieder aktiv");
        } else if (before.billingStatus === "paused" && before.pausedReason === "stripe_paused") {
          parts.push("Abo wieder aktiv");
        } else {
          parts.push(`Abo gestartet: Tarif ${planLabel(after.plan)}`);
          planNamed = true;
        }
        break;
      case "trialing":
        parts.push(
          after.trialEndsAt ? `Testphase läuft bis ${dateLabel(after.trialEndsAt)}` : "Testphase gestartet",
        );
        break;
    }
  }

  if (planChanged && !planNamed) {
    parts.push(`Tarif geändert: ${planLabel(before.plan)} → ${planLabel(after.plan)}`);
  }

  if ((before.pendingPlan ?? null) !== (after.pendingPlan ?? null)) {
    if (after.pendingPlan) {
      const from = after.pendingPlanFrom ? ` zum ${dateLabel(after.pendingPlanFrom)}` : "";
      parts.push(
        `Tarifwechsel vorgemerkt: ${planLabel(after.plan)} → ${planLabel(after.pendingPlan)}${from}`,
      );
    } else if (!planChanged && after.billingStatus !== "cancelled") {
      parts.push("Vorgemerkter Tarifwechsel zurückgenommen");
    }
  }

  if (before.cancelAtPeriodEnd !== after.cancelAtPeriodEnd) {
    if (after.cancelAtPeriodEnd) {
      parts.push(
        after.currentPeriodEnd ? `Abo endet am ${dateLabel(after.currentPeriodEnd)}` : "Abo gekündigt",
      );
    } else if (after.billingStatus !== "cancelled") {
      parts.push("Kündigung zurückgenommen");
    }
  }

  if (before.addonLoyalty !== after.addonLoyalty) {
    parts.push(after.addonLoyalty ? "Treueprogramm-Zusatz gebucht" : "Treueprogramm-Zusatz beendet");
  } else if (after.addonLoyalty && !sameInstant(before.addonLoyaltyEndedAt, after.addonLoyaltyEndedAt)) {
    parts.push(
      after.addonLoyaltyEndedAt
        ? `Treueprogramm-Zusatz endet am ${dateLabel(after.addonLoyaltyEndedAt)}`
        : "Treueprogramm-Zusatz läuft weiter",
    );
  }

  if (before.billingExempt !== after.billingExempt) {
    parts.push(after.billingExempt ? "Kostenlos freigeschaltet" : "Kostenlose Freischaltung beendet");
  }

  if (
    !sameInstant(before.trialEndsAt, after.trialEndsAt) &&
    !(statusChanged && after.billingStatus === "trialing") &&
    after.trialEndsAt
  ) {
    parts.push(`Testphase endet am ${dateLabel(after.trialEndsAt)}`);
  }

  if (over && overLimitChange(over).length > 0) {
    parts.push(
      over.after.length > 0
        ? `Über dem Limit des Tarifs, nicht online buchbar: ${over.after.join(", ")}`
        : "Alle Restaurants wieder online buchbar",
    );
  }

  return parts.length > 0 ? parts.join(", ") : "Abo-Status geändert";
}

/**
 * The billing state of an organisation changed (a Stripe webhook or a sync
 * applied it: `{ system: "stripe" }`; the cron did: `{ system: "cron" }`).
 * Call it inside the transaction of the write. Records nothing when none of
 * the state fields differ.
 */
export async function recordBillingStateChanged(
  by: EventBy,
  input: {
    organisation: OrganisationRef;
    before: BillingFields;
    after: BillingFields;
    /** Restaurants offline over the plan's limit, before and after. */
    overLimit?: OverLimit;
  },
  tx?: Tx,
): Promise<void> {
  try {
    const changes = billingChanges(input.before, input.after, input.overLimit);
    if (changes.length === 0) return;
    await recordEvent(
      by,
      {
        action: "billing.state.changed",
        restaurantId: null,
        organisationId: input.organisation.id,
        entity: { type: "organisation", id: input.organisation.id, label: input.organisation.name },
        summary: billingSummary(input.before, input.after, input.overLimit),
        changes,
      },
      tx,
    );
  } catch (err) {
    console.error("[events] could not record billing.state.changed:", err);
  }
}

/**
 * A person did something on the billing page (checkout, plan change, add-on,
 * pack, cancel, reactivate, portal). `by` is the context of the route, which
 * supplies the restaurant and the organisation; this adds the organisation as
 * the entity, with its name. The state change that follows is a separate
 * entry, written by the state code above.
 */
export async function recordBillingAction(
  by: EventBy,
  orgId: string,
  event: Omit<EventInput, "entity">,
): Promise<void> {
  try {
    if (event.changes && event.changes.length === 0) return;
    const [org] = await db
      .select({ name: organisations.name })
      .from(organisations)
      .where(eq(organisations.id, orgId))
      .limit(1);
    await recordEvent(by, {
      ...event,
      entity: { type: "organisation", id: orgId, label: org?.name ?? null },
    });
  } catch (err) {
    console.error(`[events] could not record ${event.action}:`, err);
  }
}

/**
 * Name of an organisation, for entries that show it instead of its id. Never
 * throws; inside a transaction it reads in a savepoint, so a failure leaves
 * the caller's transaction usable.
 */
export async function organisationName(orgId: string | null | undefined, tx?: Tx): Promise<string | null> {
  if (!orgId) return null;
  const read = async (conn: typeof db | Tx) => {
    const [org] = await conn
      .select({ name: organisations.name })
      .from(organisations)
      .where(eq(organisations.id, orgId))
      .limit(1);
    return org?.name ?? null;
  };
  try {
    return tx ? await tx.transaction((savepoint) => read(savepoint)) : await read(db);
  } catch (err) {
    console.error("[events] could not read the name of an organisation:", err);
    return null;
  }
}

/**
 * A platform admin had a failed Stripe event processed again. The entry
 * names the event by id and type; nothing of its payload gets in. Call it
 * only when the replay ran (not for an unknown or not-failed event).
 */
export async function recordStripeReplay(
  by: EventBy,
  input: { eventId: string; organisationId: string | null; failedAgain: boolean },
): Promise<void> {
  try {
    const [row] = await db
      .select({ type: stripeEvents.type })
      .from(stripeEvents)
      .where(eq(stripeEvents.id, input.eventId))
      .limit(1);
    const label = row?.type ? `${input.eventId} (${row.type})` : input.eventId;
    await recordEvent(by, {
      action: "platform.billing.replayed",
      restaurantId: null,
      organisationId: input.organisationId,
      entity: { type: "stripe_event", id: input.eventId, label },
      ...(input.failedAgain
        ? { summary: `Stripe-Ereignis erneut verarbeitet, wieder fehlgeschlagen: ${label}` }
        : {}),
    });
  } catch (err) {
    console.error("[events] could not record platform.billing.replayed:", err);
  }
}

/** The restaurants chosen to stay online after a scheduled downgrade. Never throws. */
export async function keepChoiceOf(orgId: string): Promise<string[] | null> {
  try {
    const [org] = await db
      .select({ keep: organisations.pendingKeepRestaurants })
      .from(organisations)
      .where(eq(organisations.id, orgId))
      .limit(1);
    return org?.keep ?? null;
  } catch (err) {
    console.error("[events] could not read the restaurants to keep:", err);
    return null;
  }
}

/** The owner chose which restaurants stay online after the downgrade: names, not ids. */
export async function recordKeepChoice(
  by: EventBy,
  orgId: string,
  before: readonly string[] | null,
  after: readonly string[] | null,
): Promise<void> {
  try {
    const own = await db
      .select({ id: restaurants.id, name: restaurants.name })
      .from(restaurants)
      .where(eq(restaurants.orgId, orgId))
      .orderBy(asc(restaurants.createdAt), asc(restaurants.id));
    const names = (ids: readonly string[] | null) => {
      const chosen = own.filter((r) => (ids ?? []).includes(r.id)).map((r) => r.name);
      return chosen.length > 0 ? chosen : null;
    };
    await recordBillingAction(by, orgId, {
      action: "billing.plan.keep_choice",
      changes: change("keepRestaurants", names(before), names(after)),
    });
  } catch (err) {
    console.error("[events] could not record billing.plan.keep_choice:", err);
  }
}

/**
 * The pack-credit balance changed for a reason other than a reservation: a
 * purchase completed, a refund or a dispute took credits back. Consumption
 * and release of single credits are not recorded; the credit ledger has them.
 */
export async function recordPackCredits(
  by: EventBy,
  input: {
    action: "billing.pack.purchased" | "billing.credits.changed";
    orgId: string;
    /** Looked up when left out. */
    orgName?: string | null;
    unit?: "reservation" | "sms";
    before: number;
    after: number;
    summary: string;
  },
  tx: Tx,
): Promise<void> {
  try {
    const changes = change(input.unit === "sms" ? "smsCredits" : "packCredits", input.before, input.after);
    if (changes.length === 0) return;
    let name = input.orgName ?? null;
    if (input.orgName === undefined) {
      const [org] = await tx
        .select({ name: organisations.name })
        .from(organisations)
        .where(eq(organisations.id, input.orgId))
        .limit(1);
      name = org?.name ?? null;
    }
    await recordEvent(
      by,
      {
        action: input.action,
        restaurantId: null,
        organisationId: input.orgId,
        entity: { type: "organisation", id: input.orgId, label: name },
        summary: input.summary,
        changes,
      },
      tx,
    );
  } catch (err) {
    console.error(`[events] could not record ${input.action}:`, err);
  }
}
