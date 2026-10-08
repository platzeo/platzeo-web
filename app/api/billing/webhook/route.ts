import { handleStripeWebhook } from "@/lib/billing/webhook";

/**
 * POST /api/billing/webhook
 *
 * Stripe's webhook endpoint. The signature is verified against the raw body,
 * so the body is read as text and never parsed here. Everything else lives in
 * lib/billing/webhook.ts.
 */
export async function POST(request: Request) {
  const rawBody = await request.text();
  const result = await handleStripeWebhook({
    rawBody,
    signature: request.headers.get("stripe-signature"),
  });
  return Response.json(result.body, { status: result.status });
}
