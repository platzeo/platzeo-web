import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { isUuid, readJson, validationError } from "@/lib/api-errors";
import { billingErrorResponse } from "@/lib/billing/errors";
import { db } from "@/lib/db";
import { vouchers } from "@/lib/db/schema";
import { recordEvent } from "@/lib/events";
import { queueVoucherMail } from "@/lib/events/mail/guest-queue";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { showCode } from "@/lib/vouchers/code";
import { ownVoucher } from "@/lib/vouchers/find";
import { entityOf } from "@/lib/vouchers/ledger";
import { replaceCode } from "@/lib/vouchers/sell";
import { refuseVisitors } from "@/lib/vouchers/visitors";

const schema = z.object({
  /** Where it goes; the buyer's address from then on. Empty: only a new code, nothing is sent. */
  email: z.string().trim().toLowerCase().max(254).email("Diese E-Mail-Adresse ist ungültig").or(z.literal("")),
  /** It was lost: a new code, and the old one ends. */
  newCode: z.boolean().default(false),
});

/** POST /api/admin/vouchers/[id]/send { email, newCode? } → { code } */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("vouchers.sell");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const found = isUuid(id) ? await ownVoucher(ctx, id) : null;
  if (!found) return notFound("Gutschein nicht gefunden");
  try {
    refuseVisitors(ctx);
  } catch (err) {
    return billingErrorResponse(err);
  }
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = schema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const { email, newCode } = parsed.data;
  if (!email && !newCode) return validationError({ email: "Bitte geben Sie eine E-Mail-Adresse ein" });
  const code = await db.transaction(async (tx) => {
    let [voucher] = await tx.select().from(vouchers).where(eq(vouchers.id, id)).for("update");
    if (newCode) voucher = await replaceCode(tx, voucher, ctx);
    if (email) {
      if (email !== voucher.buyerEmail) await tx.update(vouchers).set({ buyerEmail: email, updatedAt: new Date() }).where(eq(vouchers.id, id));
      await queueVoucherMail(tx, "voucher.bought", voucher, { moment: randomUUID() });
      await recordEvent(ctx, { action: "voucher.sent", entity: entityOf(voucher) }, tx);
    }
    return voucher.code;
  });
  return Response.json({ code: showCode(code) });
}
