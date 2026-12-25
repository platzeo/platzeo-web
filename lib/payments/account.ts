/**
 * The Stripe account of an organisation: made, set up at Stripe, read again,
 * disconnected. The restaurant is the merchant: it pays Stripe's fees, Stripe
 * collects what it has to know and carries the losses. We get a share of the
 * money that was collected (application fee).
 */
import { and, count, eq, gt, gte, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { db } from "@/lib/db";
import {
  eventSignups,
  events,
  guestPayments,
  organisations,
  paymentAccounts,
  paymentDisputes,
  paymentRefunds,
  reservations,
  resourceBookings,
  restaurants,
  voucherEntries,
  vouchers,
} from "@/lib/db/schema";
import { BillingError } from "@/lib/billing/errors";
import { sendBillingMail } from "@/lib/billing/notify";
import { claimNewest } from "@/lib/billing/stripe-events";
import type { BillingEffect } from "@/lib/billing/subscription";
import { todayStr } from "@/lib/dates";
import { change, recordEvent, type EventBy, type Tx } from "@/lib/events";
import { guestOrigin } from "@/lib/custom-domain/active";
import { appBaseUrl } from "@/lib/security";
import { loggable } from "@/lib/stripe-error";
import { CUT_OFF, accountLine, accountState, canCharge, type AccountState } from "./account-state";
import { isRefusal } from "./attempts";
import { livemode, paymentsStripe } from "./config";
import { OPEN_DISPUTES, OPEN_REFUNDS, newKey, type Conn } from "./store";

export type PaymentAccount = typeof paymentAccounts.$inferSelect;

/** Read from Stripe again when the stored state is older than this. */
const FRESH_MS = 10 * 60_000;

const ofOrganisation = (orgId: string) =>
  and(eq(paymentAccounts.orgId, orgId), eq(paymentAccounts.livemode, livemode()), isNull(paymentAccounts.replacedAt));

/** The account of an organisation in the current mode, unless it is disconnected. */
export async function paymentAccountOf(orgId: string | null, conn: Conn = db): Promise<PaymentAccount | null> {
  if (!orgId) return null;
  const [row] = await conn
    .select()
    .from(paymentAccounts)
    .where(and(ofOrganisation(orgId), isNull(paymentAccounts.disconnectedAt)))
    .limit(1);
  return row ?? null;
}

/** Every account the organisation has had at Stripe, the current one first: their payments stay the owner's. */
export async function allAccountsOf(orgId: string | null): Promise<PaymentAccount[]> {
  if (!orgId) return [];
  return db
    .select()
    .from(paymentAccounts)
    .where(and(eq(paymentAccounts.orgId, orgId), eq(paymentAccounts.livemode, livemode()), isNotNull(paymentAccounts.stripeAccountId)))
    .orderBy(sql`${paymentAccounts.replacedAt} DESC NULLS FIRST`);
}

// ── What Stripe says about it ─────────────────────────────────────

function payoutTarget(account: Stripe.Account): string | null {
  const target = account.external_accounts?.data.find((a) => a.default_for_currency) ?? account.external_accounts?.data[0];
  if (!target?.last4) return null;
  return `${target.object === "bank_account" ? target.country : (target.brand ?? "")}•• ${target.last4}`.slice(0, 40);
}

/**
 * Take over the state of an account; null: the restaurant took our access
 * away. Answers the mail to the owner when guests can no longer pay.
 */
export async function accountReported(tx: Tx, id: string, said: Stripe.Account | null): Promise<BillingEffect[]> {
  const [before] = await tx.select().from(paymentAccounts).where(eq(paymentAccounts.id, id)).for("update");
  const now = new Date();
  const [after] = await tx
    .update(paymentAccounts)
    .set(
      said
        ? {
            chargesEnabled: said.charges_enabled,
            cardPayments: said.capabilities?.card_payments ?? "inactive",
            payoutsEnabled: said.payouts_enabled,
            detailsSubmitted: said.details_submitted,
            disabledReason: said.requirements?.disabled_reason?.slice(0, 64) ?? null,
            requirements: [...new Set([...(said.requirements?.past_due ?? []), ...(said.requirements?.currently_due ?? [])])],
            payoutTo: payoutTarget(said) ?? before.payoutTo,
            syncedAt: now,
            updatedAt: now,
          }
        : { disabledReason: CUT_OFF, chargesEnabled: false, payoutsEnabled: false, disconnectedAt: before.disconnectedAt ?? now, syncedAt: now, updatedAt: now },
    )
    .where(eq(paymentAccounts.id, id))
    .returning();
  const [from, to] = [accountState(before), accountState(after)];
  if (from !== to && after.orgId) {
    await recordEvent(
      { system: "stripe" },
      {
        action: "payment.account.changed",
        restaurantId: null,
        organisationId: after.orgId,
        entity: { type: "payment_account", id, label: null },
        summary: `Stripe-Konto: ${accountLine(after)}`,
        realtime: false,
      },
      tx,
    );
  }
  if (!after.orgId || !canCharge(before) || canCharge(after) || before.disconnectedAt) return [];
  return [stoppedMail(after)];
}

/** The mail "guests cannot pay any more", once per day and account. */
function stoppedMail(account: PaymentAccount): BillingEffect {
  return {
    orgId: account.orgId,
    kind: "guest_payments_stopped",
    key: `${account.id}:${todayStr()}`,
    ctx: { detail: accountLine(account), billingUrl: `${appBaseUrl()}${ACCOUNT_PAGE}` },
  };
}

/** Tell the owner that a booking went through without its guarantee. */
export async function tellPaymentsStopped(account: PaymentAccount): Promise<void> {
  const { orgId, kind, key, ctx } = stoppedMail(account);
  if (orgId) await sendBillingMail(orgId, kind, key, ctx);
}

/** Ask Stripe how the account stands now. The stored state stays when Stripe does not answer. */
export async function refreshAccount(account: PaymentAccount, maxAgeMs = 0): Promise<PaymentAccount> {
  if (!account.stripeAccountId) return account;
  if (account.syncedAt && Date.now() - account.syncedAt.getTime() < maxAgeMs) return account;
  const stripeAccountId = account.stripeAccountId;
  let said: Stripe.Account;
  const askedAt = new Date();
  try {
    said = await paymentsStripe().accounts.retrieve(stripeAccountId, {}, { timeout: 5_000, maxNetworkRetries: 0 });
  } catch (err) {
    console.error(`[payments] account ${stripeAccountId} could not be read:`, loggable(err));
    return account;
  }
  const effects = await db.transaction(async (tx) => {
    // An event from before this answer does not replace it.
    const newest = await claimNewest(tx, {
      accountId: stripeAccountId,
      objectId: stripeAccountId,
      kind: "account",
      orgId: account.orgId,
      at: askedAt,
      type: "read",
    });
    return newest ? accountReported(tx, account.id, said) : [];
  });
  for (const e of effects) if (e.orgId) await sendBillingMail(e.orgId, e.kind, e.key, e.ctx);
  const [row] = await db.select().from(paymentAccounts).where(eq(paymentAccounts.id, account.id));
  return row;
}

/** For a booking: the account if guests can pay to it right now. */
export async function accountForPayment(orgId: string | null): Promise<{ account: PaymentAccount | null; usable: boolean }> {
  const stored = await paymentAccountOf(orgId);
  if (!stored?.stripeAccountId) return { account: stored, usable: false };
  const account = await refreshAccount(stored, FRESH_MS);
  return { account, usable: canCharge(account) };
}

// ── The owner's side ──────────────────────────────────────────────

export const ACCOUNT_PAGE = "/admin/settings?tab=booking";

/** The part of the account a booking statement can show: Latin letters, 5 to 22 characters. */
export function statementName(name: string): string | undefined {
  const plain = name
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .replace(/Ä/g, "Ae").replace(/Ö/g, "Oe").replace(/Ü/g, "Ue")
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9 .&-]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 22)
    .trim();
  return plain.length >= 5 && /[A-Za-z]/.test(plain) ? plain : undefined;
}

/** The row is written first: two clicks ask with the same key and get the same account. */
async function accountRow(orgId: string): Promise<PaymentAccount> {
  // One that Stripe does not let us at any more is of no use for a new start.
  await db
    .update(paymentAccounts)
    .set({ replacedAt: new Date(), updatedAt: new Date() })
    .where(and(ofOrganisation(orgId), eq(paymentAccounts.disabledReason, CUT_OFF)));
  await db
    .insert(paymentAccounts)
    .values({ orgId, livemode: livemode(), idempotencyKey: newKey() })
    .onConflictDoNothing({ target: [paymentAccounts.orgId, paymentAccounts.livemode], where: isNull(paymentAccounts.replacedAt) });
  // An account that was disconnected is taken up again.
  const [row] = await db
    .update(paymentAccounts)
    .set({ disconnectedAt: null, updatedAt: new Date() })
    .where(ofOrganisation(orgId))
    .returning();
  return row;
}

/**
 * Express with Stripe's own prices and with the losses at Stripe exists since
 * this version of the API. Only the call that makes the account uses it.
 */
const ACCOUNT_API_VERSION = "2026-06-24.preview";

/** A page at Stripe where the owner enters what is missing. */
export async function onboardingLink({
  by,
  orgId,
  ownerEmail,
  again = false,
}: {
  by: EventBy;
  orgId: string;
  ownerEmail: string;
  again?: boolean;
}): Promise<string> {
  const stripe = paymentsStripe();
  let row = await accountRow(orgId);
  if (!row.stripeAccountId) {
    const places = await db
      .select({ name: restaurants.name, slug: restaurants.slug })
      .from(restaurants)
      .where(eq(restaurants.orgId, orgId))
      .orderBy(restaurants.createdAt);
    const [org] = await db.select({ name: organisations.name }).from(organisations).where(eq(organisations.id, orgId));
    const name = places.length === 1 ? places[0].name : org.name;
    const statement = statementName(name);
    const wanted: Stripe.AccountCreateParams = {
      country: "DE",
      email: ownerEmail,
      controller: {
        stripe_dashboard: { type: "express" },
        requirement_collection: "stripe",
        fees: { payer: "account" },
        losses: { payments: "stripe" },
      },
      capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
      business_profile: {
        name,
        mcc: "5812",
        ...(places[0] && !appBaseUrl().includes("localhost") ? { url: await guestOrigin(places[0].slug) } : {}),
      },
      ...(statement ? { settings: { payments: { statement_descriptor: statement } } } : {}),
      metadata: { organisation: orgId },
    };
    let account: Stripe.Account;
    try {
      account = await stripe.accounts.create(wanted, { idempotencyKey: row.idempotencyKey, apiVersion: ACCOUNT_API_VERSION });
    } catch (err) {
      if (!isRefusal(err)) throw err;
      // Never another kind of account: the losses would be ours. Stripe
      // repeats a refusal under the same key, so the next try gets a new one.
      await db.update(paymentAccounts).set({ idempotencyKey: newKey() }).where(eq(paymentAccounts.id, row.id));
      console.error("[payments] Stripe refused to make an account:", loggable(err));
      throw new BillingError(
        "ACCOUNT_REFUSED",
        "Das Stripe-Konto konnte nicht eingerichtet werden. Wir sehen uns das an, bitte versuchen Sie es später noch einmal.",
        502,
      );
    }
    [row] = await db
      .update(paymentAccounts)
      .set({ stripeAccountId: account.id, updatedAt: new Date() })
      .where(eq(paymentAccounts.id, row.id))
      .returning();
    await db.transaction((tx) => accountReported(tx, row.id, account));
    await recordEvent(by, {
      action: "payment.account.started",
      restaurantId: null,
      organisationId: orgId,
      entity: { type: "payment_account", id: row.id, label: null },
      realtime: false,
    });
  }
  try {
    const link = await stripe.accountLinks.create({
      account: row.stripeAccountId!,
      type: "account_onboarding",
      // Stripe sends the owner here when the link is too old: the page asks for a new one.
      refresh_url: `${appBaseUrl()}${ACCOUNT_PAGE}&stripe=refresh`,
      return_url: `${appBaseUrl()}${ACCOUNT_PAGE}&stripe=return`,
    });
    return link.url;
  } catch (err) {
    // The event that says so has not arrived. Once: the next account is new.
    if (!lostAccess(err) || again) throw err;
    await db.transaction((tx) => accountReported(tx, row.id, null));
    return onboardingLink({ by, orgId, ownerEmail, again: true });
  }
}

/** Stripe does not let us at this account any more. Not the same as a key of ours that does not work. */
const lostAccess = (err: unknown): boolean =>
  (err as { type?: string } | null)?.type === "StripePermissionError" || (err as { code?: string } | null)?.code === "account_invalid";

/** The owner's own pages at Stripe: payouts, bank account, documents. */
export async function dashboardLink(orgId: string): Promise<string> {
  const account = await paymentAccountOf(orgId);
  if (!account?.stripeAccountId || !account.detailsSubmitted) {
    throw new BillingError("NO_ACCOUNT", "Das Stripe-Konto ist noch nicht eingerichtet.", 409);
  }
  return (await paymentsStripe().accounts.createLoginLink(account.stripeAccountId)).url;
}

export type AccountView = { state: AccountState; line: string; canDisconnect: boolean; /** Charges no VAT (lib/payments/vat.ts). */ smallBusiness: boolean };

export async function accountView(orgId: string): Promise<AccountView> {
  const stored = await paymentAccountOf(orgId);
  const account = stored?.stripeAccountId ? await refreshAccount(stored) : null;
  const [{ smallBusiness }] = await db.select({ smallBusiness: organisations.smallBusiness }).from(organisations).where(eq(organisations.id, orgId));
  if (!account) {
    const [last] = await allAccountsOf(orgId);
    if (last && !last.replacedAt && last.disabledReason === CUT_OFF) {
      return { state: accountState(last), line: accountLine(last), canDisconnect: false, smallBusiness };
    }
  }
  return {
    state: accountState(account),
    line: accountLine(account),
    canDisconnect: !!account && (await whatIsOpen(account.id)) === null,
    smallBusiness,
  };
}

/** For everything that is sold from now on. */
export async function setSmallBusiness({ by, orgId, smallBusiness }: { by: EventBy; orgId: string; smallBusiness: boolean }): Promise<void> {
  await db.transaction(async (tx) => {
    const [before] = await tx.select().from(organisations).where(eq(organisations.id, orgId)).for("update");
    if (!before || before.smallBusiness === smallBusiness) return;
    await tx.update(organisations).set({ smallBusiness, updatedAt: new Date() }).where(eq(organisations.id, orgId));
    await recordEvent(
      by,
      {
        action: "organisation.vat.changed",
        restaurantId: null,
        organisationId: orgId,
        entity: { type: "organisation", id: orgId, label: before.name },
        changes: change("smallBusiness", before.smallBusiness, smallBusiness),
        realtime: false,
      },
      tx,
    );
  });
}

/** Why the account cannot go yet, for the owner; null: nothing depends on it. */
export async function whatIsOpen(accountId: string, conn: Conn = db): Promise<string | null> {
  const mine = eq(guestPayments.accountId, accountId);
  const [cards] = await conn
    .select({ n: count() })
    .from(guestPayments)
    .where(and(mine, inArray(guestPayments.status, ["open", "secured"])));
  if (cards.n > 0) return "Zu kommenden Terminen sind noch Karten hinterlegt, oder ein Gast bezahlt gerade.";
  const [tickets] = await conn
    .select({ n: count() })
    .from(guestPayments)
    .leftJoin(eventSignups, and(eq(guestPayments.subjectType, "signup"), eq(eventSignups.id, guestPayments.subjectId)))
    .leftJoin(events, eq(events.id, eventSignups.eventId))
    .leftJoin(resourceBookings, and(eq(guestPayments.subjectType, "activity"), eq(resourceBookings.id, guestPayments.subjectId)))
    .where(
      and(
        mine,
        eq(guestPayments.status, "paid"),
        or(
          and(ne(eventSignups.status, "cancelled"), gt(events.endsAt, sql`now()`)),
          and(inArray(resourceBookings.status, ["pending", "confirmed"]), gt(resourceBookings.endsAt, sql`now()`)),
        ),
      ),
    );
  if (tickets.n > 0) return "Für kommende Veranstaltungen oder Aktivitäten haben Gäste schon bezahlt.";
  const [open] = await conn
    .select({ n: count() })
    .from(guestPayments)
    .innerJoin(vouchers, and(eq(guestPayments.subjectType, "voucher"), eq(vouchers.id, guestPayments.subjectId)))
    .where(
      and(
        mine,
        eq(guestPayments.status, "paid"),
        gte(vouchers.validUntil, todayStr()),
        sql`(SELECT e.balance FROM ${voucherEntries} e WHERE e.voucher_id = ${vouchers.id} ORDER BY e.seq DESC LIMIT 1) > 0`,
      ),
    );
  if (open.n > 0) return "Auf online verkauften Gutscheinen ist noch Geld.";
  const [deposits] = await conn
    .select({ n: count() })
    .from(guestPayments)
    .innerJoin(reservations, eq(reservations.id, guestPayments.subjectId))
    .where(
      and(
        mine,
        eq(guestPayments.status, "paid"),
        eq(guestPayments.kind, "deposit"),
        inArray(reservations.status, ["pending", "confirmed", "seated"]),
      ),
    );
  if (deposits.n > 0) return "Für kommende Reservierungen sind noch Anzahlungen da.";
  const [refunds] = await conn
    .select({ n: count() })
    .from(paymentRefunds)
    .innerJoin(guestPayments, eq(guestPayments.id, paymentRefunds.paymentId))
    .where(and(mine, inArray(paymentRefunds.state, [...OPEN_REFUNDS])));
  if (refunds.n > 0) return "Es sind noch Rückerstattungen unterwegs.";
  const [disputes] = await conn
    .select({ n: count() })
    .from(paymentDisputes)
    .innerJoin(guestPayments, eq(guestPayments.id, paymentDisputes.paymentId))
    .where(and(mine, inArray(paymentDisputes.state, OPEN_DISPUTES)));
  if (disputes.n > 0) return "Ein Gast hat eine Zahlung bei der Bank beanstandet, die Entscheidung steht aus.";
  return null;
}

/**
 * The organisation stops taking payments. The account stays at Stripe and its
 * events are still heard, for what was paid before.
 */
export async function disconnectAccount({ by, orgId }: { by: EventBy; orgId: string }): Promise<void> {
  await db.transaction(async (tx) => {
    const [account] = await tx
      .select()
      .from(paymentAccounts)
      .where(and(ofOrganisation(orgId), isNull(paymentAccounts.disconnectedAt)))
      .for("update");
    if (!account) throw new BillingError("NO_ACCOUNT", "Es ist kein Stripe-Konto verbunden.", 409);
    const open = await whatIsOpen(account.id, tx);
    if (open) throw new BillingError("PAYMENTS_OPEN", `${open} Danach können Sie das Konto trennen.`, 409);
    await tx
      .update(paymentAccounts)
      .set({ disconnectedAt: new Date(), updatedAt: new Date() })
      .where(eq(paymentAccounts.id, account.id));
    // Nobody can pay any more, so no restaurant asks for it.
    await tx.update(restaurants).set({ guaranteeMode: "off", updatedAt: new Date() }).where(eq(restaurants.orgId, orgId));
    await recordEvent(
      by,
      {
        action: "payment.account.disconnected",
        restaurantId: null,
        organisationId: orgId,
        entity: { type: "payment_account", id: account.id, label: null },
        realtime: false,
      },
      tx,
    );
  });
}

/**
 * Apple Pay and Google Pay show up only on hosts the account is registered
 * for. Asked once per host; without it a card still works.
 */
export async function registerWalletHost(account: PaymentAccount, slug: string): Promise<void> {
  const host = new URL(await guestOrigin(slug)).host;
  if (host.includes("localhost") || account.domains.includes(host)) return;
  try {
    await paymentsStripe().paymentMethodDomains.create({ domain_name: host }, { stripeAccount: account.stripeAccountId! });
    await db
      .update(paymentAccounts)
      .set({ domains: sql`${paymentAccounts.domains} || ${JSON.stringify([host])}::jsonb` })
      .where(and(eq(paymentAccounts.id, account.id), or(sql`NOT ${paymentAccounts.domains} ? ${host}`)));
  } catch (err) {
    console.error(`[payments] ${host} could not be registered for Apple Pay and Google Pay:`, loggable(err));
  }
}
