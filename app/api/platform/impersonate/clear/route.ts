import { authorize } from "@/lib/permissions/authorize";
import { recordAccessEvent } from "@/lib/permissions/audit";
import { clearPlatformEntry, readSelection } from "@/lib/permissions/selection";

/**
 * POST /api/platform/impersonate/clear
 * Leave the restaurant that was entered from the platform area. The active
 * restaurant falls back to the caller's own default.
 */
export async function POST() {
  const ctx = await authorize([
    "platform.impersonate",
    "platform.support.enter",
    "org.restaurants.enter",
  ]);
  if (ctx instanceof Response) return ctx;

  const { entry } = await readSelection(ctx.user.id);
  await clearPlatformEntry();
  if (entry) {
    recordAccessEvent({
      action: "platform.leave",
      actorUserId: ctx.user.id,
      restaurantId: entry.restaurantId,
      detail: { mode: entry.mode },
    });
  }
  return Response.json({ ok: true });
}
