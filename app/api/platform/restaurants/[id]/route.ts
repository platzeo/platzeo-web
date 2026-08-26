import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { restaurants, organisations } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { requirePlatformAuth, requirePlatformScope } from "@/lib/api-auth";

// Org owners may read restaurants of their organisation; writes stay admin-only.
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const [scope, errorRes] = await requirePlatformScope();
  if (errorRes) return errorRes;

  const { id } = await params;

  const [row] = await db
    .select({
      restaurant: restaurants,
      orgName: organisations.name,
    })
    .from(restaurants)
    .leftJoin(organisations, eq(restaurants.orgId, organisations.id))
    .where(eq(restaurants.id, id))
    .limit(1);

  if (!row || (scope.orgId && row.restaurant.orgId !== scope.orgId)) {
    return Response.json({ error: "Restaurant not found" }, { status: 404 });
  }

  return Response.json({ ...row.restaurant, orgName: row.orgName });
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const [, errorRes] = await requirePlatformAuth();
  if (errorRes) return errorRes;

  const { id } = await params;
  const body = await request.json();

  const allowedFields = [
    "name",
    "slug",
    "orgId",
    "description",
    "address",
    "city",
    "country",
    "phone",
    "email",
    "ownerEmail",
    "plan",
    "status",
    "primaryColor",
    "logoUrl",
    "heroImageUrl",
    "customDomain",
    "trialEndsAt",
  ] as const;

  const updates: Record<string, unknown> = { updatedAt: new Date() };
  for (const field of allowedFields) {
    if (body[field] !== undefined) {
      updates[field] = body[field];
    }
  }

  const [updated] = await db
    .update(restaurants)
    .set(updates)
    .where(eq(restaurants.id, id))
    .returning();

  if (!updated) {
    return Response.json({ error: "Restaurant not found" }, { status: 404 });
  }

  return Response.json(updated);
}
