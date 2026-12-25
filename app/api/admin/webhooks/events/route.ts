import { paymentsConfigured } from "@/lib/payments/config";
import { authorize } from "@/lib/permissions/authorize";
import { WEBHOOK_EVENTS, WEBHOOK_EVENT_LABELS } from "@/lib/webhooks";

export async function GET() {
  const ctx = await authorize("webhooks.read");
  if (ctx instanceof Response) return ctx;

  return Response.json(
    WEBHOOK_EVENTS.filter((key) => paymentsConfigured() || !key.startsWith("payment.")).map((key) => ({
      key,
      label: WEBHOOK_EVENT_LABELS[key],
    })),
  );
}
