import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { change, recordEvent } from "@/lib/events";
import { goLiveColumns, goLiveProblem, loadSetupState } from "@/lib/organisation/setup";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { apiError } from "@/lib/api-errors";
import { isEmailVerified } from "@/lib/sign-in-links";

/**
 * GET /api/admin/setup
 * What the active restaurant still needs before guests can book online
 * (lib/organisation/setup.ts). Read by the first-steps guide in the admin.
 */
export async function GET() {
  const ctx = await authorize("settings.read");
  if (ctx instanceof Response) return ctx;

  const state = await loadSetupState(ctx.restaurantId);
  if (!state) return notFound("Restaurant nicht gefunden");
  // Whether the person looking may switch the page on yet: a signup waits
  // for the confirmation of its address.
  const emailVerified = await isEmailVerified(ctx.user.id);
  return Response.json({ ...state, emailVerified }, { headers: { "Cache-Control": "no-store" } });
}

/**
 * POST /api/admin/setup   { bookingPageActive: true }
 * The last step of the guide: switch the booking page on and end the setup
 * status. Refused while opening hours or tables are missing, so a new
 * restaurant never shows guests a calendar without a single free time
 * (decision B19).
 */
export async function POST(request: Request) {
  const ctx = await authorize("settings.booking_page");
  if (ctx instanceof Response) return ctx;

  const body: unknown = await request.json().catch(() => null);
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
