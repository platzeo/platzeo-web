import { type NextRequest } from "next/server";
import { apiError, readJson, validationError } from "@/lib/api-errors";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { customDomainAnswer, removeCustomDomain, setCustomDomain } from "@/lib/custom-domain";
import { parseDomainName } from "@/lib/custom-domain/name";
import { authorize } from "@/lib/permissions/authorize";

/** The restaurant's own name for its booking page (lib/custom-domain). */

/** GET /api/admin/custom-domain */
export async function GET() {
  const ctx = await authorize("settings.read");
  if (ctx instanceof Response) return ctx;
  return Response.json(await customDomainAnswer(ctx.restaurantId));
}

/** PUT /api/admin/custom-domain `{ "name": "reservierung.alte-muehle.de" }` */
export async function PUT(request: NextRequest) {
  const ctx = await authorize("settings.booking_page");
  if (ctx instanceof Response) return ctx;
  const body = await readJson(request);
  if (body instanceof Response) return body;

  const parsed = parseDomainName(body.name);
  if (!parsed.ok && parsed.code === "RESERVED") {
    const error = "Namen unter platzeo.de vergibt Platzeo. Bitte geben Sie einen Namen Ihrer eigenen Domain ein.";
    return apiError("DOMAIN_RESERVED", { error, errors: { name: error } });
  }
  if (!parsed.ok) return validationError({ name: "Bitte geben Sie einen Namen wie reservierung.ihr-restaurant.de ein." });

  const limited = await rateLimitDb(`custom-domain:${ctx.restaurantId}`, 20, 10 * 60_000);
  if (!limited.ok) return apiError("RATE_LIMITED");

  const result = await setCustomDomain(ctx, ctx.restaurantId, parsed.name);
  if (result === "taken") {
    const error = 
      "Diesen Namen verwendet schon ein anderes Restaurant. Ist es eines von Ihnen, entfernen Sie den Namen zuerst dort. Sonst schreiben Sie bitte an support@platzeo.de.";
    return apiError("DOMAIN_TAKEN", { error, errors: { name: error } });
  }
  if (result === "still_pointing") {
    const error =
      "Dieser Name gehörte zuletzt zu einem anderen Restaurant. Bitte löschen Sie zuerst seinen DNS-Eintrag und den mit www davor, tragen Sie den Namen hier ein und legen Sie den Eintrag danach neu an.";
    return apiError("DOMAIN_TAKEN", { error, errors: { name: error } });
  }
  return Response.json(await customDomainAnswer(ctx.restaurantId));
}

/** DELETE /api/admin/custom-domain */
export async function DELETE() {
  const ctx = await authorize("settings.booking_page");
  if (ctx instanceof Response) return ctx;
  await removeCustomDomain(ctx, ctx.restaurantId);
  return Response.json(await customDomainAnswer(ctx.restaurantId));
}
