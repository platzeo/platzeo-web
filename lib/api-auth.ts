import { auth } from "@/lib/auth";
import { cookies } from "next/headers";

export type SessionUser = {
  id: string;
  email: string;
  role: string;
  firstName: string;
  lastName: string;
  restaurantId: string | null;
};

/**
 * Get the authenticated user or return a 401 Response.
 * Returns [user, null] on success, [null, Response] on failure.
 */
export async function requireAuth(): Promise<
  [SessionUser, null] | [null, Response]
> {
  const session = await auth();
  if (!session?.user) {
    return [null, Response.json({ error: "Unauthorized" }, { status: 401 })];
  }
  return [session.user as SessionUser, null];
}

/**
 * Get the authenticated user and their restaurant ID, or return an error Response.
 * Returns [user, restaurantId, null] on success, [null, null, Response] on failure.
 */
export async function requireRestaurantAuth(): Promise<
  [SessionUser, string, null] | [null, null, Response]
> {
  const [user, errorRes] = await requireAuth();
  if (!user) return [null, null, errorRes!];

  let restaurantId = user.restaurantId;

  // Platform admins can impersonate a restaurant via cookie set by /api/platform/impersonate
  if (!restaurantId && user.role === "platform_admin") {
    const cookieStore = await cookies();
    const override = cookieStore.get("platform_restaurant_override");
    restaurantId = override?.value ?? null;
  }

  if (!restaurantId) {
    return [
      null,
      null,
      Response.json({ error: "No restaurant assigned" }, { status: 403 }),
    ];
  }
  return [user, restaurantId, null];
}

/**
 * Require platform_admin or org_owner role.
 */
export async function requirePlatformAuth(): Promise<
  [SessionUser, null] | [null, Response]
> {
  const [user, errorRes] = await requireAuth();
  if (!user) return [null, errorRes!];

  if (user.role !== "platform_admin" && user.role !== "org_owner") {
    return [null, Response.json({ error: "Forbidden" }, { status: 403 })];
  }
  return [user, null];
}
