import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { restaurantNotificationSettings } from "@/lib/db/schema";
import { authorize } from "@/lib/permissions/authorize";
import { readJson, validationError } from "@/lib/api-errors";
import { diff, recordEvent } from "@/lib/events";
import { MAX_NOTIFICATION_RECIPIENTS, type NotificationSettings } from "@/lib/events/mail/kinds";
import { loadNotificationSettings, parseSettingsInput, resolveRecipients } from "@/lib/events/mail/settings";

/**
 * Which mails the restaurant gets about what guests do online, and where
 * they go (lib/events/mail). A restaurant without a row has the defaults.
 */

const FIELDS = ["recipients", "newRequest", "newReservation", "guestCancellation", "eventSignup", "activityBooking"] as const;

async function answer(restaurantId: string, settings: NotificationSettings) {
  // Where the mails go when no address is chosen, so the form can say it.
  const fallback = await resolveRecipients(restaurantId, { recipients: [] });
  return {
    settings,
    maxRecipients: MAX_NOTIFICATION_RECIPIENTS,
    fallback: { source: fallback.source, addresses: fallback.addresses },
  };
}

/** GET /api/admin/settings/notifications */
export async function GET() {
  const ctx = await authorize("settings.read");
  if (ctx instanceof Response) return ctx;
  return Response.json(await answer(ctx.restaurantId, await loadNotificationSettings(ctx.restaurantId)));
}

/** PUT /api/admin/settings/notifications - fields that are left out stay as they are */
export async function PUT(request: NextRequest) {
  const ctx = await authorize("settings.profile");
  if (ctx instanceof Response) return ctx;

  const body = await readJson(request);
  if (body instanceof Response) return body;

  const before = await loadNotificationSettings(ctx.restaurantId);
  const parsed = parseSettingsInput(body, before);
  if (!parsed.ok) return validationError(parsed.errors);
  const next = parsed.settings;

  const changes = diff(
    { ...before, recipients: before.recipients.join(", ") },
    { ...next, recipients: next.recipients.join(", ") },
    FIELDS,
  );
  if (changes.length > 0) {
    await db.transaction(async (tx) => {
      const values = {
        recipients: next.recipients,
        newRequest: next.newRequest,
        newReservation: next.newReservation,
        guestCancellation: next.guestCancellation,
        eventSignup: next.eventSignup,
        activityBooking: next.activityBooking,
        updatedAt: new Date(),
      };
      await tx
        .insert(restaurantNotificationSettings)
        .values({ restaurantId: ctx.restaurantId, ...values })
        .onConflictDoUpdate({ target: restaurantNotificationSettings.restaurantId, set: values });
      await recordEvent(ctx, { action: "settings.notifications.updated", changes }, tx);
    });
  }

  return Response.json(await answer(ctx.restaurantId, next));
}
