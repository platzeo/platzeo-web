import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { apiKeys } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { API_KEY_PERMISSIONS, isPermission, type Permission } from "@/lib/permissions/catalogue";
import { grantCheck } from "@/lib/permissions/team";
import { generateSecureToken, hashToken } from "@/lib/security";
import { recordEvent, initial } from "@/lib/events";

export async function GET() {
  const ctx = await authorize("apikeys.read");
  if (ctx instanceof Response) return ctx;

  const keys = await db
    .select({
      id: apiKeys.id,
      name: apiKeys.name,
      scopes: apiKeys.scopes,
      expiresAt: apiKeys.expiresAt,
      lastUsedAt: apiKeys.lastUsedAt,
      createdAt: apiKeys.createdAt,
      revokedAt: apiKeys.revokedAt,
    })
    .from(apiKeys)
    .where(eq(apiKeys.restaurantId, ctx.restaurantId));

  // Only a generic hint is exposed; the DB only holds a SHA-256 hash of the
  // key, so we cannot show any real digits.
  const masked = keys.map((k) => ({
    ...k,
    keyHint: "plz_live_" + "•".repeat(24),
  }));

  return Response.json(masked);
}

/** What a key gets when no scopes are named: the two read calls of /api/v1. */
const DEFAULT_SCOPES: Permission[] = ["api.restaurants.read", "api.availability.read"];

/**
 * POST /api/admin/api-keys   { name, scopes?: string[], expiresAt?: string | null }
 * Create an API key for the active restaurant. The key works for this
 * restaurant only and carries the named scopes (decision R9). A scope must
 * be a permission an API key may hold, and the creator must hold it too.
 */
export async function POST(request: NextRequest) {
  const ctx = await authorize("apikeys.manage");
  if (ctx instanceof Response) return ctx;
  const user = ctx.user;
  const restaurantId = ctx.restaurantId;

  let body: { name?: unknown; scopes?: unknown; expiresAt?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length === 0 || name.length > 100) {
    return Response.json(
      { error: "Name is required and must be at most 100 characters" },
      { status: 400 }
    );
  }

  let scopes = DEFAULT_SCOPES;
  if (body.scopes !== undefined) {
    if (!Array.isArray(body.scopes) || body.scopes.length === 0) {
      return Response.json(
        { error: "scopes muss eine Liste mit mindestens einem Eintrag sein" },
        { status: 400 }
      );
    }
    const unknown = body.scopes.filter((s) => !isPermission(s));
    if (unknown.length > 0) {
      return Response.json(
        { error: "Unbekannte Berechtigung", code: "UNKNOWN_PERMISSION", unknown },
        { status: 400 }
      );
    }
    const notForKeys = (body.scopes as Permission[]).filter((s) => !API_KEY_PERMISSIONS.has(s));
    if (notForKeys.length > 0) {
      return Response.json(
        {
          error: "Diese Berechtigungen können einem API-Schlüssel nicht gegeben werden.",
          code: "NOT_AN_API_KEY_PERMISSION",
          notForKeys,
        },
        { status: 400 }
      );
    }
    scopes = [...new Set(body.scopes as Permission[])].sort();
  }
  // Nobody hands a key more than they hold themselves.
  const denied = grantCheck(ctx.permissions, scopes);
  if (denied) return denied;

  let expiresAt: Date | null = null;
  if (body.expiresAt !== undefined && body.expiresAt !== null) {
    const parsed = typeof body.expiresAt === "string" ? new Date(body.expiresAt) : null;
    if (!parsed || Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
      return Response.json(
        { error: "expiresAt muss ein Zeitpunkt in der Zukunft sein" },
        { status: 400 }
      );
    }
    expiresAt = parsed;
  }

  // Plaintext key is returned exactly once to the admin; the DB only stores
  // SHA-256(key) so a DB leak does not yield live credentials.
  const key = "plz_live_" + generateSecureToken(24);

  const [created] = await db
    .insert(apiKeys)
    .values({
      userId: user.id,
      restaurantId,
      key: hashToken(key),
      name,
      scopes,
      expiresAt,
    })
    .returning();

  // Name, scopes and expiry only: never the key or its hash.
  await recordEvent(ctx, {
    action: "apikey.created",
    entity: { type: "api_key", id: created.id, label: created.name },
    changes: initial({ scopes, expiresAt }, ["scopes", "expiresAt"]),
  });

  return Response.json(
    {
      id: created.id,
      name: created.name,
      key, // Full key returned ONCE
      scopes,
      expiresAt: created.expiresAt,
      createdAt: created.createdAt,
    },
    { status: 201 }
  );
}
