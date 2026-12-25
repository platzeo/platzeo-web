/**
 * Whether guests can pay at all, and the Stripe client for it.
 *
 * Three variables switch guest payments on: STRIPE_CONNECT_SECRET_KEY,
 * STRIPE_CONNECT_PUBLISHABLE_KEY and STRIPE_CONNECT_WEBHOOK_SECRET. They are
 * apart from the keys our own subscriptions use, so either can run without
 * the other. If one is missing, or the two keys are not of the same mode,
 * nothing of guest payments is visible and every route says that it is not
 * set up.
 */
import Stripe from "stripe";

export type PaymentsConfig = {
  secretKey: string;
  publishableKey: string;
  webhookSecret: string;
  livemode: boolean;
};

const value = (name: string) => (process.env[name] ?? "").trim();

export function paymentsConfig(): PaymentsConfig | null {
  const secret = /^(?:sk|rk)_(live|test)_\w+$/.exec(value("STRIPE_CONNECT_SECRET_KEY"));
  const publishable = /^pk_(live|test)_\w+$/.exec(value("STRIPE_CONNECT_PUBLISHABLE_KEY"));
  const webhookSecret = value("STRIPE_CONNECT_WEBHOOK_SECRET");
  if (!secret || !publishable || secret[1] !== publishable[1] || !/^whsec_\w{6,}$/.test(webhookSecret)) return null;
  return { secretKey: secret[0], publishableKey: publishable[0], webhookSecret, livemode: secret[1] === "live" };
}

export const paymentsConfigured = () => paymentsConfig() !== null;

/** The mode of the accounts and payments that count now. */
export const livemode = () => paymentsConfig()?.livemode ?? false;

/** The stand-in for Stripe in tests: this machine only, and never with a live key. */
function testServer(): ConstructorParameters<typeof Stripe>[1] {
  const address = value("STRIPE_CONNECT_API_URL");
  if (!address || livemode()) return {};
  const { protocol, hostname, port } = new URL(address);
  if (protocol !== "http:" || hostname !== "127.0.0.1") return {};
  return { protocol: "http", host: hostname, port };
}

let client: { key: string; stripe: Stripe } | null = null;

export function paymentsStripe(): Stripe {
  const config = paymentsConfig();
  if (!config) throw new Error("Guest payments are not configured");
  if (client?.key !== config.secretKey) {
    client = {
      key: config.secretKey,
      stripe: new Stripe(config.secretKey, {
        // The second try carries the same idempotency key.
        maxNetworkRetries: 1,
        timeout: 15_000,
        telemetry: false,
        ...testServer(),
      }),
    };
  }
  return client.stripe;
}

/** 503 for every route of guest payments while they are not set up. */
export function paymentsUnavailable(): Response | null {
  if (paymentsConfigured()) return null;
  return Response.json(
    { error: "Zahlungen durch Gäste sind nicht eingerichtet.", code: "PAYMENTS_NOT_CONFIGURED" },
    { status: 503, headers: { "Cache-Control": "no-store" } },
  );
}
