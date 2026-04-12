import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { shifts } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";
import { shiftsUpdateSchema, zodFieldErrors } from "@/lib/validations";

export async function GET() {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const result = await db
    .select()
    .from(shifts)
    .where(eq(shifts.restaurantId, restaurantId))
    .orderBy(shifts.dayOfWeek, shifts.startTime);

  return Response.json(result);
}

export async function PUT(request: NextRequest) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const body = await request.json();

  const parsed = shiftsUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 }
    );
  }

  // Delete all existing shifts and insert new ones in a transaction
  const result = await db.transaction(async (tx) => {
    await tx.delete(shifts).where(eq(shifts.restaurantId, restaurantId));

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
        restaurantId,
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

  return Response.json(result);
}
