import { type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { apiError, readJson, validationError } from "@/lib/api-errors";
import { db } from "@/lib/db";
import { organisations } from "@/lib/db/schema";
import { diff, recordEvent } from "@/lib/events";
import { authorize, type RestaurantContext } from "@/lib/permissions/authorize";
import { checkSender, defaultSender, type SmsSettings } from "@/lib/sms/rules";
import { loadSmsSettings, saveSmsSettings } from "@/lib/sms/settings";
import { senderNumber, smsConfigured } from "@/lib/sms/seven";

async function answer(ctx: RestaurantContext, settings: SmsSettings) {
  const [org] = ctx.organisationId
    ? await db.select({ credits: organisations.smsCredits }).from(organisations).where(eq(organisations.id, ctx.organisationId)).limit(1)
    : [];
  return Response.json({
    available: true,
    settings,
    defaultSender: defaultSender(ctx.restaurant.name),
    /** Platzeo has a number restaurants can send from. */
    numberAvailable: !!senderNumber(),
    credits: org?.credits ?? 0,
  });
}

/**
 * GET /api/admin/settings/sms: which messages to guests also go out as a
 * text. `{ available: false }` where Platzeo sends none.
 */
export async function GET() {
  const ctx = await authorize("settings.read");
  if (ctx instanceof Response) return ctx;
  if (!smsConfigured()) return Response.json({ available: false });
  return answer(ctx, await loadSmsSettings(ctx.restaurantId));
}

/** PUT `{ confirmation, reminder, changes, sender, fromNumber }`; fields that are left out stay as they are. */
export async function PUT(request: NextRequest) {
  const ctx = await authorize("settings.profile");
  if (ctx instanceof Response) return ctx;
  if (!smsConfigured()) return apiError("NOT_FOUND");
  const body = await readJson(request);
  if (body instanceof Response) return body;

  const errors: Record<string, string> = {};
  const next = await db.transaction(async (tx) => {
    const before = await loadSmsSettings(ctx.restaurantId, tx);
    const after = { ...before };
    for (const key of ["confirmation", "reminder", "changes", "fromNumber"] as const) {
      if (body[key] === undefined) continue;
      if (typeof body[key] === "boolean") after[key] = body[key];
      else errors[key] = "Bitte wählen Sie Ja oder Nein.";
    }
    if (body.sender !== undefined) {
      const checked = checkSender(typeof body.sender === "string" ? body.sender : "", ctx.restaurant.name);
      if ("problem" in checked) errors.sender = checked.problem;
      else after.sender = checked.sender;
    }
    if (Object.keys(errors).length > 0) return null;

    const named = (s: SmsSettings) => ({
      smsConfirmation: s.confirmation,
      smsReminder: s.reminder,
      smsChanges: s.changes,
      smsSender: s.sender || defaultSender(ctx.restaurant.name),
      smsFromNumber: s.fromNumber,
    });
    const changes = diff(named(before), named(after), ["smsConfirmation", "smsReminder", "smsChanges", "smsSender", "smsFromNumber"]);
    if (changes.length > 0) {
      await saveSmsSettings(tx, ctx.restaurantId, after);
      await recordEvent(ctx, { action: "settings.sms.updated", changes }, tx);
    }
    return after;
  });
  return next ? answer(ctx, next) : validationError(errors);
}
