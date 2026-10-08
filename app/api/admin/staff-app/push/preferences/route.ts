import { z } from "zod";
import { authorize, forbidden } from "@/lib/permissions/authorize";
import { zodFieldErrors } from "@/lib/validations";
import { getPushPreferences, setPushPreferences } from "@/lib/events/push/tokens";

/**
 * Notification preferences of the calling staff-app device.
 * Header: Authorization: Bearer plz_staff_...
 *
 *   GET    { preferences }
 *   PATCH  any of { newReservation, cancellation, guestArrival,
 *                   quietOutsideOpeningHours }, each a boolean
 *
 * They belong to the device, not to the person: the tablet at the door and
 * the phone in a pocket want different things. They survive a token refresh.
 */
async function device() {
  const ctx = await authorize("settings.read");
  if (ctx instanceof Response) return ctx;
  if (!ctx.device) return forbidden();
  return { ctx, deviceId: ctx.device.id };
}

const patchSchema = z
  .object({
    newReservation: z.boolean().optional(),
    cancellation: z.boolean().optional(),
    guestArrival: z.boolean().optional(),
    quietOutsideOpeningHours: z.boolean().optional(),
  })
  .strict();

export async function GET() {
  const caller = await device();
  if (caller instanceof Response) return caller;
  return Response.json(
    { preferences: await getPushPreferences(caller.deviceId) },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function PATCH(request: Request) {
  const caller = await device();
  if (caller instanceof Response) return caller;

  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 },
    );
  }
  return Response.json({ preferences: await setPushPreferences(caller.deviceId, parsed.data) });
}
