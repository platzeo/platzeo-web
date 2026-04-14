import { requireRestaurantAuth } from "@/lib/api-auth";
import { WEBHOOK_EVENTS, WEBHOOK_EVENT_LABELS } from "@/lib/webhooks";

export async function GET() {
  const [, , errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  return Response.json(
    WEBHOOK_EVENTS.map((key) => ({
      key,
      label: WEBHOOK_EVENT_LABELS[key],
    })),
  );
}
