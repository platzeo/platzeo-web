import { authorize, notFound } from "@/lib/permissions/authorize";
import { sendCardMail } from "@/lib/loyalty/card-mail";
import { isUuid } from "@/lib/loyalty/card-state";
import { CARD_NOT_FOUND } from "@/lib/loyalty/messages";
import { findCardById } from "@/lib/loyalty/staff-view";

/** Sends the guest the mail with their card again (lib/loyalty/card-mail.ts). */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("loyalty.cards.update");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;

  const row = isUuid(id) ? await findCardById(ctx.restaurantId, id) : null;
  if (!row) return notFound(CARD_NOT_FOUND);

  const result = await sendCardMail(row.card.id);
  if (result.reason === "no_email") {
    return Response.json(
      { error: "Für diesen Gast ist keine E-Mail-Adresse gespeichert.", code: "GUEST_HAS_NO_EMAIL" },
      { status: 400 },
    );
  }
  if (!result.sent) {
    return Response.json(
      {
        ok: false,
        emailSent: false,
        error: "Die E-Mail konnte nicht gesendet werden. Bitte versuchen Sie es später erneut.",
        code: "MAIL_FAILED",
      },
      { status: 502 },
    );
  }
  return Response.json({ ok: true, emailSent: true });
}
