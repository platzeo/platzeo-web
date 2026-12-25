import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { shifts } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { apiError, fieldErrors } from "@/lib/api-errors";
import { shiftsUpdateSchema } from "@/lib/validations";
import { recordEvent } from "@/lib/events";
import { hoursChanges } from "@/lib/events/hours";

export async function GET() {
  const ctx = await authorize("settings.read");
  if (ctx instanceof Response) return ctx;

  const result = await db
    .select()
    .from(shifts)
    .where(eq(shifts.restaurantId, ctx.restaurantId))
    .orderBy(shifts.dayOfWeek, shifts.startTime);

  // Normalize time values (strip seconds if present from legacy time columns)
  const normalized = result.map(s => ({
    ...s,
    startTime: s.startTime.slice(0, 5),
    endTime: s.endTime.slice(0, 5),
  }));

  return Response.json(normalized);
}

export async function PUT(request: NextRequest) {
  const ctx = await authorize("settings.hours");
  if (ctx instanceof Response) return ctx;

  // A missing or unreadable body fails validation below (400) and never
  // reaches the delete.
  const body: unknown = await request.json().catch(() => null);

  const parsed = shiftsUpdateSchema.safeParse(body);
  if (!parsed.success) {
    // One German sentence for the editor, which shows `error` next to its
    // save button. The messages come from shiftSchema.
    const first = parsed.error.issues[0];
    const row = first && first.path[0] === "shifts" && typeof first.path[1] === "number"
      ? (body as { shifts?: { name?: unknown }[] } | null)?.shifts?.[first.path[1]]
      : undefined;
    const name = typeof row?.name === "string" && row.name.trim() ? `Öffnungszeit „${row.name.trim().slice(0, 40)}“: ` : "";
    // German also where the validator would write its own English ("Invalid
    // input: expected array, …"); messages shiftSchema names are kept.
    const errors = fieldErrors(parsed.error);
    return apiError("VALIDATION_FAILED", {
      error: first ? `${name}${Object.values(errors)[0]}` : "Bitte prüfen Sie die Öffnungszeiten.",
      errors,
    });
  }

  // Delete all existing shifts and insert new ones in a transaction
  const result = await db.transaction(async (tx) => {
    // The hours as they were, for the audit entry.
    const before = await tx
      .select()
      .from(shifts)
      .where(eq(shifts.restaurantId, ctx.restaurantId));
    const entity = { type: "restaurant", id: ctx.restaurantId, label: ctx.restaurant.name };

    await tx.delete(shifts).where(eq(shifts.restaurantId, ctx.restaurantId));

    if (parsed.data.shifts.length === 0) {
      await recordEvent(
        ctx,
        { action: "settings.hours.updated", entity, changes: hoursChanges(before, []) },
        tx,
      );
      return [];
    }

    const values = parsed.data.shifts.map(
      (s: {
        dayOfWeek: number;
        name: string;
        startTime: string;
        endTime: string;
        guestsPerStart?: number | null;
        isActive?: boolean;
      }) => ({
        restaurantId: ctx.restaurantId,
        dayOfWeek: s.dayOfWeek,
        name: s.name,
        startTime: s.startTime,
        endTime: s.endTime,
        guestsPerStart: s.guestsPerStart ?? null,
        isActive: s.isActive ?? true,
      })
    );

    const inserted = await tx.insert(shifts).values(values).returning();
    await recordEvent(
      ctx,
      { action: "settings.hours.updated", entity, changes: hoursChanges(before, inserted) },
      tx,
    );
    return inserted;
  });

  // Normalize time values (strip seconds if present)
  const normalized = result.map(s => ({
    ...s,
    startTime: s.startTime.slice(0, 5),
    endTime: s.endTime.slice(0, 5),
  }));

  return Response.json(normalized);
}
