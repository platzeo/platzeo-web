import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { change, recordEvent } from "@/lib/events";
import { loadSetupState, openSetupSteps } from "@/lib/organisation/setup";
import { authorize, notFound } from "@/lib/permissions/authorize";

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
  return Response.json(state, { headers: { "Cache-Control": "no-store" } });
}

const STEP_NAMES: Record<string, string> = {
  hours: "Öffnungszeiten",
  tables: "mindestens ein Tisch",
};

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

  const missing = openSetupSteps(before).filter((step) => step !== "bookingPage");
  if (missing.length > 0) {
    const names = missing.map((step) => STEP_NAMES[step]).join(" und ");
    return Response.json(
      {
        error: `Vor dem Einschalten ${missing.length === 1 ? "fehlt" : "fehlen"} noch: ${names}.`,
        code: "SETUP_INCOMPLETE",
        missing,
      },
      { status: 409 },
    );
  }

  const status = before.status === "setup" ? "active" : before.status;
  if (!before.bookingPageActive || status !== before.status) {
    await db.transaction(async (tx) => {
      await tx
        .update(restaurants)
        .set({
          bookingPageActive: true,
          ...(before.status === "setup" ? { status: "active" as const } : {}),
          updatedAt: new Date(),
        })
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
    { ...before, status, bookingPageActive: true, complete: true, steps: null },
    { headers: { "Cache-Control": "no-store" } },
  );
}
