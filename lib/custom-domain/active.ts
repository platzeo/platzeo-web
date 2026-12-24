/**
 * The names that are or were served, for proxy.ts and for every link a guest
 * gets. All of them are read at once and kept for 30 seconds: a request with
 * an invented Host header costs no query of its own. However many requests
 * come and however slow the database is, one query runs at a time, and the
 * old copy is served until its answer is there.
 */
import { eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { customDomains, restaurants } from "@/lib/db/schema";
import { ownNameOrigin, restaurantOrigin } from "@/lib/restaurant-url";
import { foreignSite, type ServedName } from "./hosts";
import { troubleOf } from "./state";

interface Names {
  byName: Map<string, ServedName>;
  /** The name guests are given, by slug. */
  bySlug: Map<string, string>;
}

const KEEP_MS = 30_000;
/** After a failed query. */
const RETRY_MS = 5_000;
/** The database gives a query up after this, and a request without an old copy stops waiting. */
const TIMEOUT_MS = 3_000;

interface Copy {
  names: Names | null;
  until: number;
  running: Promise<Names> | null;
}
// proxy.ts and the routes are separate bundles of one process.
const shared = globalThis as typeof globalThis & { __platzeoCustomDomains?: Copy };
const copy: Copy = (shared.__platzeoCustomDomains ??= { names: null, until: 0, running: null });

async function load(): Promise<Names> {
  const rows = await db.transaction(async (tx) => {
    await tx.execute(sql.raw(`SET LOCAL statement_timeout = ${TIMEOUT_MS}`));
    return tx
      .select({ domain: customDomains, slug: restaurants.slug })
      .from(customDomains)
      .innerJoin(restaurants, eq(restaurants.id, customDomains.restaurantId))
      .where(eq(customDomains.state, "active"));
  });
  const now = new Date();
  const names: Names = { byName: new Map(), bySlug: new Map() };
  for (const { domain, slug } of rows) {
    const serves = !domain.releasedAt;
    names.byName.set(domain.name, { slug, serves });
    // No new links to a name that is about to stop working.
    if (serves && !troubleOf(domain, now)) names.bySlug.set(slug, domain.name);
  }
  return names;
}

/** Starts the one query, or joins the one that runs. */
function read(): Promise<Names> {
  copy.running ??= load()
    .then((names) => {
      copy.names = names;
      copy.until = Date.now() + KEEP_MS;
      return names;
    })
    .catch((err) => {
      copy.until = Date.now() + RETRY_MS;
      console.error("[custom-domain] could not read the names:", err);
      throw err;
    })
    .finally(() => {
      copy.running = null;
    });
  return copy.running;
}

async function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("The own domains could not be read in time.")), TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Throws only when they were never read and cannot be read now. */
export async function servedNames(): Promise<Names> {
  if (!copy.names) return inTime(read());
  if (copy.until <= Date.now()) read().catch(() => undefined);
  return copy.names;
}

/** After a change, so that this process knows it at once. Never throws: the next read finds it too. */
export async function refreshServedNames(): Promise<void> {
  copy.until = 0;
  // The query that runs may have started before the change.
  const after = (copy.running ?? Promise.resolve()).then(read, read);
  after.catch(() => undefined);
  await inTime(after).catch(() => undefined);
}

/** The restaurant a request under its own name is for. */
export async function slugOfOwnName(host: string | null): Promise<string | null> {
  const site = foreignSite(host, (await servedNames()).byName);
  return site.kind === "restaurant" ? site.slug : null;
}

/** `https://reservierung.alte-muehle.de`, or null while the restaurant has none that works. */
export async function ownOriginOf(slug: string): Promise<string | null> {
  const name = (await servedNames()).bySlug.get(slug);
  return name ? ownNameOrigin(name) : null;
}

/** Where guests find the restaurant: under its own name, else at <slug>.platzeo.de. */
export async function guestOrigin(slug: string): Promise<string> {
  return (await ownOriginOf(slug)) ?? restaurantOrigin(slug);
}
