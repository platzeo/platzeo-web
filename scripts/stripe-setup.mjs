#!/usr/bin/env node
/**
 * Creates what Platzeo needs in a Stripe account: the three plans, the
 * loyalty add-on and the reservation pack, each with a price that carries a
 * fixed lookup key, the 19 % inclusive VAT rate the invoices show, the
 * founding-partner coupon, plus (optionally) a customer portal
 * configuration. Then prints the env lines for the server and the webhook
 * events to subscribe to.
 *
 *   STRIPE_SECRET_KEY=sk_test_... node scripts/stripe-setup.mjs
 *   STRIPE_SECRET_KEY=sk_test_... node scripts/stripe-setup.mjs --portal
 *   node scripts/stripe-setup.mjs --dry-run            # no key, no network: show the plan
 *   STRIPE_SECRET_KEY=sk_live_... node scripts/stripe-setup.mjs --live --portal
 *
 * Safety:
 * - The key is read from the process environment only. No .env file is
 *   loaded: web/.env holds the live key.
 * - It refuses to run unless the key starts with sk_test_ (or rk_test_).
 *   A live key needs --live, spelled out.
 * - Safe to run again: products and the coupon are looked up by a fixed
 *   id, prices by their lookup key, the tax rate and the portal
 *   configuration by their metadata. An existing price with the right
 *   amount is reused; a price whose amount differs is NOT changed (Stripe
 *   prices are immutable): the script stops and says what to do. The same
 *   for a coupon with that id and other terms.
 *
 * Options:
 *   --dry-run                 print what would be created, call nothing
 *   --live                    allow a live key
 *   --portal                  also create a customer portal configuration
 *   --sms                     also the pack of 100 text messages
 *
 * VAT: every price is created with tax_behavior "inclusive". The amounts are
 * gross prices that include German VAT (19 %), as the pricing page says
 * (owner's decision M-024, 2026-10-12). Stripe cannot change the tax
 * behaviour of an existing price: an existing price with another tax
 * behaviour stops the script, like a price with another amount.
 * The tax rate (19 %, inclusive, DE, VAT) changes no amount; it makes Stripe
 * show the VAT contained in each invoice (owner's decision S3PR-02). The app
 * uses it once STRIPE_TAX_RATE_ID is set to the id printed below.
 *
 * Founding partners (owner's decision S3PR-03): the coupon
 * "platzeo_founding_partner" takes 30 % off for as long as the subscription
 * runs ("forever") and applies to the three plan products only, so the
 * loyalty add-on and the packs stay at full price.
 *
 * The numbers below mirror lib/billing/plans.ts, which mirrors the pricing
 * page. Change all three together.
 */
import Stripe from "stripe";
import { COUPON, SETUP_MARK, SetupStop, TAX_RATE, ensureCoupon, ensureTaxRate } from "./stripe-setup-objects.mjs";

const CATALOGUE = [
  {
    product: { id: "platzeo_plan_starter", name: "Platzeo Starter", description: "1 Restaurant, 50 Online-Reservierungen pro Monat" },
    price: { lookupKey: "plan_starter_monthly", amount: 800, recurring: true, env: "STRIPE_PRICE_STARTER" },
    metadata: { kind: "plan", plan: "starter" },
  },
  {
    product: { id: "platzeo_plan_pro", name: "Platzeo Pro", description: "2 Restaurants, 200 Online-Reservierungen pro Monat" },
    price: { lookupKey: "plan_pro_monthly", amount: 2800, recurring: true, env: "STRIPE_PRICE_PRO" },
    metadata: { kind: "plan", plan: "pro" },
  },
  {
    // The plan id in the database stays "kette"; it is sold as "Max".
    product: { id: "platzeo_plan_kette", name: "Platzeo Max", description: "3 Restaurants, unbegrenzte Online-Reservierungen" },
    price: { lookupKey: "plan_kette_monthly", amount: 5800, recurring: true, env: "STRIPE_PRICE_KETTE" },
    metadata: { kind: "plan", plan: "kette" },
  },
  {
    product: { id: "platzeo_addon_loyalty", name: "Platzeo Treueprogramm", description: "Zusatzmodul Treueprogramm, zu jedem Tarif buchbar" },
    price: { lookupKey: "addon_loyalty_monthly", amount: 500, recurring: true, env: "STRIPE_PRICE_ADDON_LOYALTY" },
    metadata: { kind: "addon", addon: "loyalty" },
  },
  {
    product: { id: "platzeo_pack_reservations_50", name: "50 zusätzliche Reservierungen", description: "Paket mit 50 Online-Reservierungen, verfällt nicht" },
    price: { lookupKey: "pack_reservations_50", amount: 1000, recurring: false, env: "STRIPE_PRICE_PACK_RESERVATIONS" },
    metadata: { kind: "pack", size: "50" },
  },
];

/** Only with --sms: nothing is for sale before texts can be sent (SEVEN_API_KEY). */
const SMS_PACK = {
  product: { id: "platzeo_pack_sms_100", name: "100 SMS", description: "Paket mit 100 SMS an Gäste, verfällt nicht" },
  price: { lookupKey: "pack_sms_100", amount: 1500, recurring: false, env: "STRIPE_PRICE_PACK_SMS" },
  metadata: { kind: "pack", size: "100" },
};

// Keep in step with STRIPE_WEBHOOK_EVENTS in lib/billing/webhook.ts.
const WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "invoice.payment_failed",
  "invoice.payment_action_required",
  "charge.refunded",
  "refund.created",
  "refund.updated",
  "refund.failed",
  "charge.dispute.created",
  "charge.dispute.updated",
  "charge.dispute.closed",
  "customer.updated",
  "customer.deleted",
];

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const dryRun = flag("dry-run");
const allowLive = flag("live");
const withPortal = flag("portal");
if (flag("sms")) CATALOGUE.push(SMS_PACK);
// Gross prices (decision M-024). Not an option on purpose.
const TAX_BEHAVIOR = "inclusive";

function fail(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

if (option("tax-behavior") !== undefined) {
  fail(`--tax-behavior is gone: prices are always created with tax behaviour "${TAX_BEHAVIOR}" (VAT included).`);
}

const key = (process.env.STRIPE_SECRET_KEY ?? "").trim();
const isTestKey = /^(sk|rk)_test_/.test(key);
const isLiveKey = /^(sk|rk)_live_/.test(key);

if (!dryRun) {
  if (!key) {
    fail("STRIPE_SECRET_KEY is not set. Pass it in the environment of this command; no .env file is read.");
  }
  if (!isTestKey && !isLiveKey) {
    fail("STRIPE_SECRET_KEY does not look like a Stripe secret key (sk_test_... or sk_live_...).");
  }
  if (isLiveKey && !allowLive) {
    fail(
      "This is a LIVE key. Nothing was done.\n" +
        "Run against a test key first. To create the objects in the live account, add --live.",
    );
  }
}

const mode = dryRun ? "dry run" : isLiveKey ? "LIVE" : "test";
console.log(`Platzeo Stripe setup (${mode} mode, tax behaviour: ${TAX_BEHAVIOR}, prices include 19 % VAT)\n`);

const eur = (cents) => `${(cents / 100).toFixed(2)} EUR`;

async function ensureProduct(stripe, entry) {
  const { id, name, description } = entry.product;
  try {
    const existing = await stripe.products.retrieve(id);
    if (!existing.active) {
      fail(`Product ${id} exists but is archived. Unarchive it in the dashboard, then run again.`);
    }
    console.log(`  product ${id}: exists`);
    return existing.id;
  } catch (err) {
    if (err?.code !== "resource_missing") throw err;
  }
  const created = await stripe.products.create({ id, name, description, metadata: entry.metadata });
  console.log(`  product ${id}: created`);
  return created.id;
}

async function ensurePrice(stripe, entry, productId) {
  const { lookupKey, amount, recurring } = entry.price;
  const found = await stripe.prices.list({ lookup_keys: [lookupKey], active: true, limit: 1 });
  const existing = found.data[0];
  if (existing) {
    const sameAmount = existing.unit_amount === amount && existing.currency === "eur";
    const sameKind = recurring ? existing.recurring?.interval === "month" : !existing.recurring;
    if (existing.tax_behavior !== TAX_BEHAVIOR) {
      fail(
        `Price with lookup key ${lookupKey} exists (${existing.id}) with tax behaviour ` +
          `"${existing.tax_behavior ?? "unspecified"}", not "${TAX_BEHAVIOR}".\n` +
          "The tax behaviour of a price cannot be changed. Create the new price by hand with the same lookup key,\n" +
          `tax behaviour "${TAX_BEHAVIOR}" and "transfer lookup key" ticked, migrate the subscriptions, then run this script again.`,
      );
    }
    if (!sameAmount || !sameKind) {
      fail(
        `Price with lookup key ${lookupKey} exists (${existing.id}) but differs from the catalogue ` +
          `(${eur(existing.unit_amount ?? 0)} vs ${eur(amount)}).\n` +
          "Prices cannot be changed. Create the new price by hand with the same lookup key and\n" +
          '"transfer lookup key" ticked, migrate the subscriptions, then run this script again.',
      );
    }
    console.log(`  price ${lookupKey}: exists (${existing.id})`);
    return existing.id;
  }
  const created = await stripe.prices.create({
    product: productId,
    currency: "eur",
    unit_amount: amount,
    lookup_key: lookupKey,
    nickname: entry.product.name,
    metadata: entry.metadata,
    ...(recurring ? { recurring: { interval: "month" } } : {}),
    tax_behavior: TAX_BEHAVIOR,
  });
  console.log(`  price ${lookupKey}: created (${created.id})`);
  return created.id;
}

const PORTAL_MARK = SETUP_MARK;
/** The portal configuration an earlier run created, if it is still active. */
async function findPortalConfiguration(stripe) {
  for await (const configuration of stripe.billingPortal.configurations.list({ active: true, limit: 100 })) {
    if (configuration.metadata?.created_by === PORTAL_MARK) return configuration.id;
  }
  return null;
}

async function createPortalConfiguration(stripe) {
  // Payment method, invoices, billing data and cancelling. No plan changes:
  // those happen on Platzeo's own billing page.
  const configuration = await stripe.billingPortal.configurations.create({
    business_profile: { headline: "Platzeo: Zahlungsmittel, Rechnungen und Kündigung" },
    features: {
      payment_method_update: { enabled: true },
      invoice_history: { enabled: true },
      customer_update: { enabled: true, allowed_updates: ["email", "address", "tax_id", "name"] },
      subscription_cancel: { enabled: true, mode: "at_period_end" },
      subscription_update: { enabled: false },
    },
    metadata: { created_by: PORTAL_MARK },
  });
  return configuration.id;
}

const envLines = [];

if (dryRun) {
  for (const entry of CATALOGUE) {
    console.log(
      `  would ensure product ${entry.product.id} ("${entry.product.name}") and price ` +
        `${entry.price.lookupKey}: ${eur(entry.price.amount)} ${entry.price.recurring ? "per month" : "one-time"}, ` +
        `tax behaviour ${TAX_BEHAVIOR} (VAT included)`,
    );
    envLines.push(`${entry.price.env}=<price id>`);
  }
  console.log(
    `  would ensure tax rate "${TAX_RATE.displayName}" ${TAX_RATE.percentage} % inclusive (${TAX_RATE.country}, ${TAX_RATE.taxType}), ` +
      "found again by its metadata; it changes no amount and shows the VAT on the invoices",
  );
  envLines.push("STRIPE_TAX_RATE_ID=<txr id>");
  console.log(
    `  would ensure coupon ${COUPON.id} ("${COUPON.name}"): ${COUPON.percentOff} % off, duration ${COUPON.duration}, ` +
      `applies to ${COUPON.products.join(", ")} only (not the add-on, not the pack)`,
  );
  envLines.push(`STRIPE_COUPON_FOUNDING_PARTNER=${COUPON.id}`);
  if (withPortal) {
    console.log("  would create a customer portal configuration of its own, unless an earlier run made one (payment method, invoices, billing data, cancel at period end)");
    envLines.push("STRIPE_PORTAL_CONFIGURATION=<bpc id>");
  }
} else {
  const stripe = new Stripe(key);
  for (const entry of CATALOGUE) {
    const productId = await ensureProduct(stripe, entry);
    const priceId = await ensurePrice(stripe, entry, productId);
    envLines.push(`${entry.price.env}=${priceId}`);
  }
  try {
    const taxRate = await ensureTaxRate(stripe);
    console.log(`  tax rate ${TAX_RATE.percentage} % inclusive: ${taxRate.created ? "created" : "exists"} (${taxRate.id})`);
    envLines.push(`STRIPE_TAX_RATE_ID=${taxRate.id}`);
    const coupon = await ensureCoupon(stripe);
    console.log(`  coupon ${coupon.id}: ${coupon.created ? "created" : "exists"}`);
    envLines.push(`STRIPE_COUPON_FOUNDING_PARTNER=${coupon.id}`);
  } catch (err) {
    if (err instanceof SetupStop) fail(err.message);
    throw err;
  }
  if (withPortal) {
    // Our own configuration, never the account's default one: the account
    // may serve other products.
    const existing = await findPortalConfiguration(stripe);
    const id = existing ?? (await createPortalConfiguration(stripe));
    console.log(`  portal configuration: ${existing ? "exists" : "created"} (${id})`);
    envLines.push(`STRIPE_PORTAL_CONFIGURATION=${id}`);
  }
}

console.log(`
Env lines for the server (${mode} mode). The price ids are optional, the app
also finds the prices by lookup key. STRIPE_TAX_RATE_ID is needed for the VAT
line on the invoices. STRIPE_COUPON_FOUNDING_PARTNER is optional: the app uses
${COUPON.id} when it is empty.

${envLines.join("\n")}

Still to set by hand:

STRIPE_SECRET_KEY=            the secret key of this account
STRIPE_WEBHOOK_SECRET=        signing secret of the webhook endpoint below (whsec_...)
BILLING_ALERT_EMAIL=          where failed webhook events and disputes are reported

Webhook endpoint (Dashboard > Developers > Webhooks):

  URL      https://<host that answers without a redirect>/api/billing/webhook
  Version  the API version of the installed stripe package
  Events:
${WEBHOOK_EVENTS.map((e) => `    ${e}`).join("\n")}

Also in the dashboard:

  - Billing > Subscriptions and emails: after all retries fail, cancel the
    subscription. Switch Stripe's own failed-payment mails off; Platzeo sends
    them (day 0, 3, 7, 12).
  - Customer portal: if you did not pass --portal, limit the default
    configuration to payment method, invoices, billing data and cancelling
    at period end. No plan switching in the portal.
`);
