import { type NextRequest } from "next/server";
import { asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { organisations, restaurants } from "@/lib/db/schema";
import { apiError } from "@/lib/api-errors";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { todayStr } from "@/lib/dates";
import { recordEvent } from "@/lib/events";
import { exportZipName, loadRestaurantExport, restaurantExportFiles } from "@/lib/export/restaurant-export";
import { mcpCaller } from "@/lib/mcp/context";
import { accountPermissions, resolveActiveRestaurant } from "@/lib/permissions/access";
import { authorize, notFound, type RestaurantContext } from "@/lib/permissions/authorize";
import { sessionIdentity } from "@/lib/permissions/identity";
import { readSelection } from "@/lib/permissions/selection";
import { tenantGate, tenantLocked } from "@/lib/permissions/tenant";
import { smsConfigured } from "@/lib/sms/seven";
import { buildZip, type ZipEntry } from "@/lib/zip";

/** Five exports per person and hour: enough to retry, too few to scrape. */
const LIMIT = 5;
const WINDOW_MS = 60 * 60 * 1000;

/**
 * A restaurant the platform locked answers every call with 403
 * TENANT_LOCKED, the export too. Its data is still its owners' (S3B2-03):
 * the restaurant owner and the organisation owner may take it along. This
 * returns their context when `refusal` is exactly that lock, and null for
 * anybody and anything else, so the refusal stands.
 *
 * Who counts, decided by what the person holds and how: a signed-in person
 * (never a device, an API key or an MCP token) who holds `settings.export`
 * either through the built-in role of the membership (only the restaurant
 * owner's has it) or as owner of the restaurant's organisation. A custom
 * role that was given `settings.export` does not count while the lock holds.
 * Nothing else opens: `require()` keeps answering with the lock.
 */
async function lockedOwnerContext(refusal: Response): Promise<RestaurantContext | null> {
  if (refusal.status !== 403) return null;
  const code = await refusal
    .clone()
    .json()
    .then((b: { code?: unknown }) => b?.code)
    .catch(() => null);
  if (code !== "TENANT_LOCKED" || mcpCaller()) return null;

  const identity = await sessionIdentity();
  if (!identity || identity.kind !== "session") return null;
  const resolved = await resolveActiveRestaurant(identity.user, await readSelection(identity.user.id));
  if (!resolved.ok) return null;
  const access = resolved.access;
  if (!tenantLocked(access.restaurant) || !access.permissions.has("settings.export")) return null;
  const owner =
    access.via === "organisation" || (access.via === "membership" && access.customRole === null);
  if (!owner) return null;

  const permissions = access.permissions;
  return {
    actor: { kind: "session", userId: identity.user.id, deviceId: null, apiKeyId: null, clientId: null, clientName: null },
    user: identity.user,
    permissions,
    can: (p) => permissions.has(p),
    restaurantId: access.restaurant.id,
    restaurant: access.restaurant,
    organisationId: access.restaurant.orgId,
    role: access.role,
    customRole: access.customRole,
    via: access.via,
    device: null,
    require: (p) => tenantGate(access.restaurant, access.via, p, permissions),
  };
}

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
 * restaurant (archived ones too) and organisation.json. A restaurant the
 * platform locked can still be exported by these two (lockedOwnerContext).
 *
 * Rate-limited (429 RATE_LIMITED) and written to each exported restaurant's
 * activity log: who, when, which scope. Never the data itself.
 */
export async function GET(request: NextRequest) {
  const authorized = await authorize("settings.export");
  const ctx = authorized instanceof Response ? await lockedOwnerContext(authorized) : authorized;
  if (!ctx) return authorized as Response;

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
              ...(smsConfigured() ? { smsCredits: org.smsCredits } : {}),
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
