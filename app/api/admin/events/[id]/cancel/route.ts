import { type NextRequest } from "next/server";
import { apiError } from "@/lib/api-errors";
import { authorize } from "@/lib/permissions/authorize";
import { BillingError, billingErrorResponse } from "@/lib/billing/errors";
import { callOffEvent, refundsOf } from "@/lib/tickets/call-off";
import { eventNotFound, loadEvent } from "../../_lib/shared";

type Context = { params: Promise<{ id: string }> };
const NO_STORE = { headers: { "Cache-Control": "no-store" } };

/** How far the refunds of an event are that was called off: `{ total, done, failed }`. */
export async function GET(_request: NextRequest, { params }: Context) {
  const ctx = await authorize("events.signups.read");
  if (ctx instanceof Response) return ctx;
  const event = await loadEvent((await params).id, ctx.restaurantId);
  if (!event) return eventNotFound();
  return Response.json(await refundsOf(event.id), NO_STORE);
}

/**
 * Calls the event off: every sign-up is cancelled and told, everybody who
 * paid gets the money back. The event stays in the list with what became of
 * the refunds. There is no way back. 403 NOT_FOR_PLATFORM: money would go
 * back, and somebody of the platform is only visiting.
 */
export async function POST(_request: NextRequest, { params }: Context) {
  const ctx = await authorize("events.manage");
  if (ctx instanceof Response) return ctx;
  const event = await loadEvent((await params).id, ctx.restaurantId);
  if (!event) return eventNotFound();
  let done;
  try {
    done = await callOffEvent(ctx.restaurantId, event, ctx);
  } catch (err) {
    if (err instanceof BillingError) return billingErrorResponse(err);
    throw err;
  }
  if (!done) return apiError("EVENT_OVER");
  const { signups, persons, guestsNotified } = done;
  return Response.json({ event: done.event, signups, persons, guestsNotified, refunds: await refundsOf(event.id) }, NO_STORE);
}
