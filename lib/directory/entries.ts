/**
 * Who is in the directory on www.platzeo.de/restaurants.
 *
 * `listedRestaurants` is the one answer: the search, the town pages, the
 * restaurant pages, the sitemap, llms.txt and the free times all ask it, and
 * nothing of it is kept, so a restaurant that switches off, goes offline, is
 * locked, archived or no longer paid for is gone with the next request.
 *
 * Without a limit it reads every listed restaurant in one query. That takes
 * a few milliseconds for hundreds; what costs time, the free times, is only
 * worked out for what is on the screen (./times.ts).
 */
import { cache } from "react";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { billingPeriods, organisations, restaurants } from "@/lib/db/schema";
import { bookingGate } from "@/lib/billing/gate";
import { isMetered } from "@/lib/billing/quota";
import { orphanBillingState, resolveBillingState } from "@/lib/billing/state";
import { billingPeriodFor } from "@/lib/billing/time";
import { cuisineNames, missingForDirectory } from "@/lib/directory/cuisines";
import { directoryEntry, type DirectoryEntry } from "@/lib/directory/entry";
import { TOWN_PAGE_FROM, withOwnTowns, type Town } from "@/lib/directory/towns";
import { matchesSearch } from "@/lib/search";

const COLUMNS = {
  id: restaurants.id,
  slug: restaurants.slug,
  name: restaurants.name,
  description: restaurants.description,
  address: restaurants.address,
  city: restaurants.city,
  country: restaurants.country,
  federalState: restaurants.federalState,
  phone: restaurants.phone,
  heroImageUrl: restaurants.heroImageUrl,
  cuisines: restaurants.cuisines,
  directoryListed: restaurants.directoryListed,
  directoryText: restaurants.directoryText,
  directoryImages: restaurants.directoryImages,
  menuUrl: restaurants.menuUrl,
  confirmationMode: restaurants.confirmationMode,
  requestModeAbovePartySize: restaurants.requestModeAbovePartySize,
  // For the gate only.
  status: restaurants.status,
  bookingPageActive: restaurants.bookingPageActive,
  overPlanLimit: restaurants.overPlanLimit,
} as const;

export type { DirectoryEntry };

/**
 * The restaurants that are shown right now, by name. `slugs`: only these;
 * their towns then have the plain address, see `allListed`.
 */
export async function listedRestaurants(slugs?: readonly string[], now: Date = new Date()): Promise<DirectoryEntry[]> {
  if (slugs?.length === 0) return [];
  const rows = await db
    .select({ restaurant: COLUMNS, org: organisations })
    .from(restaurants)
    .leftJoin(organisations, eq(organisations.id, restaurants.orgId))
    .where(and(eq(restaurants.directoryListed, true), slugs ? inArray(restaurants.slug, [...slugs]) : undefined))
    .orderBy(asc(restaurants.name), asc(restaurants.slug));

  const states = new Map(rows.flatMap(({ org }) => (org ? [[org.id, resolveBillingState(org, now)] as const] : [])));
  const metered = [...states].filter(([, state]) => isMetered(state)).map(([id]) => id);
  const period = billingPeriodFor(now);
  const usage = new Map(
    metered.length === 0
      ? []
      : (
          await db
            .select()
            .from(billingPeriods)
            .where(and(inArray(billingPeriods.orgId, metered), eq(billingPeriods.period, period)))
        ).map((row) => [row.orgId, row]),
  );

  return rows.flatMap(({ restaurant, org }) => {
    if (missingForDirectory(restaurant).length > 0) return [];
    const state = (org && states.get(org.id)) || orphanBillingState();
    const used = (org && usage.get(org.id)) || null;
    return bookingGate(restaurant, state, used).open ? [directoryEntry(restaurant)] : [];
  });
}

/**
 * All of them, with towns of the same name kept apart: that takes knowing
 * everybody. Once per request, for pages that ask in their metadata and in
 * their body.
 */
export const allListed = cache(async () => withOwnTowns(await listedRestaurants()));

export const listedRestaurant = async (slug: string): Promise<DirectoryEntry | null> =>
  (await allListed()).find((entry) => entry.slug === slug) ?? null;

/**
 * What a restaurant's own booking page says about it. What it filled in for
 * the directory is part of that only while it is listed.
 */
export const restaurantFacts = cache(async (slug: string): Promise<DirectoryEntry | null> => {
  const [listed] = await listedRestaurants([slug]);
  if (listed) return listed;
  const [row] = await db.select(COLUMNS).from(restaurants).where(eq(restaurants.slug, slug)).limit(1);
  return row ? directoryEntry({ ...row, cuisines: [], directoryText: null, directoryImages: [], menuUrl: null }) : null;
});

/** For the page of a restaurant that is not listed: was there ever one, or is the address made up? */
export async function restaurantExists(slug: string): Promise<boolean> {
  const [row] = await db.select({ id: restaurants.id }).from(restaurants).where(eq(restaurants.slug, slug)).limit(1);
  return !!row;
}

/** Finds by town, name and kitchen, in German and English; every word has to be in one of them. */
export function searchEntries(entries: readonly DirectoryEntry[], query: string): DirectoryEntry[] {
  return entries.filter((e) =>
    matchesSearch(query, [e.name, e.town.name, e.postcode, ...cuisineNames(e.cuisines, "de"), ...cuisineNames(e.cuisines, "en")]),
  );
}

export interface TownWithEntries extends Town {
  entries: DirectoryEntry[];
}

/** Every town of `allListed`, by name. Written in two ways ("Frankfurt am Main", "frankfurt am main") it is one. */
export function townsOf(entries: readonly DirectoryEntry[]): TownWithEntries[] {
  const towns = new Map<string, TownWithEntries>();
  for (const entry of entries) {
    const town = towns.get(entry.town.slug) ?? { ...entry.town, entries: [] };
    town.entries.push(entry);
    towns.set(town.slug, town);
  }
  return [...towns.values()].sort((a, b) => a.name.localeCompare(b.name, "de"));
}

/** Towns with a page of their own. */
export const townPages = (entries: readonly DirectoryEntry[]) =>
  townsOf(entries).filter((town) => town.entries.length >= TOWN_PAGE_FROM);
