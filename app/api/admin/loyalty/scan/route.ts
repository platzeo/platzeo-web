import { authorize, notFound } from "@/lib/permissions/authorize";
import { unreadableBodyResponse } from "@/lib/loyalty/messages";
import { findCardByCode, staffCardView } from "@/lib/loyalty/staff-view";
import { z } from "zod";

const schema = z
  .object({
    /** What the staff app sends: the content of the QR code. */
    qrToken: z.string().trim().min(1).max(128).optional(),
    /** What a person types or pastes: the QR content or the printed card number. */
    code: z.string().trim().min(1).max(128).optional(),
  })
  .refine((v) => v.qrToken || v.code);

/**
 * POST /api/admin/loyalty/scan
 *
 * Looks a card of the caller's restaurant up by the content of its QR code
 * or by the card number printed under it. It only reads: crediting and
 * redeeming are the adjust and redeem routes.
 *
 * The answer is the card with its programme, its holder and what it can
 * redeem right now. A blocked or expired card is answered like any other,
 * with its `effectiveStatus`; the caller shows that. The guest's contact data
 * is only sent to roles with `loyalty.export`, the rule of the card list.
 */
export async function POST(req: Request) {
  const ctx = await authorize("loyalty.scan");
  if (ctx instanceof Response) return ctx;

  const body: unknown = await req.json().catch(() => undefined);
  if (body === undefined) return unreadableBodyResponse();
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Bitte eine Kartennummer oder den Inhalt des QR-Codes angeben.", code: "VALIDATION_FAILED" },
      { status: 400 },
    );
  }

  const code = parsed.data.code ?? parsed.data.qrToken ?? "";
  const row = await findCardByCode(ctx.restaurantId, code);
  if (!row) return notFound("Karte nicht gefunden");

  return Response.json(await staffCardView(row, { canExport: ctx.can("loyalty.export") }));
}
