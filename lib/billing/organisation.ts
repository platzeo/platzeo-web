/**
 * Creating organisations with a billing state, and the switches a platform
 * admin has (decision B15). Every restaurant belongs to an organisation
 * (decision B1): code that creates a restaurant without one must create one
 * here first.
 */
import { eq } from "drizzle-orm";
import { organisations } from "@/lib/db/schema";
import { applyRestaurantLimit } from "./gate";
import { PLANS, isPlanId, type PlanId } from "./plans";
import { isLiveSubscriptionStatus, type OrganisationRow, type Tx } from "./state";
import { logStatusChange, organisationStatusChange, type StatusCause } from "./status-log";
import { trialEndFor } from "./time";

/**
 * A new organisation on the 14-day trial (decision B7): no reservation limit,
 * loyalty included, ends at 23:59 Europe/Berlin on day 14. Used by signup;
 * use it as well wherever a restaurant is created for a new customer.
 * `cause` goes into the billing status log as the organisation's first row.
 */
export async function createTrialOrganisation(
  tx: Tx,
  args: { name: string; billingEmail: string; plan?: PlanId; now?: Date; cause: StatusCause },
): Promise<OrganisationRow> {
  const now = args.now ?? new Date();
  const [org] = await tx
    .insert(organisations)
    .values({
      name: args.name,
      billingEmail: args.billingEmail,
      plan: args.plan ?? "starter",
      billingStatus: "trialing",
      trialEndsAt: trialEndFor(now),
    })
    .returning();
  await logStatusChange(tx, organisationStatusChange(args.cause, org.id, null, org, org.createdAt));
  return org;
}

/**
 * Mark an organisation as billing-exempt, or end the exemption. Exempt: no
 * charge, no quota, never paused, no restaurant limit. Ending it starts a
 * fresh 14-day trial unless the organisation has a running subscription, so
 * nobody is paused the moment the switch is flipped. A trial end that lies
 * later than those 14 days (the platform extended it) stays: ending the
 * exemption never shortens a trial.
 */
export async function setBillingExempt(
  tx: Tx,
  orgId: string,
  exempt: boolean,
  now: Date = new Date(),
): Promise<OrganisationRow | null> {
  const [org] = await tx.select().from(organisations).where(eq(organisations.id, orgId)).for("update");
  if (!org) return null;
  if (org.billingExempt === exempt) return org;

  const set: Partial<typeof organisations.$inferInsert> = { billingExempt: exempt, updatedAt: now };
  const subscribed =
    !!org.stripeSubscriptionId && isLiveSubscriptionStatus(org.stripeSubscriptionStatus);
  if (!exempt && !subscribed) {
    const fresh = trialEndFor(now);
    const kept = org.trialEndsAt && org.trialEndsAt.getTime() > fresh.getTime() ? org.trialEndsAt : fresh;
    Object.assign(set, {
      billingStatus: "trialing",
      trialEndsAt: kept,
      pausedAt: null,
      pausedReason: null,
      pastDueSince: null,
    } satisfies Partial<typeof organisations.$inferInsert>);
  }
  const [updated] = await tx
    .update(organisations)
    .set(set)
    .where(eq(organisations.id, orgId))
    .returning();
  // Only a platform admin switches the exemption.
  await logStatusChange(tx, organisationStatusChange("platform_admin", orgId, org, updated, now));
  // Exempt organisations have no restaurant limit; without the exemption the
  // plan's limit applies again.
  const plan = isPlanId(updated.plan) ? updated.plan : "starter";
  await applyRestaurantLimit(tx, orgId, exempt ? null : PLANS[plan].restaurantLimit);
  return updated;
}

/** Give an organisation a new trial end (platform admin: "extend the trial"). */
export async function setTrialEnd(tx: Tx, orgId: string, trialEndsAt: Date): Promise<void> {
  const [org] = await tx.select().from(organisations).where(eq(organisations.id, orgId)).for("update");
  if (!org) return;
  const now = new Date();
  const set: Partial<typeof organisations.$inferInsert> = { trialEndsAt, updatedAt: now };
  // A trial that had already run out comes back to life with the new date.
  if (org.billingStatus === "paused" && org.pausedReason === "trial_expired") {
    Object.assign(set, { billingStatus: "trialing", pausedAt: null, pausedReason: null });
  }
  await tx.update(organisations).set(set).where(eq(organisations.id, orgId));
  await logStatusChange(tx, organisationStatusChange("platform_admin", orgId, org, { ...org, ...set }, now));
}
