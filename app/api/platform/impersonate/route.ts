import { cookies } from "next/headers";
import { requirePlatformAuth } from "@/lib/api-auth";

export async function POST(req: Request) {
  const [, errorRes] = await requirePlatformAuth();
  if (errorRes) return errorRes;

  const { restaurantId } = await req.json();
  if (!restaurantId || typeof restaurantId !== "string") {
    return Response.json({ error: "restaurantId required" }, { status: 400 });
  }

  const cookieStore = await cookies();
  cookieStore.set("platform_restaurant_override", restaurantId, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
  });

  return Response.json({ ok: true });
}
