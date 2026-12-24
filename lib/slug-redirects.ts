// Old addresses of a restaurant keep working for a while after its slug
// changes (table restaurant_slug_redirects, migration 0050).
//
// The slug is the restaurant's address: <slug>.platzeo.de. It is in every
// "Reservierung verwalten" link of mails already sent, in printed QR codes
// and in embeds on the restaurant's own website. A change used to answer 404
// on the old address from the same second.

import { and, eq, gt, ne } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { db } from "@/lib/db";
import { restaurantSlugRedirects, restaurants } from "@/lib/db/schema";
import { guestOrigin } from "@/lib/custom-domain/active";

/** How long an old slug redirects, and stays unavailable to other restaurants. */
export const SLUG_REDIRECT_MONTHS = 12;

type Db = typeof db;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** The current slug of the restaurant that used to be reachable as `oldSlug`. */
export async function currentSlugFor(oldSlug: string, now: Date = new Date()): Promise<string | null> {
  if (!oldSlug) return null;
  const [row] = await db
    .select({ slug: restaurants.slug })
    .from(restaurantSlugRedirects)
    .innerJoin(restaurants, eq(restaurants.id, restaurantSlugRedirects.restaurantId))
    .where(
      and(
        eq(restaurantSlugRedirects.oldSlug, oldSlug.toLowerCase()),
        gt(restaurantSlugRedirects.expiresAt, now),
      ),
    )
    .limit(1);
  // A redirect onto itself cannot exist, but would loop if it did.
  return row && row.slug !== oldSlug ? row.slug : null;
}

type SearchParams = Record<string, string | string[] | undefined>;

function queryString(searchParams: SearchParams | undefined): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams ?? {})) {
    if (Array.isArray(value)) for (const v of value) query.append(key, v);
    else if (value !== undefined) query.append(key, value);
  }
  const text = query.toString();
  return text ? `?${text}` : "";
}

/**
 * For a guest page whose slug matches no restaurant: sends the visitor to the
 * same page of the restaurant that used to have this slug, with the query
 * string (manage and verify links carry their token there), or answers 404.
 *
 * Temporary (307) on purpose: a restaurant may take its old slug back, and a
 * browser would keep a permanent redirect for good.
 */
export async function redirectOldSlugOrNotFound(
  slug: string,
  path: string = "",
  searchParams?: SearchParams,
): Promise<never> {
  const current = await currentSlugFor(slug);
  if (current) redirect(`${await guestOrigin(current)}${path}${queryString(searchParams)}`);
  notFound();
}

/** Is `slug` an old address of another restaurant that still redirects? */
export async function slugHeldByRedirect(
  slug: string,
  exceptRestaurantId?: string | null,
  now: Date = new Date(),
): Promise<boolean> {
  const [row] = await db
    .select({ oldSlug: restaurantSlugRedirects.oldSlug })
    .from(restaurantSlugRedirects)
    .where(
      and(
        eq(restaurantSlugRedirects.oldSlug, slug),
        exceptRestaurantId ? ne(restaurantSlugRedirects.restaurantId, exceptRestaurantId) : undefined,
        gt(restaurantSlugRedirects.expiresAt, now),
      ),
    )
    .limit(1);
  return !!row;
}

/**
 * Bookkeeping of a slug change, inside the transaction that changes the slug:
 * the old slug starts redirecting, and the new slug stops being a redirect
 * (the restaurant took an old address back, or an expired row of somebody
 * else is still lying around).
 */
export async function recordSlugChange(
  tx: Tx,
  restaurantId: string,
  oldSlug: string,
  newSlug: string,
  now: Date = new Date(),
): Promise<void> {
  await tx.delete(restaurantSlugRedirects).where(eq(restaurantSlugRedirects.oldSlug, newSlug));
  const expiresAt = new Date(now);
  expiresAt.setMonth(expiresAt.getMonth() + SLUG_REDIRECT_MONTHS);
  await tx
    .insert(restaurantSlugRedirects)
    .values({ oldSlug, restaurantId, createdAt: now, expiresAt })
    .onConflictDoUpdate({
      target: restaurantSlugRedirects.oldSlug,
      set: { restaurantId, createdAt: now, expiresAt },
    });
}

/** Old addresses of a restaurant that still redirect, newest first. */
export async function activeRedirectsOf(
  restaurantId: string,
  now: Date = new Date(),
): Promise<{ oldSlug: string; expiresAt: Date }[]> {
  const rows = await db
    .select({ oldSlug: restaurantSlugRedirects.oldSlug, expiresAt: restaurantSlugRedirects.expiresAt })
    .from(restaurantSlugRedirects)
    .where(
      and(eq(restaurantSlugRedirects.restaurantId, restaurantId), gt(restaurantSlugRedirects.expiresAt, now)),
    );
  return rows.sort((a, b) => b.expiresAt.getTime() - a.expiresAt.getTime());
}
