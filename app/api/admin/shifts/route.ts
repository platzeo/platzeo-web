import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { shifts } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { shiftsUpdateSchema, zodFieldErrors } from "@/lib/validations";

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
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 }
    );
  }

  // Delete all existing shifts and insert new ones in a transaction
  const result = await db.transaction(async (tx) => {
    await tx.delete(shifts).where(eq(shifts.restaurantId, ctx.restaurantId));

    if (parsed.data.shifts.length === 0) return [];

    const values = parsed.data.shifts.map(
      (s: {
        dayOfWeek: number;
        name: string;
        startTime: string;
        endTime: string;
        capacity?: number;
        isActive?: boolean;
      }) => ({
        restaurantId: ctx.restaurantId,
        dayOfWeek: s.dayOfWeek,
        name: s.name,
        startTime: s.startTime,
        endTime: s.endTime,
        capacity: s.capacity ?? 60,
        isActive: s.isActive ?? true,
      })
    );

    return tx.insert(shifts).values(values).returning();
  });

  // Normalize time values (strip seconds if present)
  const normalized = result.map(s => ({
    ...s,
    startTime: s.startTime.slice(0, 5),
    endTime: s.endTime.slice(0, 5),
  }));

  return Response.json(normalized);
}
