import { type NextRequest } from "next/server";
import { auth } from "@/lib/auth";

/**
 * Shared auth helper for /api/v1/* endpoints.
 * Checks Bearer token (NextAuth session) first, then falls back to X-API-Key.
 * Also enforces rate limiting.
 *
 * Returns { userId, restaurantId } on success, or a Response (401/429) on failure.
 */
export async function authenticateV1(
  request: NextRequest
): Promise<{ userId: string; restaurantId: string } | Response> {
  let identity: { userId: string; restaurantId: string } | null = null;

  // 1. Check Bearer token - try OAuth token first, then NextAuth session
  const authHeader = request.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) {
    // 1a. OAuth access token (plz_at_ prefix)
    const token = authHeader.slice(7);
    if (token.startsWith("plz_at_")) {
      try {
        const { authenticateOAuth } = await import("@/lib/oauth-auth");
        const result = await authenticateOAuth(request);
        if (result) {
          // OAuth tokens don't carry restaurantId - look up the user's first restaurant
          const { db } = await import("@/lib/db");
          const { userRestaurants } = await import("@/lib/db/schema");
          const { eq } = await import("drizzle-orm");
          const [assignment] = await db
            .select({ restaurantId: userRestaurants.restaurantId })
            .from(userRestaurants)
            .where(eq(userRestaurants.userId, result.userId))
            .limit(1);
          if (assignment) {
            identity = {
              userId: result.userId,
              restaurantId: assignment.restaurantId,
            };
          }
        }
      } catch {
        // OAuth module not ready - fall through
      }
    }

    // 1b. NextAuth session cookie (non-plz_at_ bearer or cookie-based)
    if (!identity) {
      try {
        const session = await auth();
        if (session?.user?.id && session.user.restaurantId) {
          identity = {
            userId: session.user.id,
            restaurantId: session.user.restaurantId,
          };
        }
      } catch {
        // Session validation failed - fall through to API key check
      }
    }
  }

  // 2. Fall back to X-API-Key
  if (!identity) {
    const apiKey = request.headers.get("x-api-key");
    if (apiKey) {
      try {
        const { authenticateApiKey } = await import("@/lib/api-key-auth");
        const result = await authenticateApiKey(request);
        if (result) {
          identity = result;
        }
      } catch {
        // api-key-auth module not ready yet - treat as auth failure
      }
    }
  }

  if (!identity) {
    return Response.json(
      { error: "Unauthorized. Provide a valid Bearer token or X-API-Key header." },
      { status: 401 }
    );
  }

  // 3. Rate limiting
  try {
    const { checkRateLimit } = await import("@/lib/api-rate-limit");
    const rateLimitKey = `api_v1:${identity.userId}`;
    const result = checkRateLimit(rateLimitKey, 100, 60_000); // 100 requests per minute
    if (!result.allowed) {
      return Response.json(
        { error: "Rate limit exceeded. Try again later." },
        {
          status: 429,
          headers: {
            "Retry-After": String(Math.ceil((result.resetAt - Date.now()) / 1000)),
            "X-RateLimit-Remaining": String(result.remaining),
          },
        }
      );
    }
  } catch {
    // rate-limit module not ready yet - allow the request through
  }

  return identity;
}
