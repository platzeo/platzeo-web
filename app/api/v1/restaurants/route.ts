import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";

export async function GET() {
  const ctx = await authorize("api.restaurants.read", { api: true });
  if (ctx instanceof Response) return ctx;

  // An API key or an OAuth grant is for exactly one restaurant. The list
  // shape stays, so existing clients keep working.
  const rows = await db
    .select({
      slug: restaurants.slug,
      name: restaurants.name,
      plan: restaurants.plan,
      primaryColor: restaurants.primaryColor,
      themeMode: restaurants.themeMode,
    })
    .from(restaurants)
    .where(eq(restaurants.id, ctx.restaurantId));

  return Response.json(rows);
}
