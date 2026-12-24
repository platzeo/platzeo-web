import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { readJson, validationError } from "@/lib/api-errors";
import { recordEvent } from "@/lib/events";
import { OWN_TEXT_LANGS, OWN_TEXT_MAILS } from "@/lib/events/mail/guest-texts/rules";
import { loadOwnTexts, saveOwnTexts, type StoredOwnText } from "@/lib/events/mail/guest-texts/store";
import { authorize } from "@/lib/permissions/authorize";
import { readOwnText } from "./input";

/**
 * The restaurant's own texts in the mails to its guests.
 *
 * GET /api/admin/settings/guest-texts → `{ texts: [{ mail, lang, above, below }] }`
 */
export async function GET() {
  const ctx = await authorize("settings.read");
  if (ctx instanceof Response) return ctx;
  return Response.json({ texts: await loadOwnTexts(ctx.restaurantId) });
}

/**
 * PUT, the same shape: the texts in the body are stored, the others stay.
 * Both fields empty puts a mail back to the text Platzeo writes. The errors
 * are named `<mail>.<lang>.<above|below>`.
 */
export async function PUT(request: NextRequest) {
  const ctx = await authorize("settings.profile");
  if (ctx instanceof Response) return ctx;
  const body = await readJson(request);
  if (body instanceof Response) return body;

  const texts: StoredOwnText[] = [];
  const errors: Record<string, string> = {};
  if (!Array.isArray(body.texts) || body.texts.length > 8) return validationError({ texts: "Bitte geben Sie die Texte als Liste an." });
  for (const value of body.texts as unknown[]) {
    const read = readOwnText(value);
    if ("text" in read) texts.push(read.text);
    else {
      const { mail, lang } = (value ?? {}) as { mail?: unknown; lang?: unknown };
      for (const [field, message] of Object.entries(read.errors)) errors[`${mail}.${lang}.${field}`] = message;
    }
  }
  if (Object.keys(errors).length > 0) return validationError(errors);

  await db.transaction(async (tx) => {
    const before = await loadOwnTexts(ctx.restaurantId, tx);
    const changed = texts.filter((t) => {
      const old = before.find((b) => b.mail === t.mail && b.lang === t.lang);
      return (old?.above ?? "") !== t.above || (old?.below ?? "") !== t.below;
    });
    if (changed.length === 0) return;
    for (const text of changed) await saveOwnTexts(tx, ctx.restaurantId, text);
    const names = changed.map((t) => `${OWN_TEXT_MAILS[t.mail]} (${OWN_TEXT_LANGS[t.lang]})`);
    await recordEvent(ctx, { action: "settings.guest_texts.updated", summary: `Eigene Texte geändert: ${names.join(", ")}` }, tx);
  });
  return Response.json({ texts: await loadOwnTexts(ctx.restaurantId) });
}
