import { db } from "@/lib/db";
import { organisations, restaurants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { v1Json } from "@/lib/api-v1";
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
      // The organisation's plan: the column on the restaurant is a copy
      // that nothing keeps in step.
      plan: organisations.plan,
      primaryColor: restaurants.primaryColor,
      themeMode: restaurants.themeMode,
    })
    .from(restaurants)
    .leftJoin(organisations, eq(organisations.id, restaurants.orgId))
    .where(eq(restaurants.id, ctx.restaurantId));

  // A stand-alone restaurant has no organisation and therefore no plan.
  return v1Json(rows.map((r) => ({ ...r, plan: r.plan ?? "starter" })));
}
