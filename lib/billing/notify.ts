/**
 * Sending billing mails, each one once.
 *
 * A mail is identified by organisation, kind and a dedupe key (the trial end
 * date, the invoice id, the month ...). The row in `billing_notifications` is
 * claimed before sending, like the reminder cron claims `reminder_sent_at`,
 * so overlapping cron runs, webhook retries and the inline quota check can
 * all ask for the same mail and exactly one goes out. If sending fails the
 * claim is released and the next trigger tries again.
 *
 * Recipients: the organisation's billing address plus its owners (decision
 * B14), in one message.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  billingNotifications,
  organisations,
  restaurants,
  userRestaurants,
  users,
} from "@/lib/db/schema";
import { sendMail } from "@/lib/email/transport";
import {
  billingMailHtml,
  buildBillingMail,
  type BillingMailContext,
  type BillingMailKind,
} from "@/lib/email/billing-templates";
import { formatEur, foundingPartnerPriceCents, nextPlanUp } from "./plans";
import { isMetered, loadUsage, quotaStatus, type QuotaMailKind } from "./quota";
import { resolveBillingState, type DbOrTx } from "./state";
import { billingPeriodResetAt, formatBerlinDate, formatPeriod, nextBillingPeriod } from "./time";
import { billingPageUrl } from "./urls";

export type NotifyResult = "sent" | "duplicate" | "no_recipient" | "failed";

/** Billing address and owners of an organisation, lower-cased, no duplicates. */
export async function billingRecipients(orgId: string, conn: DbOrTx = db): Promise<string[]> {
  const [org] = await conn
    .select({ billingEmail: organisations.billingEmail })
    .from(organisations)
    .where(eq(organisations.id, orgId))
    .limit(1);
  if (!org) return [];

  const orgOwners = await conn
    .select({ email: users.email })
    .from(users)
    .where(and(eq(users.orgId, orgId), eq(users.role, "org_owner")));
  const restaurantOwners = await conn
    .select({ email: users.email })
    .from(userRestaurants)
    .innerJoin(users, eq(users.id, userRestaurants.userId))
    .innerJoin(restaurants, eq(restaurants.id, userRestaurants.restaurantId))
    .where(and(eq(restaurants.orgId, orgId), eq(userRestaurants.role, "restaurant_owner")));

  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [org.billingEmail, ...orgOwners.map((u) => u.email), ...restaurantOwners.map((u) => u.email)]) {
    const email = (raw ?? "").trim().toLowerCase();
    if (!email || !email.includes("@") || seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

/** True when this call won the right to send the mail. */
export async function claimNotification(
  orgId: string,
  kind: string,
  dedupeKey: string,
  conn: DbOrTx = db,
): Promise<boolean> {
  const rows = await conn
    .insert(billingNotifications)
    .values({ orgId, kind, dedupeKey: dedupeKey.slice(0, 80) })
    .onConflictDoNothing()
    .returning({ kind: billingNotifications.kind });
  return rows.length > 0;
}

async function releaseNotification(orgId: string, kind: string, dedupeKey: string): Promise<void> {
  await db
    .delete(billingNotifications)
    .where(
      and(
        eq(billingNotifications.orgId, orgId),
        eq(billingNotifications.kind, kind),
        eq(billingNotifications.dedupeKey, dedupeKey.slice(0, 80)),
      ),
    )
    .catch((err) => console.error("[billing] could not release mail claim", err));
}

/**
 * Send one billing mail to the organisation, at most once per
 * (kind, dedupeKey). `ctx` holds the values the text needs; organisation
 * name and the billing page link are filled in here.
 */
export async function sendBillingMail(
  orgId: string,
  kind: BillingMailKind,
  dedupeKey: string,
  ctx: Partial<BillingMailContext> = {},
): Promise<NotifyResult> {
  if (!(await claimNotification(orgId, kind, dedupeKey))) return "duplicate";
  try {
    const [org] = await db
      .select({ name: organisations.name })
      .from(organisations)
      .where(eq(organisations.id, orgId))
      .limit(1);
    const to = await billingRecipients(orgId);
    if (!org || to.length === 0) {
      console.warn(`[billing] no recipient for ${kind} (organisation ${orgId})`);
      // Keep the claim: asking again would find no recipient either.
      return "no_recipient";
    }
    const mail = buildBillingMail(kind, {
      orgName: org.name,
      billingUrl: billingPageUrl(),
      ...ctx,
    });
    const ok = await sendMail({
      to: to.join(", "),
      subject: mail.subject,
      html: billingMailHtml(mail),
      fromName: "platzeo",
    });
    if (!ok) {
      await releaseNotification(orgId, kind, dedupeKey);
      return "failed";
    }
    return "sent";
  } catch (err) {
    console.error(`[billing] sending ${kind} failed`, { orgId, err });
    await releaseNotification(orgId, kind, dedupeKey);
    return "failed";
  }
}

/**
 * Alert for the platform team (`BILLING_ALERT_EMAIL`). Not deduplicated
 * here; callers pass an organisation and key when they want that.
 */
export async function sendPlatformAlert(
  kind: Extract<BillingMailKind, `alert_${string}`>,
  ctx: Partial<BillingMailContext>,
  dedupe?: { orgId: string; key: string },
): Promise<NotifyResult> {
  const to = (process.env.BILLING_ALERT_EMAIL ?? "").trim();
  if (!to) {
    console.error(`[billing] ${kind}: BILLING_ALERT_EMAIL is not set`, ctx.detail ?? "");
    return "no_recipient";
  }
  if (dedupe && !(await claimNotification(dedupe.orgId, kind, dedupe.key))) return "duplicate";
  const mail = buildBillingMail(kind, {
    orgName: ctx.orgName ?? "(unbekannt)",
    billingUrl: billingPageUrl(),
    ...ctx,
  });
  const ok = await sendMail({
    to,
    subject: mail.subject,
    html: billingMailHtml(mail),
    fromName: "platzeo",
  });
  if (!ok && dedupe) await releaseNotification(dedupe.orgId, kind, dedupe.key);
  return ok ? "sent" : "failed";
}

/**
 * The usage mails (80 %, 100 %, packs used up, booking stopped) for a month.
 * Called after the booking transaction committed, and again by the cron as a
 * safety net; the dedupe key is the month, so each goes out once per month.
 */
export async function sendQuotaMails(
  orgId: string,
  period: string,
  kinds: readonly QuotaMailKind[],
): Promise<number> {
  if (kinds.length === 0) return 0;
  const [org] = await db
    .select()
    .from(organisations)
    .where(eq(organisations.id, orgId))
    .limit(1);
  if (!org) return 0;
  const state = resolveBillingState(org);
  if (!isMetered(state)) return 0;
  const q = quotaStatus(state, await loadUsage(orgId, period));
  const next = nextPlanUp(state.plan);
  const ctx: Partial<BillingMailContext> = {
    planName: state.plan.name,
    planPrice: formatEur(state.plan.priceCents),
    month: formatPeriod(period),
    date: formatBerlinDate(billingPeriodResetAt(period)),
    used: q.used,
    quota: q.quota ?? 0,
    monthsOver: q.monthsOver,
    nextMonth: formatPeriod(nextBillingPeriod(period)),
    graceLeft: q.graceLeft,
    credits: q.packCredits,
    ...(next && {
      nextPlanName: next.name,
      nextPlanPrice: formatEur(
        state.foundingPartner ? foundingPartnerPriceCents(next.priceCents) : next.priceCents,
      ),
      nextPlanQuota: next.reservationQuota,
    }),
  };
  let sentCount = 0;
  for (const kind of kinds) {
    if ((await sendBillingMail(orgId, kind, period, ctx)) === "sent") sentCount += 1;
  }
  return sentCount;
}

/** Fire-and-forget variant for request handlers: never throws, never blocks the response. */
export function sendQuotaMailsInBackground(
  orgId: string | null,
  period: string,
  kinds: readonly QuotaMailKind[],
): void {
  if (!orgId || kinds.length === 0) return;
  sendQuotaMails(orgId, period, kinds).catch((err) =>
    console.error("[billing] quota mails failed", { orgId, period, kinds, err }),
  );
}

/** Which of the given (kind, key) mails already went out. For tests and the billing page. */
export async function sentNotifications(orgId: string, kinds?: readonly string[]) {
  return db
    .select()
    .from(billingNotifications)
    .where(
      and(
        eq(billingNotifications.orgId, orgId),
        kinds && kinds.length > 0 ? inArray(billingNotifications.kind, [...kinds]) : sql`true`,
      ),
    );
}
