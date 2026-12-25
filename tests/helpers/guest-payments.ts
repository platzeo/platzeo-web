/**
 * What the tests of guest payments share: the app's payment code in the test
 * process, pointed at the test database and at the stand-in for Stripe, and
 * a restaurant whose guests pay.
 */
import { eq } from "drizzle-orm";
import {
  FAKE_STRIPE_PORT,
  MAILPIT_SMTP_HOST,
  MAILPIT_SMTP_PORT,
  TEST_CONNECT_WEBHOOK_SECRET,
} from "../../scripts/test-env.mjs";
import { addDaysStr, todayStr } from "@/lib/dates";
import { login } from "./auth";
import { db, schema } from "./db";
import { TEST_MAIL_DOMAIN, TEST_ORIGIN, uniqueEmail } from "./env";
import type { FakeConnect } from "./fake-stripe-connect";
import { createBookableRestaurant, createUser, type Restaurant } from "./fixtures";
import { request, type CookieJar } from "./http";

Object.assign(process.env, {
  AUTH_URL: TEST_ORIGIN,
  AUTH_SECRET: "test-only-auth-secret-0123456789abcdef0123456789abcdef",
  NEXT_PUBLIC_APP_URL: TEST_ORIGIN,
  SMTP_HOST: MAILPIT_SMTP_HOST,
  SMTP_PORT: String(MAILPIT_SMTP_PORT),
  SMTP_SECURE: "false",
  SMTP_USER: "test",
  SMTP_PASS: "test",
  SMTP_FROM: `noreply@${TEST_MAIL_DOMAIN}`,
  STRIPE_CONNECT_SECRET_KEY: "sk_test_fake",
  STRIPE_CONNECT_PUBLISHABLE_KEY: "pk_test_fake",
  STRIPE_CONNECT_WEBHOOK_SECRET: TEST_CONNECT_WEBHOOK_SECRET,
  STRIPE_CONNECT_API_URL: `http://127.0.0.1:${FAKE_STRIPE_PORT}`,
});

export const payments = {
  work: await import("@/lib/payments/work"),
  webhook: await import("@/lib/payments/webhook"),
  staff: await import("@/lib/payments/staff"),
  account: await import("@/lib/payments/account"),
  compare: await import("@/lib/payments/compare"),
  change: await import("@/lib/reservation-change"),
};

export type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export type PayingRestaurant = { restaurant: Restaurant; orgId: string; accountId: string; stripeAccount: string; owner: CookieJar };

/** Far enough ahead that a day's deadline lies in the future. */
export const VISIT_DATE = addDaysStr(todayStr(), 5);

/** Open every day, an organisation owner, a Stripe account that works. Asks from two guests on, 20 € each. */
export async function payingRestaurant(
  stripe: FakeConnect,
  mode: "card" | "deposit",
  overrides: Partial<typeof schema.restaurants.$inferInsert> = {},
): Promise<PayingRestaurant> {
  const [org] = await db
    .insert(schema.organisations)
    .values({ name: "Zahlbetrieb", billingEmail: uniqueEmail("zahlen"), billingStatus: "active", billingExempt: true, trialEndsAt: null })
    .returning();
  const { restaurant } = await createBookableRestaurant({
    orgId: org.id,
    guaranteeMode: mode,
    guaranteeFromPartySize: 2,
    ...overrides,
  });
  const user = await createUser({ role: "org_owner", orgId: org.id });
  const owner = await login(user.email, user.password);
  await request(`/api/platform/impersonate`, { method: "POST", jar: owner, json: { restaurantId: restaurant.id } });
  await payments.account.onboardingLink({ by: { system: "system" }, orgId: org.id, ownerEmail: user.email });
  const [row] = await db.select().from(schema.paymentAccounts).where(eq(schema.paymentAccounts.orgId, org.id));
  stripe.completeAccount(row.stripeAccountId!);
  await payments.account.refreshAccount(row);
  return { restaurant, orgId: org.id, accountId: row.id, stripeAccount: row.stripeAccountId!, owner };
}

export type Booking = { id: string; paymentId: string; token: string; intent: string; email: string; request: Json };

/** Books a table online, up to the point where the guest has to pay. */
export async function book(home: PayingRestaurant, values: Json = {}): Promise<Booking> {
  const { slug } = home.restaurant;
  const wish = { date: VISIT_DATE, time: "19:00", partySize: 2, ...values };
  const { guarantee } = (
    await request(`/api/booking/${slug}/guarantee?date=${wish.date}&time=${wish.time}&partySize=${wish.partySize}`)
  ).json<Json>();
  const email = values.email ?? uniqueEmail("gast");
  const json = { ...wish, firstName: "Greta", lastName: "Zahlt", email, guarantee: guarantee?.id, browserKey: crypto.randomUUID() };
  const res = await request(`/api/booking/${slug}/reserve`, { method: "POST", json });
  if (res.status !== 201) throw new Error(`booking answered ${res.status}: ${res.body}`);
  const { id, payment } = res.json<Json>();
  const paymentId = payment.token.split(".")[0];
  const [attempt] = await attempts(paymentId);
  return { id, paymentId, token: payment.token, intent: attempt.stripeIntentId!, email, request: json };
}

export const attempts = (paymentId: string) =>
  db.select().from(schema.paymentAttempts).where(eq(schema.paymentAttempts.paymentId, paymentId)).orderBy(schema.paymentAttempts.createdAt);
export const refunds = (paymentId: string) =>
  db.select().from(schema.paymentRefunds).where(eq(schema.paymentRefunds.paymentId, paymentId));
export async function payment(id: string) {
  const [row] = await db.select().from(schema.guestPayments).where(eq(schema.guestPayments.id, id));
  return row;
}
export async function reservation(id: string) {
  const [row] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, id));
  return row;
}

/** Poll for the state a background step leads to. */
export async function until<T>(read: () => Promise<T>, good: (value: T) => boolean): Promise<T> {
  const end = Date.now() + 10_000;
  for (;;) {
    const value = await read();
    if (good(value)) return value;
    if (Date.now() > end) throw new Error(`never came to it: ${JSON.stringify(value)}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
