import { db } from "@/lib/db";
import { oauthTokens, restaurants, staffDevices, userRestaurants } from "@/lib/db/schema";
import { eq, and, isNull } from "drizzle-orm";
import { hashToken } from "@/lib/security";
import { recordEvent } from "@/lib/events";
import { authorize } from "@/lib/permissions/authorize";
import {
  STAFF_APP_CLIENT_ID,
  STAFF_TOKEN_PREFIX,
  deviceIdentity,
} from "@/lib/permissions/identity";
import { overviewFor } from "@/lib/permissions/overview";
import { ANY_DEVICE_PERMISSION } from "@/lib/permissions/device-caller";
import { wasSessionOfLeaver } from "@/lib/permissions/ended-device-sessions";

/**
 * GET /api/admin/staff-app/session
 * Header: Authorization: Bearer plz_staff_...
 *
 * The staff app calls this on start and when it comes back to the
 * foreground. It answers who the device acts for, in which restaurant, and
 * what the device may do there (`permissions`), so the app can hide the rest.
 * Updates last-seen on the session and the device.
 *
 * `restaurant.archived: true`: the organisation took the restaurant out of
 * service. `permissions` then holds only what still works: what the role
 * reads, and of the writes `reservations.status`, `reservations.update`,
 * `reservations.cancel`, `events.signups.manage` and
 * `resources.bookings.update`, for the bookings that exist. Every other
 * write, a new reservation included, answers 403 `RESTAURANT_ARCHIVED`. An
 * archived restaurant whose device holds nothing of this has an empty
 * `permissions` list and gets that 403 on every other call.
 *
 * 401: the session is gone. The app has to pair again. `reason` says why,
 *      so the app can tell the person something true:
 *        signed_out         the session was ended (in the app, or by the
 *                           restaurant under "Staff App")
 *        expired            the session ran out of time
 *        removed_from_team  the person is no longer in the restaurant's team
 *                           (told for 30 days after they left; the device
 *                           and its sessions are deleted with the membership)
 *        unknown            the server does not know this session (the
 *                           device was removed, or the token is not ours)
 *      `code` stays UNAUTHENTICATED for all of them.
 * 403 with `locked: true` and code DEVICE_LOCKED: the device was locked in
 *      the admin. Also when its sessions were ended with the lock.
 */
const ENDED = {
  signed_out: "Dieses Gerät wurde abgemeldet. Bitte koppeln Sie es neu.",
  expired: "Die Sitzung dieses Geräts ist abgelaufen. Bitte koppeln Sie es neu.",
  removed_from_team: "Dieses Gerät ist keinem Teammitglied des Restaurants mehr zugeordnet.",
  unknown: "Dieses Gerät ist nicht mehr gekoppelt.",
} as const;

function ended(reason: keyof typeof ENDED): Response {
  return Response.json(
    { error: ENDED[reason], code: "UNAUTHENTICATED", reason },
    { status: 401, headers: { "Cache-Control": "no-store" } },
  );
}

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  const token = authHeader?.replace(/^Bearer\s+/i, "").trim();

  if (!token?.startsWith(STAFF_TOKEN_PREFIX) || token.length > 256) return ended("unknown");

  const identity = await deviceIdentity(token);
  if (!identity || identity.kind !== "device") {
    // Why the session does not work any more. The token row stays when a
    // session is ended, so the reason can still be read from it; a locked
    // device is told that it is locked, whether or not the lock also ended
    // its sessions (it used to hear "abgelaufen").
    const [row] = await db
      .select({
        tokenId: oauthTokens.id,
        revokedAt: oauthTokens.revokedAt,
        expiresAt: oauthTokens.expiresAt,
        lockedAt: staffDevices.lockedAt,
        userId: staffDevices.userId,
        restaurantId: staffDevices.restaurantId,
      })
      .from(oauthTokens)
      .innerJoin(staffDevices, eq(staffDevices.id, oauthTokens.deviceId))
      .where(and(eq(oauthTokens.accessToken, hashToken(token)), eq(oauthTokens.clientId, STAFF_APP_CLIENT_ID)))
      .limit(1);
    if (!row) {
      // No row at all: the device was removed, the token is not ours, or the
      // person left the team and their devices went with them (MA-19).
      return ended((await wasSessionOfLeaver(hashToken(token))) ? "removed_from_team" : "unknown");
    }
    if (row.lockedAt) {
      if (!row.revokedAt) {
        await db.update(oauthTokens).set({ revokedAt: new Date() }).where(eq(oauthTokens.id, row.tokenId));
      }
      return Response.json(
        {
          error: "Dieses Gerät wurde gesperrt. Bitte wenden Sie sich an Ihre Restaurantleitung.",
          code: "DEVICE_LOCKED",
          locked: true,
        },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }
    const [member] = await db
      .select({ userId: userRestaurants.userId })
      .from(userRestaurants)
      .where(and(eq(userRestaurants.userId, row.userId), eq(userRestaurants.restaurantId, row.restaurantId)))
      .limit(1);
    if (!member) return ended("removed_from_team");
    if (row.revokedAt) return ended("signed_out");
    return ended(row.expiresAt.getTime() <= Date.now() ? "expired" : "unknown");
  }

  // Resolves the restaurant, the person's membership there and the device's
  // permission set: the same resolution every other route uses.
  const overview = await overviewFor(identity);
  if (!overview || !overview.restaurant) return ended("removed_from_team");

  const now = new Date();
  const [, , [look]] = await Promise.all([
    db.update(staffDevices).set({ lastSeenAt: now }).where(eq(staffDevices.id, identity.deviceId)),
    db.update(oauthTokens).set({ lastSeenAt: now }).where(eq(oauthTokens.id, identity.tokenId)),
    // The restaurant's colour, so the app does not have to read the whole
    // restaurant (and need settings.read) to draw itself (R2-02).
    db
      .select({ primaryColor: restaurants.primaryColor })
      .from(restaurants)
      .where(eq(restaurants.id, overview.restaurant.id))
      .limit(1),
  ]);

  return Response.json({
    user: {
      id: overview.user.id,
      email: overview.user.email,
      firstName: overview.user.firstName,
      lastName: overview.user.lastName,
      // The role in this restaurant: a built-in role key, or "custom".
      role: overview.role,
    },
    restaurant: {
      id: overview.restaurant.id,
      name: overview.restaurant.name,
      // Locked by the platform: every other call answers 403 TENANT_LOCKED.
      locked: overview.restaurant.locked,
      // Archived by its organisation: no new bookings, see `permissions`.
      archived: overview.restaurant.archived !== null,
      // "#rrggbb" as set under Einstellungen > Buchungsseite, or null.
      primaryColor: look?.primaryColor ?? null,
    },
    device: {
      id: identity.deviceId,
      name: identity.deviceName,
      // The set chosen for this device; null means no limit beyond the role.
      permissions: identity.devicePermissions,
    },
    role: overview.role,
    roleLabel: overview.roleLabel,
    customRole: overview.customRole,
    // Effective permissions of this device, sorted. The app shows a feature
    // only if its key is in this list.
    permissions: overview.permissions,
    // What there is to do with vouchers, as `GET /api/admin/me` says it. The
    // app shows them by the rule of the menu (`vouchersInMenu`).
    vouchers: overview.vouchers,
    expiresAt: identity.tokenExpiresAt.toISOString(),
  });
}

/**
 * DELETE /api/admin/staff-app/session
 * Header: Authorization: Bearer plz_staff_...
 *
 * "Abmelden" in the staff app: ends the session of the token that is sent,
 * and only that one. Other tablets of the same person keep working. The
 * device stays in the list with its name and permission set, so it can be
 * paired again; from now on it gets no push notifications.
 *
 * 200 `{ ok: true }`: the session is over. Also when it was over already
 *      (ended before, expired, device locked), so the app can repeat the call.
 * 401: no staff-app token, or one the server does not know.
 *
 * A locked device and a device of a paused restaurant can still sign out.
 */
export async function DELETE(request: Request) {
  const authHeader = request.headers.get("authorization");
  const token = authHeader?.replace(/^Bearer\s+/i, "").trim();

  if (!token?.startsWith(STAFF_TOKEN_PREFIX) || token.length > 256) {
    return Response.json({ error: "Die Sitzung dieses Geräts ist nicht mehr gültig.", code: "UNAUTHENTICATED" }, { status: 401 });
  }

  const [row] = await db
    .select({
      tokenId: oauthTokens.id,
      revokedAt: oauthTokens.revokedAt,
      userId: oauthTokens.userId,
      deviceId: staffDevices.id,
      deviceName: staffDevices.name,
      deviceModel: staffDevices.model,
      restaurantId: staffDevices.restaurantId,
    })
    .from(oauthTokens)
    .innerJoin(staffDevices, eq(staffDevices.id, oauthTokens.deviceId))
    .where(
      and(
        eq(oauthTokens.accessToken, hashToken(token)),
        eq(oauthTokens.clientId, STAFF_APP_CLIENT_ID),
      ),
    )
    .limit(1);
  if (!row) {
    return Response.json({ error: "Die Sitzung dieses Geräts ist abgelaufen.", code: "UNAUTHENTICATED" }, { status: 401 });
  }

  // Who is signing out, for the audit entry: the device, while its session
  // still resolves. Read before the session ends. Any permission will do: a
  // device that was cut down to the day plan signs out like any other.
  const ctx = row.revokedAt ? null : await authorize(ANY_DEVICE_PERMISSION);

  const [ended] = await db
    .update(oauthTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(oauthTokens.id, row.tokenId), isNull(oauthTokens.revokedAt)))
    .returning({ id: oauthTokens.id });

  if (ended) {
    const entity = {
      type: "device",
      id: row.deviceId,
      label: row.deviceName || row.deviceModel || "Gerät",
    };
    const summary = `Gerät in der App abgemeldet: ${entity.label}`;
    if (ctx && !(ctx instanceof Response) && ctx.device?.id === row.deviceId) {
      await recordEvent(ctx, {
        action: "device.sessions.revoked",
        entity,
        summary,
        reauthorize: { deviceId: row.deviceId },
      });
    } else {
      // The device could not be resolved as an actor (locked, restaurant
      // paused, person removed): record the sign-out under the restaurant.
      const [restaurant] = await db
        .select({ orgId: restaurants.orgId })
        .from(restaurants)
        .where(eq(restaurants.id, row.restaurantId))
        .limit(1);
      await recordEvent(
        { system: "system" },
        {
          action: "device.sessions.revoked",
          restaurantId: row.restaurantId,
          organisationId: restaurant?.orgId ?? null,
          entity,
          summary,
          reauthorize: { deviceId: row.deviceId },
        },
      );
    }
  }

  return Response.json({ ok: true });
}
