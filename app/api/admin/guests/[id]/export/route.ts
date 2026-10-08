import { type NextRequest } from "next/server";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { recordEvent, shortGuestName } from "@/lib/events";
import { todayStr } from "@/lib/dates";
import { loadGuestExport } from "../../_lib/export-data";
import { attachmentHeader, exportAsCsv, exportAsJson, type ExportFormat } from "../../_lib/export-format";

/**
 * Everything the restaurant stores about one guest, as a download: the
 * answer to a request for access under data protection law.
 *
 *   GET /api/admin/guests/[id]/export?format=json|csv   (default: json)
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("guests.export");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  const wanted = request.nextUrl.searchParams.get("format") ?? "json";
  if (wanted !== "json" && wanted !== "csv") {
    return Response.json(
      { error: "Dieses Format gibt es nicht. Möglich sind JSON und CSV.", code: "INVALID_FORMAT" },
      { status: 400 },
    );
  }
  const format: ExportFormat = wanted;

  const data = await loadGuestExport(ctx.restaurantId, id);
  if (!data) return notFound("Gast nicht gefunden");

  // Who took the data out, and in which form. Never the data itself.
  await recordEvent(ctx, {
    action: "guest.exported",
    entity: { type: "guest", id, label: shortGuestName(data.guest) },
    meta: { format },
  });

  const body = format === "csv" ? exportAsCsv(data) : exportAsJson(data);
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
      "Content-Disposition": attachmentHeader(data.guest, todayStr(), format),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
