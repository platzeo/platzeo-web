import { cookies } from "next/headers";
import { requirePlatformAuth } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { restaurants, users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

const isProduction = process.env.NODE_ENV === "production";

export async function POST(req: Request) {
  const [user, errorRes] = await requirePlatformAuth();
  if (errorRes) return errorRes;

  const { restaurantId } = await req.json();
  if (!restaurantId || typeof restaurantId !== "string") {
    return Response.json({ error: "restaurantId required" }, { status: 400 });
  }

  // platform_admin may impersonate anywhere. org_owner must stay inside their
  // own organisation — without this check an org_owner could override into any
  // restaurant on the platform simply by knowing its id.
  if (user.role === "org_owner") {
    const [me] = await db
      .select({ orgId: users.orgId })
      .from(users)
      .where(eq(users.id, user.id))
      .limit(1);
    const [target] = await db
      .select({ orgId: restaurants.orgId })
      .from(restaurants)
      .where(eq(restaurants.id, restaurantId))
      .limit(1);
    if (!me?.orgId || !target?.orgId || me.orgId !== target.orgId) {
      return Response.json({ error: "Forbidden" }, { status: 403 });
    }
  }

  const cookieStore = await cookies();
  cookieStore.set("platform_restaurant_override", restaurantId, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProduction,
    path: "/",
    maxAge: 60 * 60 * 8, // 8 hours
  });

  return Response.json({ ok: true });
}
