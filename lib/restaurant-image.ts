// Which picture addresses one restaurant may use for its events and
// activities.
//
// `isOwnImagePath` (lib/own-image.ts) says "a file of this app". That let a
// restaurant save `/uploads/<another restaurant>/events/<file>.webp` and show
// somebody else's upload on its own page (S2CD-3). An upload has to lie in
// the restaurant's own folder; the pictures the app ships (`/photos/…`,
// `/logos/…`) stay open to everyone, as for logo and hero image.
//
// No database, no file system: pages and routes may both import this.

import { isOwnImagePath } from "@/lib/own-image";

/** True for a shipped picture or an upload of this restaurant. */
export function isRestaurantImagePath(value: unknown, restaurantId: string): value is string {
  if (!isOwnImagePath(value)) return false;
  if (!value.startsWith("/uploads/")) return true;
  return value.startsWith(`/uploads/${restaurantId}/`);
}

/** The address as a page of this restaurant may render it, else null. */
export function restaurantImagePath(value: unknown, restaurantId: string): string | null {
  return isRestaurantImagePath(value, restaurantId) ? value : null;
}

/**
 * True when a write may store `value` as the picture of an event or an
 * activity: empty, a picture of this restaurant, or exactly what the row
 * holds already. The last case keeps the form working for a row that was
 * saved with another address before this rule: saving it again unchanged is
 * not refused, the public page simply shows no picture for it.
 */
export function mayStorePicture(
  value: string | null | undefined,
  restaurantId: string,
  stored: string | null = null,
): boolean {
  const next = (value ?? "").trim();
  if (next === "" || next === (stored ?? "")) return true;
  return isRestaurantImagePath(next, restaurantId);
}
