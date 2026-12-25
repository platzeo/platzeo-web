import { handleConnectWebhook } from "@/lib/payments/webhook";

/**
 * POST /api/payments/webhook
 *
 * Stripe's endpoint for events of the restaurants' accounts. The signature is
 * checked against the raw body with STRIPE_CONNECT_WEBHOOK_SECRET. Everything
 * else: lib/payments/webhook.ts.
 */
export async function POST(request: Request) {
  const result = await handleConnectWebhook({
    rawBody: await request.text(),
    signature: request.headers.get("stripe-signature"),
  });
  return Response.json(result.body, { status: result.status });
}
