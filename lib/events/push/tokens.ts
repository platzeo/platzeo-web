/**
 * Push tokens and per-device preferences of the staff app.
 *
 * A token is bound to one paired device. Registering again replaces it. It
 * is removed when the device is locked or removed and when its person leaves
 * the team; the callers of those changes use the helpers below. The drain
 * checks permissions again when it sends, so a token that outlived its
 * rights by a moment still gets nothing.
 */
import { and, eq, inArray, ne } from "drizzle-orm";
import { db, type Database } from "@/lib/db";
import { staffDevices, staffPushPreferences, staffPushTokens } from "@/lib/db/schema";

type Conn = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

export type PushPreferences = {
  newReservation: boolean;
  cancellation: boolean;
  guestArrival: boolean;
  /** No notifications outside the restaurant's opening hours. */
  quietOutsideOpeningHours: boolean;
};

export const DEFAULT_PUSH_PREFERENCES: PushPreferences = {
  newReservation: true,
  cancellation: true,
  guestArrival: true,
  quietOutsideOpeningHours: false,
};

export const PUSH_PREFERENCE_KEYS = Object.keys(DEFAULT_PUSH_PREFERENCES) as (keyof PushPreferences)[];

export const PUSH_PLATFORMS = ["android", "ios"] as const;

/** Store the token of a device, replacing the one it had. */
export async function registerPushToken(input: {
  deviceId: string;
  restaurantId: string;
  token: string;
  platform: string;
  appVersion: string;
}): Promise<void> {
  await db.transaction(async (tx) => {
    // A token names one app install. If another device row holds it (the app
    // was paired again under a new device), that row loses it.
    await tx
      .delete(staffPushTokens)
      .where(and(eq(staffPushTokens.token, input.token), ne(staffPushTokens.deviceId, input.deviceId)));
    await tx
      .insert(staffPushTokens)
      .values(input)
      .onConflictDoUpdate({
        target: staffPushTokens.deviceId,
        set: {
          token: input.token,
          restaurantId: input.restaurantId,
          platform: input.platform,
          appVersion: input.appVersion,
          updatedAt: new Date(),
        },
      });
  });
}

export async function deletePushToken(deviceId: string, conn: Conn = db): Promise<boolean> {
  const rows = await conn
    .delete(staffPushTokens)
    .where(eq(staffPushTokens.deviceId, deviceId))
    .returning({ id: staffPushTokens.id });
  return rows.length > 0;
}

/** Locked or removed devices. */
export async function removePushTokensOfDevices(deviceIds: readonly string[], conn: Conn = db): Promise<void> {
  if (deviceIds.length === 0) return;
  await conn.delete(staffPushTokens).where(inArray(staffPushTokens.deviceId, [...deviceIds]));
}

/** A person left a restaurant: their devices there stop being notified. */
export async function removePushTokensOfMember(
  restaurantId: string,
  userId: string,
  conn: Conn = db,
): Promise<void> {
  const devices = conn
    .select({ id: staffDevices.id })
    .from(staffDevices)
    .where(and(eq(staffDevices.restaurantId, restaurantId), eq(staffDevices.userId, userId)));
  await conn.delete(staffPushTokens).where(inArray(staffPushTokens.deviceId, devices));
}

export async function hasPushToken(deviceId: string): Promise<{ registered: boolean; updatedAt: Date | null }> {
  const [row] = await db
    .select({ updatedAt: staffPushTokens.updatedAt })
    .from(staffPushTokens)
    .where(eq(staffPushTokens.deviceId, deviceId))
    .limit(1);
  return { registered: !!row, updatedAt: row?.updatedAt ?? null };
}

export function preferencesOfRow(
  row:
    | {
        newReservation: boolean | null;
        cancellation: boolean | null;
        guestArrival: boolean | null;
        quietOutsideHours: boolean | null;
      }
    | null
    | undefined,
): PushPreferences {
  return {
    newReservation: row?.newReservation ?? DEFAULT_PUSH_PREFERENCES.newReservation,
    cancellation: row?.cancellation ?? DEFAULT_PUSH_PREFERENCES.cancellation,
    guestArrival: row?.guestArrival ?? DEFAULT_PUSH_PREFERENCES.guestArrival,
    quietOutsideOpeningHours: row?.quietOutsideHours ?? DEFAULT_PUSH_PREFERENCES.quietOutsideOpeningHours,
  };
}

export async function getPushPreferences(deviceId: string): Promise<PushPreferences> {
  const [row] = await db
    .select()
    .from(staffPushPreferences)
    .where(eq(staffPushPreferences.deviceId, deviceId))
    .limit(1);
  return preferencesOfRow(row);
}

export async function setPushPreferences(
  deviceId: string,
  patch: Partial<PushPreferences>,
): Promise<PushPreferences> {
  const next = { ...(await getPushPreferences(deviceId)), ...patch };
  const values = {
    newReservation: next.newReservation,
    cancellation: next.cancellation,
    guestArrival: next.guestArrival,
    quietOutsideHours: next.quietOutsideOpeningHours,
    updatedAt: new Date(),
  };
  await db
    .insert(staffPushPreferences)
    .values({ deviceId, ...values })
    .onConflictDoUpdate({ target: staffPushPreferences.deviceId, set: values });
  return next;
}
