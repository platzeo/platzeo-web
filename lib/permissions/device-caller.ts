/**
 * Routes a paired staff-app device calls about itself: its session, its push
 * token, its notification preferences.
 *
 * They are not about any one permission. They used to ask for
 * `settings.read`, "which every member holds, on a device too", and that is
 * not so: a device can be cut down to the day plan (`reservations.read`,
 * `tables.read`). Such a device got reservation events on the stream but
 * could neither register for push nor delete its token (finding MA-20).
 * What these routes need is "a device that may do anything at all here".
 */
import { DEVICE_PERMISSIONS, RESTAURANT_PERMISSIONS, type RestaurantPermission } from "./catalogue";
import { authorize, forbidden, type RestaurantContext } from "./authorize";

/** Every permission a device can hold; authorize() takes it as "any of". */
export const ANY_DEVICE_PERMISSION: readonly RestaurantPermission[] = RESTAURANT_PERMISSIONS.filter((p) =>
  DEVICE_PERMISSIONS.has(p),
);

/**
 * The calling device, or the response that refuses the caller: 401 without a
 * valid device session, 403 for a browser session (these routes have nothing
 * for a person) and for a locked or archived restaurant.
 */
export async function callingDevice(): Promise<{ ctx: RestaurantContext; deviceId: string } | Response> {
  const ctx = await authorize(ANY_DEVICE_PERMISSION);
  if (ctx instanceof Response) return ctx;
  if (!ctx.device) return forbidden();
  return { ctx, deviceId: ctx.device.id };
}
