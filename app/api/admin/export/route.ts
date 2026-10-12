import { type NextRequest } from "next/server";
import { asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { organisations, restaurants } from "@/lib/db/schema";
import { apiError } from "@/lib/api-errors";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { todayStr } from "@/lib/dates";
import { recordEvent } from "@/lib/events";
import { exportZipName, loadRestaurantExport, restaurantExportFiles } from "@/lib/export/restaurant-export";
import { accountPermissions } from "@/lib/permissions/access";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { buildZip, type ZipEntry } from "@/lib/zip";

/** Five exports per person and hour: enough to retry, too few to scrape. */
const LIMIT = 5;
const WINDOW_MS = 60 * 60 * 1000;

/**
 * GET /api/admin/export                     the active restaurant
 * GET /api/admin/export?scope=organisation  every restaurant of its organisation
 *
 * All data of a restaurant as one ZIP for its owner (S3PR-05, AGB § 15):
 * settings, tables, shifts, reservations, guests, loyalty cards and their
 * transactions, events and sign-ups, activities and bookings, as JSON plus
 * reservations and guests as CSV (lib/export/restaurant-export.ts). No
 * secrets. Needs `settings.export`, which only the restaurant owner and the
 * organisation owner hold. The organisation scope is for an organisation
 * owner of the restaurant's organisation; it adds one folder per
 * restaurant (archived ones too) and organisation.json.
 *
 * Rate-limited (429 RATE_LIMITED) and written to each exported restaurant's
 * activity log: who, when, which scope. Never the data itself.
 */
export async function GET(request: NextRequest) {
  const ctx = await authorize("settings.export");
  if (ctx instanceof Response) return ctx;

  const scope = request.nextUrl.searchParams.get("scope") ?? "restaurant";
  if (scope !== "restaurant" && scope !== "organisation") {
    return apiError("INVALID_PARAMETER", {
      error: "Diesen Umfang gibt es nicht. Möglich sind restaurant und organisation.",
    });
  }
  // The whole organisation: only for its owner, decided by permission.
  const orgId = ctx.organisationId;
  if (scope === "organisation") {
    const ownsOrganisation =
      !!orgId && ctx.user.orgId === orgId && accountPermissions(ctx.user).has("org.restaurants.read");
    if (!ownsOrganisation) {
      return Response.json(
        { error: "Die ganze Organisation kann nur ihre Inhaberin oder ihr Inhaber exportieren.", code: "FORBIDDEN" },
        { status: 403 },
      );
    }
  }

  const limited = await rateLimitDb(`export:${ctx.user.id}`, LIMIT, WINDOW_MS);
  if (!limited.ok) {
    return Response.json(
      {
        error: "Sie haben in der letzten Stunde schon mehrere Exporte heruntergeladen. Bitte versuchen Sie es später erneut.",
        code: "RATE_LIMITED",
      },
      { status: 429, headers: { "Retry-After": String(limited.retryAfter) } },
    );
  }

  const ids =
    scope === "organisation" && orgId
      ? (
          await db
            .select({ id: restaurants.id })
            .from(restaurants)
            .where(eq(restaurants.orgId, orgId))
            .orderBy(asc(restaurants.createdAt))
        ).map((r) => r.id)
      : [ctx.restaurantId];

  const exportedAt = new Date();
  const files: ZipEntry[] = [];
  const done: { id: string; name: string; slug: string }[] = [];
  for (const id of ids) {
    const data = await loadRestaurantExport(id);
    if (!data) continue;
    files.push(...restaurantExportFiles(data, exportedAt, scope === "organisation" ? data.restaurant.slug : ""));
    done.push({ id, name: data.restaurant.name, slug: data.restaurant.slug });
  }
  if (done.length === 0) return notFound("Restaurant nicht gefunden");

  if (scope === "organisation" && orgId) {
    const [org] = await db.select().from(organisations).where(eq(organisations.id, orgId)).limit(1);
    if (org) {
      files.unshift({
        name: "organisation.json",
        content: `${JSON.stringify(
          {
            exportiertAm: exportedAt.toISOString(),
            organisation: {
              id: org.id,
              name: org.name,
              billingEmail: org.billingEmail,
              plan: org.plan,
              billingStatus: org.billingStatus,
              trialEndsAt: org.trialEndsAt,
              currentPeriodEnd: org.currentPeriodEnd,
              foundingPartner: org.foundingPartner,
              addonLoyalty: org.addonLoyalty,
              packCredits: org.packCredits,
              createdAt: org.createdAt,
            },
            restaurants: done.map((r) => ({ id: r.id, name: r.name, ordner: r.slug })),
          },
          null,
          2,
        )}\n`,
      });
    }
  }

  // Who took the data out, and which. Never the data itself.
  for (const r of done) {
    await recordEvent(ctx, {
      action: "settings.exported",
      restaurantId: r.id,
      organisationId: orgId,
      entity: { type: "restaurant", id: r.id, label: r.name },
      meta: { scope },
    });
  }

  const zip = buildZip(files, exportedAt);
  const name =
    scope === "organisation"
      ? exportZipName(`organisation-${done.length}-restaurants`, todayStr())
      : exportZipName(done[0].slug, todayStr());
  return new Response(new Uint8Array(zip), {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Content-Length": String(zip.length),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
