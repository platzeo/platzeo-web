import { db } from "@/lib/db";
import { oauthClients, oauthTokens, restaurants, users } from "@/lib/db/schema";
import { eq, and, isNull, or } from "drizzle-orm";
import { hashToken } from "@/lib/security";
import { recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";

/**
 * POST /api/oauth/revoke
 *
 * Ends one grant: the access token that is presented and the refresh token
 * issued with it. Other grants of the same person stay, also for the same
 * client (the WordPress plugin is one client for every site, so "all tokens
 * of this user and client" would disconnect their other websites).
 *
 * The token comes as `Authorization: Bearer <token>` (what the plugin sends)
 * or as the form field `token` (RFC 7009); an access or a refresh token is
 * accepted. An expired access token still ends its grant, because the
 * refresh token of that grant is still alive.
 *
 * Audit: a grant that ends here gets one entry, `oauth.revoked`, in the log
 * of its restaurant. Its actor is "System" and the summary says that the
 * application did it: the request carries nothing but the application's own
 * token, nobody is signed in, and the person who once gave the grant need
 * not be the one who disconnected the website. That person is named in
 * `meta.grantedBy`. A second call for the same grant, an unknown token and a
 * staff-app session (a device signing out, not an application) write nothing.
 */
export async function POST(request: Request) {
  let token = "";

  const authHeader = request.headers.get("authorization");
  if (authHeader && authHeader.startsWith("Bearer ")) {
    token = authHeader.slice(7).trim();
  } else {
    const contentType = request.headers.get("content-type") || "";
    try {
      if (contentType.includes("application/json")) {
        const body: unknown = await request.json();
        const value = (body as { token?: unknown } | null)?.token;
        if (typeof value === "string") token = value;
      } else if (contentType.includes("form")) {
        const value = (await request.formData()).get("token");
        if (typeof value === "string") token = value;
      }
    } catch {
      // handled below as a missing token
    }
  }

  if (!token) {
    return Response.json(
      { error: "invalid_request", error_description: "Send the token as a Bearer header or as the form field token" },
      { status: 401 }
    );
  }

  const hash = hashToken(token);

  // Per RFC 7009 an unknown or already revoked token is not an error.
  const revoked = await db
    .update(oauthTokens)
    .set({ revokedAt: new Date() })
    .where(
      and(
        or(eq(oauthTokens.accessToken, hash), eq(oauthTokens.refreshToken, hash)),
        isNull(oauthTokens.revokedAt)
      )
    )
    .returning({
      clientId: oauthTokens.clientId,
      userId: oauthTokens.userId,
      restaurantId: oauthTokens.restaurantId,
      deviceId: oauthTokens.deviceId,
    });

  for (const grant of revoked) {
    // Staff-app sessions live in the same table; they belong to a device.
    if (!grant.restaurantId || grant.deviceId) continue;
    await recordRevoked({ ...grant, restaurantId: grant.restaurantId });
  }

  return Response.json({ success: true });
}

/** Never throws: the grant is already ended, the answer stays 200. */
async function recordRevoked(grant: { clientId: string; userId: string; restaurantId: string }) {
  try {
    const [client] = await db
      .select({ name: oauthClients.name })
      .from(oauthClients)
      .where(eq(oauthClients.clientId, grant.clientId))
      .limit(1);
    const [person] = await db
      .select({ id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email })
      .from(users)
      .where(eq(users.id, grant.userId))
      .limit(1);
    const [restaurant] = await db
      .select({ orgId: restaurants.orgId })
      .from(restaurants)
      .where(eq(restaurants.id, grant.restaurantId))
      .limit(1);
    const label = client?.name ?? grant.clientId;

    // Never the token or its hash.
    await recordEvent(
      { system: "system" },
      {
        action: "oauth.revoked",
        restaurantId: grant.restaurantId,
        organisationId: restaurant?.orgId ?? null,
        entity: { type: "oauth_client", id: grant.clientId, label },
        summary: `Anwendung hat ihre Verbindung selbst getrennt: ${label}`,
        meta: { grantedBy: personName(person) },
      },
    );
  } catch (err) {
    console.error("[oauth/revoke] could not record the audit entry:", err);
  }
}
