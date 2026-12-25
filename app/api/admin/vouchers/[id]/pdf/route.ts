import { isUuid } from "@/lib/api-errors";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { ownVoucher } from "@/lib/vouchers/find";
import { renderSheet, sheetName } from "@/lib/vouchers/mail";

/** GET /api/admin/vouchers/[id]/pdf: the sheet to print. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("vouchers.read");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const voucher = isUuid(id) ? await ownVoucher(ctx, id) : null;
  if (!voucher) return notFound("Gutschein nicht gefunden");
  return new Response(new Uint8Array(await renderSheet(voucher)), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${sheetName(voucher)}"`, "Cache-Control": "no-store" },
  });
}
