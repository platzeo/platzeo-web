import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { oauthClients, oauthGrants, restaurants } from "@/lib/db/schema";
import { mcpUrl } from "@/lib/mcp/config";
import { change, recordEvent } from "@/lib/events";
import { goLiveColumns, goLiveProblem, loadSetupState } from "@/lib/organisation/setup";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { apiError } from "@/lib/api-errors";
import { isEmailVerified } from "@/lib/sign-in-links";
import { causeOf, logStatusChange, restaurantStatusChange } from "@/lib/billing/status-log";

const SETUP_METHODS = ["self", "assistant"] as const;

/**
 * The AI assistant connected to the restaurant through the MCP server, the
 * newest one when there are several: a living grant for the MCP server
 * with a token that was not revoked (lib/oauth/grants.ts).
 */
async function connectedAssistant(restaurantId: string): Promise<{ name: string; connectedAt: string } | null> {
  const [row] = await db
    .select({ name: oauthClients.name, clientId: oauthGrants.clientId, createdAt: oauthGrants.createdAt })
    .from(oauthGrants)
    .leftJoin(oauthClients, eq(oauthClients.clientId, oauthGrants.clientId))
    .where(
      and(
        eq(oauthGrants.restaurantId, restaurantId),
        isNull(oauthGrants.revokedAt),
        isNotNull(oauthGrants.resource),
        // Written out: Drizzle leaves the table name off a fragment's columns.
        sql`EXISTS (SELECT 1 FROM "oauth_tokens" t WHERE t."grant_id" = "oauth_grants"."id" AND t."revoked_at" IS NULL)`,
      ),
    )
    .orderBy(desc(oauthGrants.createdAt))
    .limit(1);
  return row ? { name: row.name ?? row.clientId, connectedAt: row.createdAt.toISOString() } : null;
}

/**
 * GET /api/admin/setup
 * What the active restaurant still needs before guests can book online
 * (lib/organisation/setup.ts). Read by the first-steps guide in the admin,
 * with the answer to "how do you want to set up?" and the AI assistant
 * that is connected, if one is.
 */
export async function GET() {
  const ctx = await authorize("settings.read");
  if (ctx instanceof Response) return ctx;

  const state = await loadSetupState(ctx.restaurantId);
  if (!state) return notFound("Restaurant nicht gefunden");
  // Whether the person looking may switch the page on yet: a signup waits
  // for the confirmation of its address.
  const emailVerified = await isEmailVerified(ctx.user.id);
  const [row] = await db
    .select({ setupMethod: restaurants.setupMethod })
    .from(restaurants)
    .where(eq(restaurants.id, ctx.restaurantId))
    .limit(1);
  return Response.json(
    {
      ...state,
      emailVerified,
      setupMethod: row?.setupMethod ?? null,
      assistant: await connectedAssistant(ctx.restaurantId),
      mcpUrl: mcpUrl(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * POST /api/admin/setup   { bookingPageActive: true }
 * The last step of the guide: switch the booking page on and end the setup
 * status. Refused while opening hours or tables are missing, so a new
 * restaurant never shows guests a calendar without a single free time
 * (decision B19).
 *
 * POST /api/admin/setup   { setupMethod: "self" | "assistant" }
 * The answer to the guide's first question: set up in the admin, or with an
 * AI assistant over the MCP server. It only changes what the guide shows.
 */
export async function POST(request: Request) {
  const ctx = await authorize("settings.booking_page");
  if (ctx instanceof Response) return ctx;

  const body: unknown = await request.json().catch(() => null);
  if (body && typeof body === "object" && "setupMethod" in body) {
    const method = (body as { setupMethod?: unknown }).setupMethod;
    if (!(SETUP_METHODS as readonly unknown[]).includes(method)) {
      return Response.json(
        { error: "Bitte wählen Sie, wie Sie einrichten möchten.", code: "INVALID" },
        { status: 400 },
      );
    }
    await db
      .update(restaurants)
      .set({ setupMethod: method as (typeof SETUP_METHODS)[number] })
      .where(eq(restaurants.id, ctx.restaurantId));
    return Response.json({ setupMethod: method }, { headers: { "Cache-Control": "no-store" } });
  }
  if (!body || typeof body !== "object" || (body as { bookingPageActive?: unknown }).bookingPageActive !== true) {
    return Response.json(
      { error: "Bitte bestätigen Sie, dass die Buchungsseite eingeschaltet werden soll.", code: "INVALID" },
      { status: 400 },
    );
  }

  const before = await loadSetupState(ctx.restaurantId);
  if (!before) return notFound("Restaurant nicht gefunden");

  // The same rule as for the switch in the booking-page editor.
  const problem = goLiveProblem(before);
  if (problem) {
    return Response.json(
      { error: problem.message, code: "SETUP_INCOMPLETE", missing: problem.missing },
      { status: 409 },
    );
  }
  if (!(await isEmailVerified(ctx.user.id))) return apiError("EMAIL_UNVERIFIED");

  const status = before.status === "setup" ? "active" : before.status;
  if (!before.bookingPageActive || status !== before.status) {
    await db.transaction(async (tx) => {
      await tx
        .update(restaurants)
        .set({ ...goLiveColumns(before.status), updatedAt: new Date() })
        .where(and(eq(restaurants.id, ctx.restaurantId)));
      await logStatusChange(
        tx,
        restaurantStatusChange(causeOf(ctx), { id: ctx.restaurantId, orgId: ctx.organisationId }, before.status, status),
      );
      await recordEvent(
        ctx,
        {
          action: "restaurant.setup.completed",
          entity: { type: "restaurant", id: ctx.restaurantId, label: ctx.restaurant.name },
          changes: [
            ...change("bookingPageActive", before.bookingPageActive, true),
            ...change("status", before.status, status),
          ],
        },
        tx,
      );
    });
  }

  return Response.json(
    { ...before, status, bookingPageActive: true, complete: true, steps: null, emailVerified: true },
    { headers: { "Cache-Control": "no-store" } },
  );
}
