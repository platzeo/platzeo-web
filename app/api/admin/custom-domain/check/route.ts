import { apiError } from "@/lib/api-errors";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { checkCustomDomain, customDomainAnswer } from "@/lib/custom-domain";
import { authorize } from "@/lib/permissions/authorize";

/** POST /api/admin/custom-domain/check: looks at the DNS entry now. */
export async function POST() {
  const ctx = await authorize("settings.booking_page");
  if (ctx instanceof Response) return ctx;
  const limited = await rateLimitDb(`custom-domain:${ctx.restaurantId}`, 20, 10 * 60_000);
  if (!limited.ok) return apiError("RATE_LIMITED");
  await checkCustomDomain(ctx.restaurantId);
  return Response.json(await customDomainAnswer(ctx.restaurantId));
}
