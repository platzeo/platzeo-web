import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { apiKeys, calendarFeeds, restaurants, webhooks } from "@/lib/db/schema";
import { guestOrigin } from "@/lib/custom-domain/active";
import { canStoreSecrets, shownConnections } from "@/lib/integrations/connections";
import { isGeneratedPrivacyUrl } from "@/lib/legal/generated-privacy";
import { guestLegalLinks } from "@/lib/legal/links";
import { listConnectedApplications } from "@/lib/oauth/grants";
import { authorize } from "@/lib/permissions/authorize";
import { channelsOf, offeredChannels, shownChannel } from "./channels/_lib";

/** Do the guests read the privacy notice Platzeo writes? It names the connected services by itself. */
async function usesGeneratedNotice(restaurantId: string): Promise<boolean> {
  const [r] = await db
    .select({
      slug: restaurants.slug,
      impressum: restaurants.impressum,
      impressumUrl: restaurants.impressumUrl,
      privacyUrl: restaurants.privacyUrl,
    })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId));
  return !!r && isGeneratedPrivacyUrl(guestLegalLinks(r).privacyUrl);
}

/**
 * GET /api/admin/connections: the state of every connection for the page
 * "Verbindungen". A part the person may not see is null, and the page leaves
 * it out.
 */
export async function GET() {
  const ctx = await authorize([
    "reservations.read",
    "webhooks.read",
    "apikeys.read",
    "integrations.oauth.authorize",
    "settings.booking_page",
  ]);
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;
  const own = ctx.actor.kind === "session" && (ctx.via === "membership" || ctx.via === "organisation");
  const seesHooks = ctx.can("webhooks.read");

  const [feed, channels, hooks, keys, applications, restaurant, services] = await Promise.all([
    own && ctx.can("reservations.read")
      ? db
          .select({ createdAt: calendarFeeds.createdAt, lastReadAt: calendarFeeds.lastReadAt })
          .from(calendarFeeds)
          .where(and(eq(calendarFeeds.restaurantId, restaurantId), eq(calendarFeeds.userId, ctx.user.id)))
      : null,
    seesHooks ? channelsOf(restaurantId) : null,
    seesHooks
      ? db
          .select({
            name: webhooks.name,
            active: webhooks.active,
            lastError: webhooks.lastError,
            lastStatusCode: webhooks.lastStatusCode,
            lastTriggeredAt: webhooks.lastTriggeredAt,
          })
          .from(webhooks)
          .where(and(eq(webhooks.restaurantId, restaurantId), eq(webhooks.kind, "webhook")))
          .orderBy(desc(webhooks.lastTriggeredAt))
      : null,
    ctx.can("apikeys.read")
      ? db
          .select({ expiresAt: apiKeys.expiresAt, revokedAt: apiKeys.revokedAt, lastUsedAt: apiKeys.lastUsedAt })
          .from(apiKeys)
          .where(eq(apiKeys.restaurantId, restaurantId))
      : null,
    ctx.can("integrations.oauth.authorize") ? listConnectedApplications(restaurantId) : null,
    ctx.can("settings.booking_page")
      ? db.select({ active: restaurants.bookingPageActive }).from(restaurants).where(eq(restaurants.id, restaurantId))
      : null,
    seesHooks ? shownConnections(restaurantId) : null,
  ]);

  const now = new Date();
  const alive = keys?.filter((k) => !k.revokedAt && (!k.expiresAt || k.expiresAt > now)) ?? [];
  const failing = hooks?.find((h) => h.active && h.lastError);
  return Response.json(
    {
      calendar: feed && { feed: feed[0] ?? null },
      channels: channels && { list: channels.map(shownChannel), offered: offeredChannels() },
      webhooks: hooks && {
        active: hooks.filter((h) => h.active).length,
        total: hooks.length,
        failing: failing
          ? { name: failing.name, lastError: failing.lastError, lastStatusCode: failing.lastStatusCode, at: failing.lastTriggeredAt }
          : null,
      },
      apiKeys: keys && {
        active: alive.length,
        lastUsedAt: alive.reduce<Date | null>((last, k) => (k.lastUsedAt && (!last || k.lastUsedAt > last) ? k.lastUsedAt : last), null),
      },
      applications,
      bookingPage: restaurant && { active: restaurant[0]?.active === true, url: await guestOrigin(ctx.restaurant.slug) },
      services: services && {
        list: services,
        newsletterOffered: canStoreSecrets(),
        restaurantName: ctx.restaurant.name,
        ownPrivacyNotice: !(await usesGeneratedNotice(restaurantId)),
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
