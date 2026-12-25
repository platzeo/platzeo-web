import { type NextRequest } from "next/server";
import { apiError, readJson } from "@/lib/api-errors";
import { authorize } from "@/lib/permissions/authorize";
import { paymentBriefs } from "@/lib/payments/summary";
import { paymentWords } from "@/lib/payments/words";
import { setArrived } from "@/lib/tickets/arrival";
import { signupOfCode } from "@/lib/tickets/code";
import { arrivalFacts, arrivalRefused } from "../_lib/shared";

/**
 * POST /api/admin/events/check-in { code, undo? }
 *
 * Reads the code from a guest's mail at the door: `code` is what the camera
 * saw, the address in the square or the code alone. Marks the party as there
 * and answers who it is, how many and what was paid. `already`: the code was
 * used before, at that moment; nothing is changed then. `undo: true` takes
 * the mark back.
 *
 * 404 TICKET_UNKNOWN, 409 TICKET_CANCELLED, TICKET_UNPAID, TICKET_REFUNDED
 * (all of it went back), TICKET_OTHER_DAY: the 409s with `signup` and `event`, to say whose code it is.
 */
export async function POST(request: NextRequest) {
  const ctx = await authorize("events.signups.manage");
  if (ctx instanceof Response) return ctx;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const { code, undo } = body as { code?: unknown; undo?: unknown };
  const signupId = signupOfCode(code);
  if (!signupId) return apiError("TICKET_UNKNOWN");

  const arrival = await setArrived(ctx.restaurantId, signupId, undo !== true, ctx, { byCode: true });
  if (!arrival.ok) return arrivalRefused(arrival);
  const payment = (await paymentBriefs([signupId], "signup")).get(signupId);
  return Response.json(
    { ...arrivalFacts(arrival), already: undo === true ? null : arrival.already, payment: payment ? paymentWords(payment) : null },
    { headers: { "Cache-Control": "no-store" } },
  );
}
