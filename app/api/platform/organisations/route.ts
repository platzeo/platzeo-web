import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { organisations, restaurants } from "@/lib/db/schema";
import { sql } from "drizzle-orm";
import { requirePlatformAuth } from "@/lib/api-auth";

export async function GET() {
  const [, errorRes] = await requirePlatformAuth();
  if (errorRes) return errorRes;

  const result = await db
    .select({
      id: organisations.id,
      name: organisations.name,
      plan: organisations.plan,
      billingEmail: organisations.billingEmail,
      createdAt: organisations.createdAt,
      restaurantCount: sql<number>`(select count(*)::int from ${restaurants} where ${restaurants.orgId} = ${organisations.id})`,
    })
    .from(organisations)
    .orderBy(organisations.name);

  return Response.json(result);
}

export async function POST(request: NextRequest) {
  const [, errorRes] = await requirePlatformAuth();
  if (errorRes) return errorRes;

  const body = await request.json();

  if (!body.name || !body.billingEmail) {
    return Response.json(
      { error: "name and billingEmail are required" },
      { status: 400 }
    );
  }

  const [org] = await db
    .insert(organisations)
    .values({
      name: body.name,
      billingEmail: body.billingEmail,
      plan: body.plan || "starter",
    })
    .returning();

  return Response.json(org, { status: 201 });
}
