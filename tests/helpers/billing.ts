/**
 * Helpers for the billing tests.
 *
 * Part of billing can only be tested by calling the app's own code in the
 * test process: the webhook needs a signing secret (the test server runs
 * with an empty one, on purpose), the cron needs a clock that tests can move,
 * and the Stripe operations need a fake client. This file points that code
 * at the test database and at Mailpit *before* it is loaded, then exposes it
 * as `billing`. Everything else in the billing tests goes through HTTP like
 * any other API test.
 *
 * No test here talks to Stripe: there is no key in the environment and the
 * Stripe client is always a fake.
 */
import { and, eq } from "drizzle-orm";
import { afterAll } from "vitest";
import { MAILPIT_SMTP_HOST, MAILPIT_SMTP_PORT } from "../../scripts/test-env.mjs";
import { TEST_WEBHOOK_SECRET, signedRequest } from "../fixtures/stripe/events";
import { db, schema, sql } from "./db";
import { TEST_DATABASE_URL, TEST_DB_NAME, TEST_MAIL_DOMAIN, TEST_ORIGIN, uniqueEmail } from "./env";
import { createBookableRestaurant, createUser, type BookableRestaurant, type TestUser } from "./fixtures";
import type Stripe from "stripe";

if (new URL(TEST_DATABASE_URL).pathname !== `/${TEST_DB_NAME}`) {
  throw new Error("Billing tests may only run against the platzeo_test database.");
}

/** Where platform alerts go in tests. */
export const ALERT_EMAIL = `billing-alerts@${TEST_MAIL_DOMAIN}`;

// Environment of the app code that runs inside the test process. Set before
// the first import of anything under @/lib that reads it.
Object.assign(process.env, {
  DATABASE_URL: TEST_DATABASE_URL,
  AUTH_URL: TEST_ORIGIN,
  NEXT_PUBLIC_APP_URL: TEST_ORIGIN,
  SMTP_HOST: MAILPIT_SMTP_HOST,
  SMTP_PORT: String(MAILPIT_SMTP_PORT),
  SMTP_SECURE: "false",
  SMTP_USER: "test",
  SMTP_PASS: "test",
  SMTP_FROM: `noreply@${TEST_MAIL_DOMAIN}`,
  BILLING_ALERT_EMAIL: ALERT_EMAIL,
  STRIPE_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
  // No key: nothing in the test process can reach Stripe.
  STRIPE_SECRET_KEY: "",
});

const appDb = await import("@/lib/db");

/** The app's billing code, loaded against the test database. */
export const billing = {
  webhookRoute: await import("@/app/api/billing/webhook/route"),
  webhook: await import("@/lib/billing/webhook"),
  cron: await import("@/lib/billing/cron"),
  quota: await import("@/lib/billing/quota"),
  gate: await import("@/lib/billing/gate"),
  state: await import("@/lib/billing/state"),
  checkout: await import("@/lib/billing/checkout"),
  errors: await import("@/lib/billing/errors"),
  credits: await import("@/lib/billing/credits"),
  organisation: await import("@/lib/billing/organisation"),
  prices: await import("@/lib/billing/stripe-prices"),
  time: await import("@/lib/billing/time"),
  /** The app's own database handle (for functions that want a transaction). */
  db: appDb.db,
};

afterAll(async () => {
  // The app keeps its connection pool on globalThis outside production, and
  // every test file of a run shares one process. Close the pool so the
  // worker can exit, and forget it so the next file opens a fresh one.
  const pool = (appDb.db as unknown as { $client: { end(o?: { timeout: number }): Promise<void> } }).$client;
  delete (globalThis as { dbClient?: unknown }).dbClient;
  await pool.end({ timeout: 5 }).catch(() => undefined);
});

export type Organisation = typeof schema.organisations.$inferSelect;

/**
 * An organisation in a given billing state. Default: active on Starter with
 * a live subscription, like a paying customer.
 */
export async function createOrg(
  overrides: Partial<typeof schema.organisations.$inferInsert> = {},
): Promise<Organisation> {
  const subscribed = overrides.billingStatus === undefined || overrides.billingStatus === "active" || overrides.billingStatus === "past_due";
  const id = Math.random().toString(36).slice(2, 10);
  const [org] = await db
    .insert(schema.organisations)
    .values({
      name: `Testbetrieb ${id}`,
      billingEmail: uniqueEmail("billing"),
      plan: "starter",
      billingStatus: "active",
      trialEndsAt: null,
      ...(subscribed
        ? {
            stripeCustomerId: `cus_fixture_${id}`,
            stripeSubscriptionId: `sub_fixture_${id}`,
            stripeSubscriptionStatus: overrides.billingStatus === "past_due" ? "past_due" : "active",
          }
        : {}),
      ...overrides,
    })
    .returning();
  return org;
}

/** A trialing organisation without a subscription, trial ending at `trialEndsAt`. */
export function createTrialOrg(
  trialEndsAt: Date,
  overrides: Partial<typeof schema.organisations.$inferInsert> = {},
): Promise<Organisation> {
  return createOrg({ billingStatus: "trialing", trialEndsAt, ...overrides });
}

/** A restaurant guests can book, owned by `orgId`. */
export function createOrgRestaurant(
  orgId: string,
  overrides: Partial<typeof schema.restaurants.$inferInsert> = {},
): Promise<BookableRestaurant> {
  return createBookableRestaurant({ orgId, phone: "+49 30 1234567", ...overrides });
}

/** An owner (or another role) of a restaurant, able to log in. */
export function createMember(
  restaurantId: string,
  role: "restaurant_owner" | "manager" | "host" = "restaurant_owner",
): Promise<TestUser> {
  return createUser({ role, restaurantId });
}

export async function orgRow(orgId: string): Promise<Organisation> {
  const [org] = await db.select().from(schema.organisations).where(eq(schema.organisations.id, orgId));
  if (!org) throw new Error(`organisation ${orgId} not found`);
  return org;
}

/** Set the usage counter of the current month (or `period`). */
export async function setUsage(
  orgId: string,
  values: { used?: number; packUsed?: number; overage?: number; quota?: number },
  period: string = billing.time.billingPeriodFor(),
): Promise<void> {
  await db
    .insert(schema.billingPeriods)
    .values({ orgId, period, ...values })
    .onConflictDoUpdate({
      target: [schema.billingPeriods.orgId, schema.billingPeriods.period],
      set: values,
    });
}

/** The months right before this one were above the limit, so many in a row. */
export async function setMonthsOver(orgId: string, months: number, quota = 50): Promise<void> {
  let period = billing.time.billingPeriodFor();
  for (let i = 0; i < months; i++) {
    period = billing.time.previousBillingPeriod(period);
    await setUsage(orgId, { used: quota, overage: 1, quota }, period);
  }
}

export async function usageRow(orgId: string, period: string = billing.time.billingPeriodFor()) {
  const [row] = await db
    .select()
    .from(schema.billingPeriods)
    .where(and(eq(schema.billingPeriods.orgId, orgId), eq(schema.billingPeriods.period, period)));
  return row ?? null;
}

/** Give an organisation pack credits the way a purchase does: balance plus ledger row. */
export async function grantCredits(orgId: string, credits: number, paymentIntent?: string): Promise<void> {
  await billing.db.transaction((tx) =>
    billing.credits.changeCredits(tx, {
      orgId,
      delta: credits,
      reason: "purchase",
      stripeRef: `cs_fixture_${Math.random().toString(36).slice(2, 10)}`,
      stripePaymentIntent: paymentIntent ?? null,
    }),
  );
}

export async function ledgerOf(orgId: string) {
  return db
    .select()
    .from(schema.creditLedger)
    .where(eq(schema.creditLedger.orgId, orgId))
    .orderBy(schema.creditLedger.seq);
}

export async function eventRow(eventId: string) {
  const [row] = await db.select().from(schema.stripeEvents).where(eq(schema.stripeEvents.id, eventId));
  return row ?? null;
}

export async function notificationsOf(orgId: string) {
  return db
    .select()
    .from(schema.billingNotifications)
    .where(eq(schema.billingNotifications.orgId, orgId));
}

/** Connections of the test database that wait for a lock right now. */
export async function lockWaiters(): Promise<number> {
  const [row] = await sql<{ n: number }[]>`
    select count(*)::int as n from pg_stat_activity
    where datname = current_database() and wait_event_type = 'Lock'`;
  return row.n;
}

export interface Delivery {
  status: number;
  body: Record<string, unknown>;
}

/**
 * Deliver an event to the webhook the way Stripe does: the payload signed
 * with the webhook secret, posted to the route handler.
 */
export async function deliver(evt: Stripe.Event, secret: string = TEST_WEBHOOK_SECRET): Promise<Delivery> {
  const { rawBody, signature } = signedRequest(evt, secret);
  return post(rawBody, { "stripe-signature": signature });
}

/** Post a raw body with the given headers to the webhook route handler. */
export async function post(rawBody: string, headers: Record<string, string> = {}): Promise<Delivery> {
  const res = await billing.webhookRoute.POST(
    new Request(`${TEST_ORIGIN}/api/billing/webhook`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: rawBody,
    }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

/** A date in the future as YYYY-MM-DD, for bookings. */
export function dateIn(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * The text of a mail as a reader sees it: the HTML body without tags, with
 * entities decoded and whitespace collapsed. (The app sends HTML only, so
 * Mailpit's plain-text part is empty.)
 */
export function mailText(mail: { html: string }): string {
  return mail.html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&ndash;/g, "–")
    .replace(/&middot;/g, "·")
    .replace(/&auml;/g, "ä")
    .replace(/&ouml;/g, "ö")
    .replace(/&uuml;/g, "ü")
    .replace(/&Auml;/g, "Ä")
    .replace(/&Ouml;/g, "Ö")
    .replace(/&Uuml;/g, "Ü")
    .replace(/&szlig;/g, "ß")
    .replace(/\s+/g, " ")
    .trim();
}
