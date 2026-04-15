import { db } from "@/lib/db";
import { staffDevices, oauthTokens } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";

/**
 * PATCH /api/admin/staff-app/devices/[id]
 * Body: { locked?: boolean, reason?: string, name?: string }
 * - Toggling locked revokes all active sessions for the device when locking.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const [currentUser, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  if (!["platform_admin", "org_owner", "restaurant_owner", "restaurant_manager"].includes(currentUser.role)) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
  const body = await request.json();

  const [device] = await db
    .select()
    .from(staffDevices)
    .where(and(eq(staffDevices.id, id), eq(staffDevices.restaurantId, restaurantId)))
    .limit(1);

  if (!device) {
    return Response.json({ error: "Device not found" }, { status: 404 });
  }

  const update: Record<string, unknown> = {};

  if (typeof body.name === "string") {
    update.name = body.name.slice(0, 100);
  }

  if (typeof body.locked === "boolean") {
    if (body.locked) {
      update.lockedAt = new Date();
      update.lockedBy = currentUser.id;
      update.lockedReason = typeof body.reason === "string" ? body.reason.slice(0, 500) : null;

      await db
        .update(oauthTokens)
        .set({ revokedAt: new Date() })
        .where(eq(oauthTokens.deviceId, device.id));
    } else {
      update.lockedAt = null;
      update.lockedBy = null;
      update.lockedReason = null;
    }
  }

  if (Object.keys(update).length === 0) {
    return Response.json({ error: "No changes" }, { status: 400 });
  }

  const [updated] = await db
    .update(staffDevices)
    .set(update)
    .where(eq(staffDevices.id, device.id))
    .returning();

  return Response.json({ device: updated });
}

/**
 * DELETE /api/admin/staff-app/devices/[id]
 * Removes the device and revokes all its sessions.
 */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const [currentUser, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  if (!["platform_admin", "org_owner", "restaurant_owner", "restaurant_manager"].includes(currentUser.role)) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;

  const [device] = await db
    .select()
    .from(staffDevices)
    .where(and(eq(staffDevices.id, id), eq(staffDevices.restaurantId, restaurantId)))
    .limit(1);

  if (!device) {
    return Response.json({ error: "Device not found" }, { status: 404 });
  }

  await db
    .update(oauthTokens)
    .set({ revokedAt: new Date() })
    .where(eq(oauthTokens.deviceId, device.id));

  await db.delete(staffDevices).where(eq(staffDevices.id, device.id));

  return Response.json({ success: true });
}
