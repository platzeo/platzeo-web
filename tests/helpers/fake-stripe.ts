/**
 * A stand-in for the Stripe client, for the billing operations. It records
 * every call and keeps one subscription per id in memory, so a test can check
 * exactly what the app would have asked Stripe to do. No network.
 */
import type Stripe from "stripe";
import { subscription as subscriptionFixture, type SubscriptionOptions } from "../fixtures/stripe/events";

export interface FakeCall {
  /** e.g. "checkout.sessions.create" */
  method: string;
  args: unknown[];
}

const PRICE_IDS: Record<string, string> = {
  plan_starter_monthly: "price_test_starter",
  plan_pro_monthly: "price_test_pro",
  plan_kette_monthly: "price_test_kette",
  addon_loyalty_monthly: "price_test_loyalty",
  pack_reservations_50: "price_test_pack",
};
const PLAN_OF_PRICE: Record<string, "starter" | "pro" | "kette"> = {
  price_test_starter: "starter",
  price_test_pro: "pro",
  price_test_kette: "kette",
};

export class StripeCardError extends Error {
  type = "StripeCardError";
  code = "card_declined";
  statusCode = 402;
}

export interface FakeStripe {
  client: Stripe;
  calls: FakeCall[];
  /** Calls of one method, e.g. `callsTo("subscriptions.update")`. */
  callsTo(method: string): FakeCall[];
  /** Put a subscription into the fake, as if it existed at Stripe. */
  addSubscription(opts: SubscriptionOptions & { id: string }): void;
  subscriptionState(id: string): SubscriptionOptions | undefined;
  /** Make the next call of `method` throw. */
  failNext(method: string, error: Error): void;
  /** Sessions `checkout.sessions.list` reports as open. */
  openSessions: { id: string; mode: string }[];
  /** Amount `invoices.createPreview` reports as due now. */
  previewAmountDue: number;
  /** What `invoices.list` reports for any customer, newest first. */
  invoices: Partial<Stripe.Invoice>[];
  /** Whether `invoices.list` says there are more. */
  invoicesHaveMore: boolean;
}

export function createFakeStripe(): FakeStripe {
  const calls: FakeCall[] = [];
  const subs = new Map<string, SubscriptionOptions & { id: string }>();
  const failures = new Map<string, Error>();
  let counter = 0;
  const id = (prefix: string) => `${prefix}_fake_${Date.now().toString(36)}_${++counter}`;

  const record = (method: string, args: unknown[]) => {
    calls.push({ method, args });
    const failure = failures.get(method);
    if (failure) {
      failures.delete(method);
      throw failure;
    }
  };
  // What a Stripe response carries besides the object.
  const response = <T extends object>(object: T): T =>
    Object.assign(object, {
      lastResponse: { headers: { date: new Date().toUTCString() }, requestId: id("req"), statusCode: 200 },
    });
  const build = (subId: string) => {
    const state = subs.get(subId);
    if (!state) {
      const err = new Error(`No such subscription: ${subId}`) as Error & { type: string };
      err.type = "StripeInvalidRequestError";
      throw err;
    }
    return response(subscriptionFixture(state));
  };

  const fake: FakeStripe = {
    calls,
    callsTo: (method) => calls.filter((c) => c.method === method),
    addSubscription: (opts) => void subs.set(opts.id, { ...opts }),
    subscriptionState: (subId) => subs.get(subId),
    failNext: (method, error) => void failures.set(method, error),
    openSessions: [],
    previewAmountDue: 1290,
    invoices: [],
    invoicesHaveMore: false,
    client: {
      customers: {
        create: async (...args: unknown[]) => {
          record("customers.create", args);
          return response({ id: id("cus"), object: "customer" });
        },
      },
      prices: {
        list: async (...args: unknown[]) => {
          record("prices.list", args);
          return response({
            object: "list",
            data: Object.entries(PRICE_IDS).map(([lookup_key, priceId]) => ({ id: priceId, lookup_key, active: true })),
          });
        },
      },
      checkout: {
        sessions: {
          create: async (...args: unknown[]) => {
            record("checkout.sessions.create", args);
            const sessionId = id("cs");
            return response({ id: sessionId, object: "checkout.session", url: `https://checkout.stripe.test/${sessionId}` });
          },
          list: async (...args: unknown[]) => {
            record("checkout.sessions.list", args);
            return response({ object: "list", data: fake.openSessions });
          },
          expire: async (...args: unknown[]) => {
            record("checkout.sessions.expire", args);
            return response({ id: args[0] as string, status: "expired" });
          },
        },
      },
      subscriptions: {
        list: async (...args: unknown[]) => {
          record("subscriptions.list", args);
          const customer = (args[0] as { customer?: string }).customer;
          return response({
            object: "list",
            data: [...subs.values()].filter((s) => s.customer === customer).map((s) => subscriptionFixture(s)),
          });
        },
        retrieve: async (...args: unknown[]) => {
          record("subscriptions.retrieve", args);
          return build(args[0] as string);
        },
        update: async (...args: unknown[]) => {
          record("subscriptions.update", args);
          const subId = args[0] as string;
          const params = args[1] as {
            items?: { id: string; price: string }[];
            cancel_at_period_end?: boolean;
          };
          const state = subs.get(subId);
          if (state) {
            for (const item of params.items ?? []) {
              const plan = PLAN_OF_PRICE[item.price];
              if (plan) state.plan = plan;
            }
            if (params.cancel_at_period_end !== undefined) state.cancelAtPeriodEnd = params.cancel_at_period_end;
          }
          return build(subId);
        },
      },
      subscriptionItems: {
        create: async (...args: unknown[]) => {
          record("subscriptionItems.create", args);
          const params = args[0] as { subscription: string; price: string };
          const state = subs.get(params.subscription);
          if (state && params.price === PRICE_IDS.addon_loyalty_monthly) state.loyalty = true;
          return response({ id: id("si"), object: "subscription_item" });
        },
        del: async (...args: unknown[]) => {
          record("subscriptionItems.del", args);
          const itemId = args[0] as string;
          for (const state of subs.values()) {
            if (itemId === `si_loyalty_${state.id}`) state.loyalty = false;
          }
          return response({ id: itemId, object: "subscription_item", deleted: true });
        },
      },
      invoices: {
        createPreview: async (...args: unknown[]) => {
          record("invoices.createPreview", args);
          return response({ object: "invoice", amount_due: fake.previewAmountDue, currency: "eur" });
        },
        list: async (...args: unknown[]) => {
          record("invoices.list", args);
          return response({ object: "list", data: fake.invoices, has_more: fake.invoicesHaveMore });
        },
      },
      billingPortal: {
        sessions: {
          create: async (...args: unknown[]) => {
            record("billingPortal.sessions.create", args);
            return response({ id: id("bps"), url: "https://billing.stripe.test/session" });
          },
        },
      },
    } as unknown as Stripe,
  };
  return fake;
}

export const FAKE_PRICE_IDS = PRICE_IDS;
