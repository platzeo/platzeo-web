import { hasVisibleCharacter } from "@/lib/visible-text";
import { db } from "@/lib/db";
import {
  staffLoginTokens,
  users,
  restaurants,
  staffDevices,
  oauthTokens,
  oauthClients,
} from "@/lib/db/schema";
import { createHmac } from "crypto";
import { eq, and, isNull } from "drizzle-orm";
import { hashToken, clientIp, generateSecureToken } from "@/lib/security";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { devicePermissions, membershipPermissions } from "@/lib/permissions/access";
import { sanitizePermissions } from "@/lib/permissions/catalogue";
import { STAFF_TOKEN_PREFIX, deviceIdentity } from "@/lib/permissions/identity";
import { roleLabel } from "@/lib/permissions/roles";
import { loadMember } from "@/lib/permissions/team";
import { tenantLocked } from "@/lib/permissions/tenant";
import { recordEvent } from "@/lib/events";
import { API_ERRORS, apiError, validationError } from "@/lib/api-errors";

/**
 * How long the device that redeemed a code may redeem it again. The app
 * waits up to 45 seconds for the answer and the person then scans again; a
 * few minutes cover that without keeping a used code alive for long.
 */
const REPEAT_WINDOW_MS = 5 * 60 * 1000;
/** A repeat that arrives while the first exchange is still at work waits this long for it. */
const REPEAT_WAIT_MS = 4000;
const REPEAT_POLL_MS = 250;

const INVALID = () => apiError("LOGIN_CODE_INVALID");

/**
 * A string field of the body: no control characters, cut to the column
 * width. A value that shows nothing (only zero-width characters, V2M-D7)
 * counts as not sent, so a device is never stored under an empty-looking
 * name or model.
 */
function text(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max);
  return hasVisibleCharacter(cleaned) ? cleaned : "";
}

/**
 * The session token a pairing code gives to one device. It is derived from
 * the code, the device and a server secret instead of being random, so the
 * same device asking again gets the same token without the server keeping
 * the token itself (only its hash is stored, as before). Nobody can compute
 * it without the secret; another device gets another value, which matches
 * no session. Without a secret the token is random and a repeat is refused.
 */
function sessionTokenFor(loginTokenId: string, code: string, fingerprint: string): string | null {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) return null;
  const mac = createHmac("sha256", secret)
    .update(`staff-session:${loginTokenId}:${code}:${fingerprint}`)
    .digest("hex");
  return `${STAFF_TOKEN_PREFIX}${mac}`;
}

/**
 * POST /api/admin/staff-app/exchange
 * Exchange a QR login token for a long-lived staff session bound to a device.
 * Body: { token, device: { fingerprint, name?, platform?, appVersion?, model? } }
 *
 * No login is needed: the one-time token is the credential. The device gets
 * the permission set that was chosen when the QR code was made, and the
 * answer lists what it may do (`permissions`).
 *
 * A code works once. The one exception: the device that redeemed it (same
 * `device.fingerprint`) may send the same request again within five minutes
 * and gets the same answer, session token included, because the first answer
 * may have been lost on the way. Nothing new is created by a repeat. Any
 * other device, the same device after the five minutes, and a repeat after
 * the session was ended or the device locked get 401.
 */
export async function POST(request: Request) {
  // Rate-limit QR-code exchanges per IP to make brute-forcing the 64-char
  // hex token infeasible and to bound DoS against the login table.
  const ip = clientIp(request);
  const rl = await rateLimitDb(`staff-exchange:${ip}`, 10, 60_000);
  if (!rl.ok) {
    return Response.json(
      { error: API_ERRORS.RATE_LIMITED.error, code: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfter) } }
    );
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return apiError("INVALID_JSON");
  }
  const token = body.token;
  const rawDevice =
    body.device && typeof body.device === "object" && !Array.isArray(body.device)
      ? (body.device as Record<string, unknown>)
      : {};

  if (!token || typeof token !== "string") {
    return validationError({ token: "Bitte geben Sie einen Code ein." });
  }
  if (!rawDevice.fingerprint || typeof rawDevice.fingerprint !== "string") {
    return validationError({ device: "Die Gerätekennung fehlt. Bitte aktualisieren Sie die App." });
  }
  // The fingerprint identifies the device, so it is taken as sent or not at
  // all: longer than the column or with control characters is refused.
  if (rawDevice.fingerprint.length > 128 || /[\u0000-\u001f\u007f]/.test(rawDevice.fingerprint)) {
    return validationError({ device: "Die Gerätekennung ist ungültig. Bitte aktualisieren Sie die App." });
  }
  const device = { fingerprint: rawDevice.fingerprint };
  // Codes are 64 hex characters; anything much longer is not one.
  if (token.length > 256) return INVALID();

  const [loginToken] = await db
    .select()
    .from(staffLoginTokens)
    .where(eq(staffLoginTokens.token, hashToken(token)))
    .limit(1);

  if (!loginToken) return INVALID();

  const derivedToken = sessionTokenFor(loginToken.id, token, device.fingerprint);

  // Claim the token in one statement, so two tablets scanning the same code
  // at the same moment cannot both get a session.
  const claimed =
    !loginToken.usedAt && loginToken.expiresAt.getTime() > Date.now()
      ? (
          await db
            .update(staffLoginTokens)
            .set({ usedAt: new Date() })
            .where(and(eq(staffLoginTokens.id, loginToken.id), isNull(staffLoginTokens.usedAt)))
            .returning({ id: staffLoginTokens.id })
        )[0]
      : undefined;

  if (!claimed) {
    // Used already (or expired without being used). Only the device that
    // redeemed it gets anything, and only what it was given the first time.
    return repeatedExchange(loginToken.id, derivedToken, device.fingerprint);
  }

  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      firstName: users.firstName,
      lastName: users.lastName,
      role: users.role,
    })
    .from(users)
    .where(eq(users.id, loginToken.userId))
    .limit(1);

  if (!user) {
    return apiError("NOT_FOUND", { error: "Das Konto zu diesem Code gibt es nicht mehr." });
  }

  // A device only ever acts for a member of its restaurant. If the person
  // was removed between making the QR code and scanning it, there is nothing
  // to sign in to.
  const membership = await loadMember(loginToken.restaurantId, loginToken.userId);
  if (!membership) {
    return apiError("NOT_A_MEMBER");
  }
  const deviceSet =
    loginToken.permissions === null ? null : sanitizePermissions(loginToken.permissions);

  const [restaurant] = await db
    .select({
      name: restaurants.name,
      primaryColor: restaurants.primaryColor,
      orgId: restaurants.orgId,
      status: restaurants.status,
      statusBeforeArchive: restaurants.statusBeforeArchive,
    })
    .from(restaurants)
    .where(eq(restaurants.id, loginToken.restaurantId))
    .limit(1);

  const now = new Date();
  const deviceName = text(rawDevice.name, 100);
  const platform = text(rawDevice.platform, 20);
  const appVersion = text(rawDevice.appVersion, 20);
  const model = text(rawDevice.model, 100);

  let deviceRow:
    | typeof staffDevices.$inferSelect
    | undefined;

  if (loginToken.deviceId) {
    // Re-authentication flow: token is bound to a specific device row. Keep
    // its id (so permissions remain attached) and update the fingerprint
    // plus metadata to match the scanning tablet.
    const [target] = await db
      .select()
      .from(staffDevices)
      .where(
        and(
          eq(staffDevices.id, loginToken.deviceId),
          eq(staffDevices.restaurantId, loginToken.restaurantId)
        )
      )
      .limit(1);

    if (!target) {
      return apiError("NOT_FOUND", {
        error: "Dieses Gerät ist dem Restaurant nicht mehr bekannt. Bitte melden Sie es neu an.",
      });
    }
    if (target.lockedAt) {
      return apiError("DEVICE_LOCKED");
    }

    if (target.fingerprint !== device.fingerprint) {
      // Another row already owns this fingerprint for the same user —
      // remove it so the unique index doesn't block the update.
      const [collision] = await db
        .select()
        .from(staffDevices)
        .where(
          and(
            eq(staffDevices.userId, target.userId),
            eq(staffDevices.restaurantId, target.restaurantId),
            eq(staffDevices.fingerprint, device.fingerprint)
          )
        )
        .limit(1);

      if (collision && collision.id !== target.id) {
        await db
          .update(oauthTokens)
          .set({ revokedAt: now })
          .where(eq(oauthTokens.deviceId, collision.id));
        await db.delete(staffDevices).where(eq(staffDevices.id, collision.id));
      }
    }

    // Revoke prior sessions — the old tablet (or prior pairing) must not
    // keep working after re-authentication.
    await db
      .update(oauthTokens)
      .set({ revokedAt: now })
      .where(eq(oauthTokens.deviceId, target.id));

    const [updated] = await db
      .update(staffDevices)
      .set({
        fingerprint: device.fingerprint,
        name: deviceName || target.name,
        platform: platform || target.platform,
        appVersion: appVersion || target.appVersion,
        model: model || target.model,
        permissions: deviceSet,
        lastSeenAt: now,
      })
      .where(eq(staffDevices.id, target.id))
      .returning();
    deviceRow = updated;
  } else {
    // New-device onboarding: upsert by fingerprint under the user.
    const [existingDevice] = await db
      .select()
      .from(staffDevices)
      .where(
        and(
          eq(staffDevices.userId, loginToken.userId),
          eq(staffDevices.restaurantId, loginToken.restaurantId),
          eq(staffDevices.fingerprint, device.fingerprint)
        )
      )
      .limit(1);

    if (existingDevice?.lockedAt) {
      return apiError("DEVICE_LOCKED");
    }

    if (!existingDevice) {
      const [inserted] = await db
        .insert(staffDevices)
        .values({
          userId: loginToken.userId,
          restaurantId: loginToken.restaurantId,
          fingerprint: device.fingerprint,
          name: deviceName,
          platform,
          appVersion,
          model,
          permissions: deviceSet,
          lastSeenAt: now,
        })
        .returning();
      deviceRow = inserted;
    } else {
      const [refreshed] = await db
        .update(staffDevices)
        .set({
          name: deviceName || existingDevice.name,
          platform: platform || existingDevice.platform,
          appVersion: appVersion || existingDevice.appVersion,
          model: model || existingDevice.model,
          permissions: deviceSet,
          lastSeenAt: now,
        })
        .where(eq(staffDevices.id, existingDevice.id))
        .returning();
      // The row as it is now: the answer names the device as it was just
      // renamed, not as it was called before.
      deviceRow = refreshed ?? existingDevice;
    }
  }

  if (!deviceRow) {
    return apiError("INTERNAL_ERROR");
  }

  const sessionToken = derivedToken ?? `${STAFF_TOKEN_PREFIX}${generateSecureToken(32)}`;
  // 1 year - staff tablets stay logged in long-term; a stolen bearer is
  // mitigated via manual device lock (staffDevices.lockedAt) from the admin UI.
  const sessionExpiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);

  const existingClient = await db
    .select()
    .from(oauthClients)
    .where(eq(oauthClients.clientId, "staff-app"))
    .limit(1);

  if (existingClient.length === 0) {
    await db.insert(oauthClients).values({
      clientId: "staff-app",
      name: "platzeo Staff App",
      redirectUris: [],
    });
  }

  await db.insert(oauthTokens).values({
    clientId: "staff-app",
    userId: loginToken.userId,
    accessToken: hashToken(sessionToken),
    scope: "staff",
    deviceId: deviceRow.id,
    lastSeenAt: now,
    expiresAt: sessionExpiresAt,
  });

  // Audit: the person the code was made for paired this device. Every call
  // here redeems a pairing code; a running session is never refreshed here.
  await recordEvent(
    { user },
    {
      action: "device.paired",
      restaurantId: loginToken.restaurantId,
      organisationId: restaurant?.orgId ?? null,
      entity: {
        type: "device",
        id: deviceRow.id,
        label: deviceName || deviceRow.name || model || deviceRow.model || "Gerät",
      },
      ...(loginToken.deviceId ? { meta: { rePaired: true } } : {}),
    },
  );

  return answer({
    sessionToken,
    expiresAt: sessionExpiresAt,
    user,
    membership,
    deviceSet,
    restaurant: restaurantFields(loginToken.restaurantId, restaurant),
    device: { id: deviceRow.id, name: deviceRow.name },
  });
}

type Membership = NonNullable<Awaited<ReturnType<typeof loadMember>>>;

/**
 * The restaurant as the session route describes it. `locked` is the same
 * flag `GET /api/admin/staff-app/session` sends: with it the app shows its
 * locked screen at once instead of after its first refused request.
 */
function restaurantFields(
  id: string,
  row: ({ name: string; primaryColor: string | null } & Parameters<typeof tenantLocked>[0]) | undefined,
) {
  return {
    id,
    name: row?.name ?? "",
    locked: row ? tenantLocked(row) : false,
    // The colour the app draws itself in (R2-02), as the session route sends it.
    primaryColor: row?.primaryColor ?? null,
  };
}

/** The body of a successful exchange; a repeat sends the same. */
function answer(data: {
  sessionToken: string;
  expiresAt: Date;
  user: { id: string; email: string; firstName: string; lastName: string };
  membership: Membership;
  deviceSet: ReturnType<typeof sanitizePermissions> | null;
  restaurant: { id: string; name: string; locked: boolean; primaryColor: string | null };
  device: { id: string; name: string };
}) {
  const { membership } = data;
  return Response.json({
    sessionToken: data.sessionToken,
    expiresAt: data.expiresAt.toISOString(),
    user: {
      id: data.user.id,
      email: data.user.email,
      firstName: data.user.firstName,
      lastName: data.user.lastName,
      // The role in THIS restaurant; "custom" for a custom role.
      role: membership.customRoleId ? "custom" : membership.role,
    },
    roleLabel: membership.customRoleId
      ? (membership.customRoleName ?? "")
      : roleLabel(membership.role),
    // What this device may do. The app hides everything else; the server
    // checks every request anyway.
    permissions: [...devicePermissions(membershipPermissions(membership), data.deviceSet)].sort(),
    restaurant: data.restaurant,
    device: data.device,
  });
}

/**
 * A code that is used already, sent again. The device that redeemed it gets
 * the answer of the first exchange once more; everybody else gets 401.
 *
 * "The same device" is not looked up: the session token is derived from the
 * code and the fingerprint, so a request with another fingerprint computes a
 * token that belongs to no session. Nothing is written here, which is why a
 * repeat can never create a second session.
 */
async function repeatedExchange(
  loginTokenId: string,
  derivedToken: string | null,
  fingerprint: string,
): Promise<Response> {
  if (!derivedToken) return INVALID();

  // Read again: the row this request saw may have been unused a moment ago.
  const [loginToken] = await db
    .select()
    .from(staffLoginTokens)
    .where(eq(staffLoginTokens.id, loginTokenId))
    .limit(1);
  if (!loginToken?.usedAt) return INVALID();
  const age = Date.now() - loginToken.usedAt.getTime();
  if (age > REPEAT_WINDOW_MS) return INVALID();

  // Live session of a device that exists and is not locked, or nothing.
  let identity = await deviceIdentity(derivedToken);
  // Two requests of one device at the same moment: the other one holds the
  // code and is still creating the session. Wait for it instead of failing.
  for (let waited = 0; !identity && age < REPEAT_WAIT_MS && waited < REPEAT_WAIT_MS; waited += REPEAT_POLL_MS) {
    await new Promise((resolve) => setTimeout(resolve, REPEAT_POLL_MS));
    identity = await deviceIdentity(derivedToken);
  }
  if (!identity || identity.kind !== "device") return INVALID();
  if (identity.restaurantId !== loginToken.restaurantId || identity.user.id !== loginToken.userId) {
    return INVALID();
  }

  const [deviceRow] = await db
    .select({ id: staffDevices.id, name: staffDevices.name, fingerprint: staffDevices.fingerprint })
    .from(staffDevices)
    .where(eq(staffDevices.id, identity.deviceId))
    .limit(1);
  if (!deviceRow || deviceRow.fingerprint !== fingerprint) return INVALID();

  const membership = await loadMember(loginToken.restaurantId, loginToken.userId);
  if (!membership) return INVALID();

  const [restaurant] = await db
    .select({
      name: restaurants.name,
      primaryColor: restaurants.primaryColor,
      status: restaurants.status,
      statusBeforeArchive: restaurants.statusBeforeArchive,
    })
    .from(restaurants)
    .where(eq(restaurants.id, loginToken.restaurantId))
    .limit(1);

  return answer({
    sessionToken: derivedToken,
    expiresAt: identity.tokenExpiresAt,
    user: identity.user,
    membership,
    deviceSet: identity.devicePermissions,
    restaurant: restaurantFields(loginToken.restaurantId, restaurant),
    device: { id: deviceRow.id, name: deviceRow.name },
  });
}
