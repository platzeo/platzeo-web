import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  restaurants,
  organisations,
  reservations,
  tables,
} from "@/lib/db/schema";
import { eq, sql } from "drizzle-orm";
import { requirePlatformAuth, requirePlatformScope } from "@/lib/api-auth";
import { restaurantCreateApiSchema, zodFieldErrors } from "@/lib/validations";

// Org owners may list (only) the restaurants of their organisation;
// creating restaurants stays admin-only.
export async function GET() {
  const [scope, errorRes] = await requirePlatformScope();
  if (errorRes) return errorRes;

  const result = await db
    .select({
      id: restaurants.id,
      slug: restaurants.slug,
      name: restaurants.name,
      status: restaurants.status,
      plan: restaurants.plan,
      city: restaurants.city,
      ownerEmail: restaurants.ownerEmail,
      logoUrl: restaurants.logoUrl,
      orgId: restaurants.orgId,
      orgName: organisations.name,
      createdAt: restaurants.createdAt,
      tableCount: sql<number>`(select count(*)::int from ${tables} where ${tables.restaurantId} = ${restaurants.id})`,
      reservationCount: sql<number>`(select count(*)::int from ${reservations} where ${reservations.restaurantId} = ${restaurants.id})`,
    })
    .from(restaurants)
    .leftJoin(organisations, eq(restaurants.orgId, organisations.id))
    .where(scope.orgId ? eq(restaurants.orgId, scope.orgId) : undefined)
    .orderBy(restaurants.createdAt);

  return Response.json(result);
}

export async function POST(request: NextRequest) {
  const [, errorRes] = await requirePlatformAuth();
  if (errorRes) return errorRes;

  const body = await request.json();

  const parsed = restaurantCreateApiSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 }
    );
  }

  const data = parsed.data;

  // Check slug uniqueness
  const [existing] = await db
    .select({ id: restaurants.id })
    .from(restaurants)
    .where(eq(restaurants.slug, data.slug))
    .limit(1);

  if (existing) {
    return Response.json(
      { error: "slug is already taken" },
      { status: 409 }
    );
  }

  const [restaurant] = await db
    .insert(restaurants)
    .values({
      name: data.name,
      slug: data.slug,
      orgId: data.orgId || null,
      description: data.description || "",
      address: data.address || "",
      city: data.city || "",
      country: data.country || "DE",
      phone: data.phone || "",
      email: data.email || "",
      ownerEmail: data.ownerEmail || "",
      plan: data.plan || "starter",
      status: (data.status as "active" | "trial" | "suspended" | "setup") || "setup",
      ...(data.slotIntervalMinutes !== undefined && { slotIntervalMinutes: data.slotIntervalMinutes }),
      ...(data.defaultTurnoverMinutes !== undefined && { defaultTurnoverMinutes: data.defaultTurnoverMinutes }),
      ...(data.maxPartySize !== undefined && { maxPartySize: data.maxPartySize }),
      ...(data.confirmationMode !== undefined && { confirmationMode: data.confirmationMode }),
    })
    .returning();

  return Response.json(restaurant, { status: 201 });
}
