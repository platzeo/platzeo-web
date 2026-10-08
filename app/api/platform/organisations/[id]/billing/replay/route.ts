import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { organisations } from "@/lib/db/schema";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { isUuid } from "@/lib/permissions/access";
import { recordStripeReplay } from "@/lib/events/billing";
import { replayStripeEvent } from "@/lib/billing/webhook";

/**
 * POST /api/platform/organisations/[id]/billing/replay   { eventId }
 * Process a Stripe event again that failed when it arrived, from its stored
 * payload, after the cause was fixed. Only events with status `failed` can be
 * replayed; the answer is what the webhook would have answered.
 *
 * The event log is not kept per organisation; the organisation in the path
 * says on whose page the admin is and must exist.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("platform.billing.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  const [org] = isUuid(id)
    ? await db.select({ id: organisations.id }).from(organisations).where(eq(organisations.id, id)).limit(1)
    : [];
  if (!org) return notFound("Organisation nicht gefunden");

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
      organisationId: id,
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
