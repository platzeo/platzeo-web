import { apiError } from "@/lib/api-errors";
import { attachmentOf } from "@/lib/support/tickets";
import { supportCaller, ticketId, unavailable } from "../../../../../_lib/person";

type Params = { params: Promise<{ id: string; articleId: string; attachmentId: string }> };

const INLINE = /^image\/(png|jpeg|gif|webp)$|^application\/pdf$/;

/**
 * GET /api/admin/support/tickets/[id]/attachments/[articleId]/[attachmentId]
 * A file of a message the person may see, passed through from the helpdesk.
 * Pictures and PDFs open in the browser, anything else is a download; the
 * file never runs as a page of this site (sandbox, nosniff).
 */
export async function GET(_request: Request, { params }: Params) {
  const caller = await supportCaller();
  if (caller instanceof Response) return caller;
  const p = await params;
  const ids = [ticketId(p.id), ticketId(p.articleId), ticketId(p.attachmentId)];
  if (ids.some((x) => x === null)) return apiError("NOT_FOUND");
  try {
    const file = await attachmentOf(caller.person, ids[0]!, ids[1]!, ids[2]!);
    if (!file || !file.body) return apiError("NOT_FOUND");
    const type = (file.headers.get("content-type") ?? "application/octet-stream").split(";")[0].trim().toLowerCase();
    const name = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(file.headers.get("content-disposition") ?? "")?.[1] ?? "anhang";
    const safeName = decodeURIComponentSafe(name).replace(/["\\\r\n]/g, "_");
    return new Response(file.body, {
      headers: {
        "Content-Type": INLINE.test(type) ? type : "application/octet-stream",
        "Content-Disposition": `${INLINE.test(type) ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(safeName)}`,
        "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    return unavailable(err);
  }
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
