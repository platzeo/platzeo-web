/**
 * Organisations in a given billing state for the browser tests of the
 * billing page. Rows are written directly; nothing here loads app code that
 * needs a server environment (tests/helpers/billing.ts does, and belongs to
 * the API tests).
 */
import { eq } from "drizzle-orm";
import { planOf } from "@/lib/billing/plans";
import { billingPeriodFor, previousBillingPeriod } from "@/lib/billing/time";
import { db, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import {
  createBookableRestaurant,
  createUser,
  type BookableRestaurant,
  type TestUser,
  type UserRole,
} from "../helpers/fixtures";

export const DAY_MS = 86_400_000;
export const inDays = (days: number) => new Date(Date.now() + days * DAY_MS);

export type Organisation = typeof schema.organisations.$inferSelect;
type OrganisationInsert = Partial<typeof schema.organisations.$inferInsert>;

export interface BillingWorld {
  org: Organisation;
  restaurants: BookableRestaurant[];
  owner: TestUser;
}

/**
 * An organisation with restaurants and an owner. Default: active on Starter
 * with a subscription that renews in 20 days, like a paying customer.
 */
export async function billingWorld(
  overrides: OrganisationInsert = {},
  options: {
    restaurants?: number;
    usage?: { used?: number; packUsed?: number; overage?: number };
    /** So many months right before this one were above the limit. */
    monthsOver?: number;
  } = {},
): Promise<BillingWorld> {
  const status = overrides.billingStatus ?? "active";
  const subscribed = status === "active" || status === "past_due";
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
            stripeSubscriptionStatus: status === "past_due" ? "past_due" : "active",
            currentPeriodEnd: inDays(20),
          }
        : {}),
      ...overrides,
    })
    .returning();

  const restaurants: BookableRestaurant[] = [];
  for (let i = 0; i < (options.restaurants ?? 1); i++) {
    restaurants.push(
      await createBookableRestaurant({
        orgId: org.id,
        name: i === 0 ? `Gasthaus ${id}` : `Zweites Haus ${id}`,
        phone: "+49 30 1234567",
        // Oldest first: the order the billing page lists them in.
        createdAt: new Date(Date.now() - (10 - i) * DAY_MS),
      }),
    );
  }
  const owner = await member(restaurants[0].restaurant.id, "restaurant_owner", org.id);

  if (options.usage) {
    await db.insert(schema.billingPeriods).values({ orgId: org.id, period: billingPeriodFor(), ...options.usage });
  }
  const quota = planOf(org.plan).reservationQuota ?? 0;
  for (let i = 0, period = billingPeriodFor(); i < (options.monthsOver ?? 0); i++) {
    period = previousBillingPeriod(period);
    await db.insert(schema.billingPeriods).values({ orgId: org.id, period, used: quota, overage: 10, quota });
  }
  return { org, restaurants, owner };
}

/** A member of a restaurant with the given role, able to log in. */
export function member(restaurantId: string, role: UserRole, orgId?: string): Promise<TestUser> {
  return createUser({ role, restaurantId, orgId });
}

/** Pack credits with their ledger rows, the way purchases and bookings leave them. */
export async function ledger(
  orgId: string,
  rows: Array<{ delta: number; reason: string; note?: string; daysAgo: number }>,
): Promise<number> {
  let balance = 0;
  for (const row of rows) {
    balance += row.delta;
    await db.insert(schema.creditLedger).values({
      orgId,
      delta: row.delta,
      reason: row.reason,
      balanceAfter: balance,
      note: row.note ?? null,
      createdAt: new Date(Date.now() - row.daysAgo * DAY_MS),
    });
  }
  await db.update(schema.organisations).set({ packCredits: balance }).where(eqOrg(orgId));
  return balance;
}

function eqOrg(orgId: string) {
  return eq(schema.organisations.id, orgId);
}

export async function orgRow(orgId: string): Promise<Organisation> {
  const [org] = await db.select().from(schema.organisations).where(eqOrg(orgId));
  return org;
}

/** "09.10.2026" in Berlin time, as the page writes dates. */
export function berlinDate(d: Date): string {
  return new Intl.DateTimeFormat("de-DE", {
    timeZone: "Europe/Berlin",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(d);
}
