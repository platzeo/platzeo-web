import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { webhooks, webhookDeliveries } from "@/lib/db/schema";
import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { apiError, isUuid } from "@/lib/api-errors";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

/**
 * The cursor names the last entry of a page: its time and its id. The time
 * is taken from Postgres as text with microseconds. A JavaScript date keeps
 * milliseconds only, so a cursor built from it would repeat or skip entries
 * written within the same millisecond, which retries and tests are.
 */
const CURSOR_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

function encodeCursor(at: string, id: string): string {
  return Buffer.from(`${at}|${id}`, "utf8").toString("base64url");
}

function decodeCursor(raw: string): { at: string; id: string } | null {
  if (raw.length > 200 || !/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  const [at, id, ...rest] = Buffer.from(raw, "base64url").toString("utf8").split("|");
  if (rest.length > 0 || !at || !id || !CURSOR_TIME.test(at) || !isUuid(id)) return null;
  return Number.isNaN(Date.parse(at)) ? null : { at, id };
}

/**
 * GET /api/admin/webhooks/[id]/deliveries - the delivery log, newest first.
 *
 *   limit    entries per page, 1 to 200 (default 50)
 *   cursor   `nextCursor` of the page before; left out: the newest entries
 *   status   `failed`: only attempts that did not succeed
 *
 * Answers `{ deliveries, total, nextCursor }`. `total` counts every entry
 * the filter matches, `nextCursor` is null on the last page.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("webhooks.read");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const webhookNotFound = () => apiError("NOT_FOUND", { error: "Diesen Webhook gibt es nicht (mehr)." });
  if (!isUuid(id)) return webhookNotFound();

  const query = request.nextUrl.searchParams;
  const limitParam = query.get("limit");
  let limit = DEFAULT_LIMIT;
  if (limitParam !== null && limitParam !== "") {
    if (!/^\d{1,4}$/.test(limitParam) || Number(limitParam) < 1) {
      return apiError("INVALID_PARAMETER", {
        error: `Die Anzahl der Einträge muss eine Zahl zwischen 1 und ${MAX_LIMIT} sein.`,
        parameter: "limit",
      });
    }
    limit = Math.min(MAX_LIMIT, Number(limitParam));
  }

  const statusParam = query.get("status");
  if (statusParam !== null && statusParam !== "" && statusParam !== "failed") {
    return apiError("INVALID_PARAMETER", {
      error: "Als Filter ist nur „failed“ (fehlgeschlagene Zustellungen) möglich.",
      parameter: "status",
    });
  }
  const failedOnly = statusParam === "failed";

  const cursorParam = query.get("cursor");
  const cursor = cursorParam ? decodeCursor(cursorParam) : null;
  if (cursorParam && !cursor) {
    return apiError("INVALID_PARAMETER", {
      error: "Diese Stelle im Zustellprotokoll gibt es nicht. Bitte laden Sie das Protokoll neu.",
      parameter: "cursor",
    });
  }

  const [hook] = await db
    .select({ id: webhooks.id })
    .from(webhooks)
    .where(and(eq(webhooks.id, id), eq(webhooks.restaurantId, ctx.restaurantId)))
    .limit(1);

  if (!hook) return webhookNotFound();

  const matching: SQL[] = [eq(webhookDeliveries.webhookId, hook.id)];
  if (failedOnly) matching.push(eq(webhookDeliveries.success, false));

  const [rows, [counted]] = await Promise.all([
    db
      .select({
        row: webhookDeliveries,
        at: sql<string>`to_char(${webhookDeliveries.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      })
      .from(webhookDeliveries)
      .where(
        and(
          ...matching,
          cursor
            ? sql`(${webhookDeliveries.createdAt}, ${webhookDeliveries.id}) < (${cursor.at}::timestamptz, ${cursor.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(webhookDeliveries.createdAt), desc(webhookDeliveries.id))
      // One more than asked for tells whether there is a next page.
      .limit(limit + 1),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(webhookDeliveries)
      .where(and(...matching)),
  ]);

  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return Response.json({
    // What was sent holds guests' contact data: for whoever may see guests.
    // `sendable`: there is a whole body to send again, seen or not.
    deliveries: page.map(({ row }) => ({
      ...row,
      sendable: !row.test && row.deliveryId !== null && row.requestBody !== null,
      ...(ctx.can("guests.read") ? {} : { requestBody: null, responseBody: null, bodiesHidden: true }),
    })),
    total: counted?.total ?? 0,
    nextCursor: rows.length > limit && last ? encodeCursor(last.at, last.row.id) : null,
  });
}
