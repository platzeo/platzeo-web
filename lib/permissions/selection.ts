/**
 * The two cookies behind "which restaurant am I working in":
 *
 *  - `platzeo_restaurant`: the restaurant a person picked with the switcher
 *    (decision R3). It only states a wish; whether the person may open that
 *    restaurant is checked against the database on every request.
 *  - `platzeo_entry`: proof that a platform admin or support account entered
 *    a restaurant. Signed, bound to the account and the restaurant, and
 *    short-lived, so a forgotten browser tab does not stay inside a tenant.
 *
 * Both are httpOnly. Neither grants anything by itself.
 */
import { createHmac, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";
import type { ActiveSelection, PlatformEntry } from "./access";
import { isUuid } from "./access";

export const ACTIVE_RESTAURANT_COOKIE = "platzeo_restaurant";
export const PLATFORM_ENTRY_COOKIE = "platzeo_entry";
/** Cookie of the old, unvalidated impersonation. Only ever deleted now. */
export const LEGACY_OVERRIDE_COOKIE = "platform_restaurant_override";

/** How long a platform entry lasts before the admin has to enter again. */
export const PLATFORM_ENTRY_TTL_MS = 4 * 60 * 60 * 1000;
const ACTIVE_RESTAURANT_MAX_AGE_S = 180 * 24 * 60 * 60;

const isProduction = process.env.NODE_ENV === "production";

function cookieBase() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: isProduction,
    path: "/",
    // Same reach as the session cookie.
    domain: isProduction ? ".platzeo.de" : undefined,
  };
}

function secret(): string | null {
  return process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || null;
}

function sign(payload: string): string | null {
  const key = secret();
  if (!key) return null;
  return createHmac("sha256", key).update(`platzeo-entry:${payload}`).digest("base64url");
}

/** Pure: build the signed entry value. Exported for tests. */
export function encodePlatformEntry(
  userId: string,
  entry: PlatformEntry,
): string | null {
  const payload = Buffer.from(
    JSON.stringify({ u: userId, r: entry.restaurantId, m: entry.mode, e: entry.expiresAt.getTime() }),
  ).toString("base64url");
  const mac = sign(payload);
  return mac ? `${payload}.${mac}` : null;
}

/** Pure: check signature, owner and expiry of an entry value. */
export function decodePlatformEntry(
  value: string | undefined | null,
  userId: string,
  now: number = Date.now(),
): PlatformEntry | null {
  if (!value) return null;
  const dot = value.indexOf(".");
  if (dot < 1) return null;
  const payload = value.slice(0, dot);
  const mac = value.slice(dot + 1);
  const expected = sign(payload);
  if (!expected) return null;
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      u?: unknown;
      r?: unknown;
      m?: unknown;
      e?: unknown;
    };
    if (data.u !== userId) return null;
    if (!isUuid(data.r)) return null;
    if (data.m !== "admin" && data.m !== "support") return null;
    if (typeof data.e !== "number" || data.e <= now) return null;
    return { restaurantId: data.r, mode: data.m, expiresAt: new Date(data.e) };
  } catch {
    return null;
  }
}

/** Pure: the restaurant a selection cookie names for this user, if any. */
export function decodeSelection(value: string | undefined | null, userId: string): string | null {
  if (!value) return null;
  const [owner, restaurantId, ...rest] = value.split(".");
  // A cookie left behind by another account on the same browser is ignored.
  if (rest.length > 0 || owner !== userId || !isUuid(restaurantId)) return null;
  return restaurantId;
}

/** Read both cookies for a signed-in user. */
export async function readSelection(userId: string): Promise<ActiveSelection> {
  const store = await cookies();
  const entry = decodePlatformEntry(store.get(PLATFORM_ENTRY_COOKIE)?.value, userId);
  const selected = decodeSelection(store.get(ACTIVE_RESTAURANT_COOKIE)?.value, userId);
  return { selectedRestaurantId: selected, entry };
}

/** Remember the restaurant a person switched to. */
export async function writeSelection(userId: string, restaurantId: string): Promise<void> {
  const store = await cookies();
  store.set(ACTIVE_RESTAURANT_COOKIE, `${userId}.${restaurantId}`, {
    ...cookieBase(),
    maxAge: ACTIVE_RESTAURANT_MAX_AGE_S,
  });
}

/** Start a platform entry and make that restaurant the active one. */
export async function writePlatformEntry(
  userId: string,
  restaurantId: string,
  mode: "admin" | "support",
): Promise<PlatformEntry | null> {
  const entry: PlatformEntry = {
    restaurantId,
    mode,
    expiresAt: new Date(Date.now() + PLATFORM_ENTRY_TTL_MS),
  };
  const value = encodePlatformEntry(userId, entry);
  if (!value) return null;
  const store = await cookies();
  store.set(PLATFORM_ENTRY_COOKIE, value, {
    ...cookieBase(),
    maxAge: Math.floor(PLATFORM_ENTRY_TTL_MS / 1000),
  });
  await writeSelection(userId, restaurantId);
  return entry;
}

/** End a platform entry; the active restaurant goes back to the default. */
export async function clearPlatformEntry(): Promise<void> {
  const store = await cookies();
  const base = cookieBase();
  for (const name of [PLATFORM_ENTRY_COOKIE, ACTIVE_RESTAURANT_COOKIE, LEGACY_OVERRIDE_COOKIE]) {
    store.delete({ name, path: base.path, domain: base.domain });
  }
}

/** Forget the chosen restaurant (sign-out, or the choice became invalid). */
export async function clearSelection(): Promise<void> {
  await clearPlatformEntry();
}
