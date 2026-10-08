import { authorize } from "@/lib/permissions/authorize";
import { recordStripeReplay } from "@/lib/events/billing";
import { replayStripeEvent } from "@/lib/billing/webhook";

/**
 * POST /api/platform/billing/replay   { eventId }
 * Process a failed Stripe event again from its stored payload. For events
 * that could not be matched to an organisation (the usual reason they failed);
 * events of a known organisation go through
 * /api/platform/organisations/[id]/billing/replay.
 */
export async function POST(request: Request) {
  const ctx = await authorize("platform.billing.manage");
  if (ctx instanceof Response) return ctx;

  const body = (await request.json().catch(() => null)) as { eventId?: unknown } | null;
  const eventId = typeof body?.eventId === "string" ? body.eventId.trim() : "";
  if (!/^evt_[A-Za-z0-9_]{1,96}$/.test(eventId)) {
    return Response.json({ error: "eventId fehlt oder ist ungültig", code: "MISSING_PARAMETER" }, { status: 400 });
  }

  const result = await replayStripeEvent(eventId);
  // 404 and 409: nothing was processed.
  if (result.status !== 404 && result.status !== 409) {
    await recordStripeReplay(ctx, {
      eventId,
      organisationId: null,
      failedAgain: result.status !== 200 || result.body.failed === true,
    });
  }
  // The replay answers like the webhook does, in English; say it in German.
  if (result.status === 404) {
    return Response.json({ error: "Dieses Stripe-Ereignis gibt es nicht.", code: "NOT_FOUND" }, { status: 404 });
  }
  if (result.status === 409) {
    return Response.json(
      { error: "Nur fehlgeschlagene Ereignisse lassen sich erneut verarbeiten.", code: "EVENT_NOT_FAILED" },
      { status: 409 },
    );
  }
  return Response.json(result.body, { status: result.status });
}
