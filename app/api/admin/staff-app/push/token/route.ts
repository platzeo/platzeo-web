import { z } from "zod";
import { authorize, forbidden } from "@/lib/permissions/authorize";
import { zodFieldErrors } from "@/lib/validations";
import {
  PUSH_PLATFORMS,
  deletePushToken,
  hasPushToken,
  registerPushToken,
} from "@/lib/events/push/tokens";
import { chooseTransport } from "@/lib/events/push/transport";

/**
 * The push token of the calling staff-app device.
 * Header: Authorization: Bearer plz_staff_...
 *
 *   GET     is a token registered, and can this device be notified at all?
 *   PUT     { token, platform?, appVersion? }  register or refresh
 *   DELETE  forget the token (sign-out, notifications switched off)
 *
 * Only a paired device may call this; a browser session gets 403. The token
 * belongs to the device: registering again replaces it, and it is removed
 * when the device is locked or removed or its person leaves the team.
 */
async function device() {
  // Every member of a restaurant holds settings.read, on a device too; what
  // matters here is that the caller IS a device.
  const ctx = await authorize("settings.read");
  if (ctx instanceof Response) return ctx;
  if (!ctx.device) return forbidden();
  return { ctx, deviceId: ctx.device.id };
}

const putSchema = z.object({
  token: z
    .string()
    .trim()
    .min(20, "Token zu kurz")
    .max(4096, "Token zu lang")
    .regex(/^\S+$/, "Token darf keine Leerzeichen enthalten"),
  platform: z.enum(PUSH_PLATFORMS).optional(),
  appVersion: z.string().trim().max(20).optional(),
});

export async function GET() {
  const caller = await device();
  if (caller instanceof Response) return caller;
  const state = await hasPushToken(caller.deviceId);
  return Response.json(
    {
      registered: state.registered,
      updatedAt: state.updatedAt?.toISOString() ?? null,
      // Notifications are about reservations: without the permission to read
      // them the device is never notified, whatever its preferences say.
      canReceive: caller.ctx.can("reservations.read"),
      // false: the server has no push credentials yet; nothing is sent.
      serverConfigured: chooseTransport() !== "off",
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function PUT(request: Request) {
  const caller = await device();
  if (caller instanceof Response) return caller;

  const parsed = putSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 },
    );
  }
  await registerPushToken({
    deviceId: caller.deviceId,
    restaurantId: caller.ctx.restaurantId,
    token: parsed.data.token,
    platform: parsed.data.platform ?? "android",
    appVersion: parsed.data.appVersion ?? "",
  });
  return Response.json({ registered: true, canReceive: caller.ctx.can("reservations.read") });
}

export async function DELETE() {
  const caller = await device();
  if (caller instanceof Response) return caller;
  await deletePushToken(caller.deviceId);
  return Response.json({ registered: false });
}
