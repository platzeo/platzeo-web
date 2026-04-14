import { cookies } from "next/headers";
import { requirePlatformAuth } from "@/lib/api-auth";

export async function POST() {
  const [, errorRes] = await requirePlatformAuth();
  if (errorRes) return errorRes;

  const cookieStore = await cookies();
  cookieStore.delete("platform_restaurant_override");

  return Response.json({ ok: true });
}
