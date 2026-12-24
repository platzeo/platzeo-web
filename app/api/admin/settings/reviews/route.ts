import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { readJson, validationError } from "@/lib/api-errors";
import { diff, recordEvent } from "@/lib/events";
import { authorize } from "@/lib/permissions/authorize";
import { loadReviewSettings, saveReviewSettings } from "@/lib/reviews";
import { REVIEW_SEND_AT, isReviewSendAt, reviewUrl, type ReviewSettings } from "@/lib/reviews/rules";

/** GET /api/admin/settings/reviews → `{ enabled, url, sendAt }`: the mail that asks for a review (lib/reviews). */
export async function GET() {
  const ctx = await authorize("settings.read");
  if (ctx instanceof Response) return ctx;
  return Response.json(await loadReviewSettings(ctx.restaurantId));
}

/** PUT, the same shape; fields that are left out stay as they are. */
export async function PUT(request: NextRequest) {
  const ctx = await authorize("settings.profile");
  if (ctx instanceof Response) return ctx;
  const body = await readJson(request);
  if (body instanceof Response) return body;

  const errors: Record<string, string> = {};
  const next = await db.transaction(async (tx) => {
    const before = await loadReviewSettings(ctx.restaurantId, tx);
    const after: ReviewSettings = { ...before };
    if (body.enabled !== undefined) {
      if (typeof body.enabled === "boolean") after.enabled = body.enabled;
      else errors.enabled = "Bitte wählen Sie Ja oder Nein.";
    }
    if (body.sendAt !== undefined) {
      if (isReviewSendAt(body.sendAt)) after.sendAt = body.sendAt;
      else errors.sendAt = "Bitte wählen Sie eine der Möglichkeiten.";
    }
    if (body.url !== undefined) {
      const typed = typeof body.url === "string" ? body.url.trim() : "";
      const url = typed && reviewUrl(typed);
      if (url === null || typeof body.url !== "string") {
        errors.url = "Bitte geben Sie die vollständige Adresse ein, zum Beispiel https://g.page/r/…/review.";
      } else after.url = url;
    }
    if (after.enabled && !after.url && !errors.url) errors.url = "Bitte geben Sie die Adresse Ihrer Bewertungsseite ein.";
    if (Object.keys(errors).length > 0) return null;

    const named = (s: ReviewSettings) => ({ reviewsEnabled: s.enabled, reviewsUrl: s.url, reviewsSendAt: REVIEW_SEND_AT[s.sendAt] });
    const changes = diff(named(before), named(after), ["reviewsEnabled", "reviewsUrl", "reviewsSendAt"]);
    if (changes.length > 0) {
      await saveReviewSettings(tx, ctx.restaurantId, after);
      await recordEvent(ctx, { action: "settings.reviews.updated", changes }, tx);
    }
    return after;
  });
  return next ? Response.json(next) : validationError(errors);
}
