import { cookies } from "next/headers";
import { requirePlatformAuth } from "@/lib/api-auth";

const isProduction = process.env.NODE_ENV === "production";

export async function POST() {
  const [, errorRes] = await requirePlatformAuth();
  if (errorRes) return errorRes;

  const cookieStore = await cookies();
  // Must match the domain/path the cookie was set with (see impersonate route),
  // otherwise the domain-scoped prod cookie isn't matched and survives.
  cookieStore.delete({
    name: "platform_restaurant_override",
    path: "/",
    domain: isProduction ? ".platzeo.de" : undefined,
  });

  return Response.json({ ok: true });
}
