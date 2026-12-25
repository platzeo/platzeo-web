/**
 * What the two generated legal pages of a restaurant need (M-015): its
 * name, its own links, the facts of its Impressum, and which of the offers
 * that collect guest data it has. Server only.
 */
import { cache } from "react";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { connections, restaurants } from "@/lib/db/schema";
import { newsletterOffered } from "@/lib/integrations/newsletter";
import { isNewsletterKind, isTrackingKind, type NewsletterKind, type TrackingKind } from "@/lib/integrations/services";
import { paymentsConfigured } from "@/lib/payments/config";
import { readImpressum, type ImpressumData } from "./impressum";

export type TenantLegalFacts = {
  id: string;
  slug: string;
  name: string;
  bookingLanguage: string | null;
  impressumUrl: string | null;
  privacyUrl: string | null;
  imprint: ImpressumData | null;
  /**
   * An offer counts while it is switched on and as long as data from it is
   * kept: the notice describes what is processed, not only what is
   * advertised today.
   */
  offers: { events: boolean; activities: boolean; loyalty: boolean; newsletter: boolean; payments: boolean };
  /** The services the restaurant connected that get data of guests. */
  services: { newsletter: NewsletterKind | null; statistics: TrackingKind[] };
};

async function load(slug: string): Promise<TenantLegalFacts | null> {
  const [r] = await db
    .select({
      id: restaurants.id,
      slug: restaurants.slug,
      name: restaurants.name,
      bookingLanguage: restaurants.bookingLanguage,
      impressumUrl: restaurants.impressumUrl,
      privacyUrl: restaurants.privacyUrl,
      impressum: restaurants.impressum,
      newsletterEnabled: newsletterOffered,
      // Plain SQL with every table named: in a select from one table Drizzle
      // drops the table name of the columns in a fragment.
      events: sql<boolean>`(
        exists (select 1 from "events" e where e."restaurant_id" = "restaurants"."id" and e."signup_enabled")
        or exists (select 1 from "event_signups" s join "events" e on e."id" = s."event_id"
                   where e."restaurant_id" = "restaurants"."id")
      )`,
      activities: sql<boolean>`(
        exists (select 1 from "resources" x where x."restaurant_id" = "restaurants"."id" and x."is_online_bookable" and x."is_active")
        or exists (select 1 from "resource_bookings" b where b."restaurant_id" = "restaurants"."id")
      )`,
      loyalty: sql<boolean>`(
        exists (select 1 from "loyalty_programs" p where p."restaurant_id" = "restaurants"."id" and p."active")
        or exists (select 1 from "loyalty_cards" c join "loyalty_programs" p on p."id" = c."program_id"
                   where p."restaurant_id" = "restaurants"."id")
      )`,
      payments: sql<boolean>`(
        "restaurants"."guarantee_mode" <> 'off'
        or exists (select 1 from "events" e where e."restaurant_id" = "restaurants"."id" and e."payment_mode" = 'online')
        or exists (select 1 from "resources" x where x."restaurant_id" = "restaurants"."id" and x."payment_mode" = 'online')
        or exists (select 1 from "guest_payments" p where p."restaurant_id" = "restaurants"."id")
      )`,
      newsletterConsents: sql<boolean>`exists (
        select 1 from "guests" g where g."restaurant_id" = "restaurants"."id" and g."marketing_consent"
      )`,
    })
    .from(restaurants)
    .where(and(eq(restaurants.slug, slug)))
    .limit(1);
  if (!r) return null;
  const connected = (await db.select({ kind: connections.kind }).from(connections).where(eq(connections.restaurantId, r.id))).map((c) => c.kind);
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    bookingLanguage: r.bookingLanguage,
    impressumUrl: r.impressumUrl,
    privacyUrl: r.privacyUrl,
    imprint: readImpressum(r.impressum),
    offers: {
      events: !!r.events,
      activities: !!r.activities,
      loyalty: !!r.loyalty,
      newsletter: !!r.newsletterEnabled || !!r.newsletterConsents,
      payments: paymentsConfigured() && !!r.payments,
    },
    services: { newsletter: connected.find(isNewsletterKind) ?? null, statistics: connected.filter(isTrackingKind).sort() },
  };
}

/** Per request: generateMetadata and the page body ask for the same thing. */
export const loadTenantLegalFacts = cache(load);
