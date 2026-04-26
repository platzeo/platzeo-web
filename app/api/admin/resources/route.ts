import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { resources } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import {
  requireRestaurantAuth,
  requireRole,
  STAFF_ADMIN_ROLES,
} from "@/lib/api-auth";
import { resourceSchema, zodFieldErrors } from "@/lib/validations";

export async function GET() {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const rows = await db
    .select()
    .from(resources)
    .where(eq(resources.restaurantId, restaurantId))
    .orderBy(resources.sortOrder, resources.name);

  return Response.json(rows);
}

export async function POST(request: NextRequest) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_ADMIN_ROLES);
  if (forbidden) return forbidden;

  const body = await request.json();
  const parsed = resourceSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 },
    );
  }

  const data = parsed.data;
  const [created] = await db
    .insert(resources)
    .values({
      restaurantId,
      categoryId: data.categoryId ?? null,
      name: data.name,
      description: data.description ?? "",
      imageUrl: data.imageUrl ?? null,
      quantity: data.quantity ?? 1,
      maxPartySize: data.maxPartySize ?? 4,
      minDurationMinutes: data.minDurationMinutes ?? 60,
      maxDurationMinutes: data.maxDurationMinutes ?? 180,
      slotIntervalMinutes: data.slotIntervalMinutes ?? 30,
      minAdvanceHours: data.minAdvanceHours ?? 0,
      maxAdvanceDays: data.maxAdvanceDays ?? 60,
      bufferMinutes: data.bufferMinutes ?? 0,
      priceMode: data.priceMode ?? "free",
      priceCents: data.priceCents ?? 0,
      taxRate: data.taxRate ?? 19,
      cancellationHours: data.cancellationHours ?? 24,
      confirmationMode: data.confirmationMode ?? "instant",
      isOnlineBookable: data.isOnlineBookable ?? true,
      isActive: data.isActive ?? true,
      useRestaurantHours: data.useRestaurantHours ?? true,
      sortOrder: data.sortOrder ?? 0,
    })
    .returning();

  return Response.json(created, { status: 201 });
}
