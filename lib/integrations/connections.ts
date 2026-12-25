/** The rows of `connections`: reading, saving and what the page "Verbindungen" sees of them. Server only. */
import { randomUUID } from "node:crypto";
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { connections, newsletterContacts } from "@/lib/db/schema";
import { sealer } from "./sealed";
import { TRACKING_KINDS, isNewsletterKind, type ServiceKind, type TrackingConfig } from "./services";

const secret = sealer("platzeo:connection-secret:v1", "connection");

/** Without a key for the secrets no newsletter service is offered. */
export const canStoreSecrets = secret.available;

export type ConnectionRow = typeof connections.$inferSelect;

export function credentialsOf(row: ConnectionRow): Record<string, string> | null {
  const opened = row.secret && secret.open(row.secret, row.id);
  return opened ? (JSON.parse(opened) as Record<string, string>) : null;
}

export async function connectionOf(restaurantId: string, kind: ServiceKind): Promise<ConnectionRow | null> {
  const [row] = await db
    .select()
    .from(connections)
    .where(and(eq(connections.restaurantId, restaurantId), eq(connections.kind, kind)));
  return row ?? null;
}

/** Creates the connection or changes it. Null when the secret cannot be sealed on this server. */
export async function saveConnection(
  restaurantId: string,
  kind: ServiceKind,
  input: { credentials?: Record<string, string>; settings: Record<string, string> },
): Promise<ConnectionRow | null> {
  const before = await connectionOf(restaurantId, kind);
  const id = before?.id ?? randomUUID();
  const sealed = input.credentials ? secret.seal(JSON.stringify(input.credentials), id) : undefined;
  if (sealed === null) return null;
  const values = { settings: input.settings, lastError: null, updatedAt: new Date(), ...(sealed ? { secret: sealed } : {}) };
  if (before) {
    const [row] = await db.update(connections).set(values).where(eq(connections.id, id)).returning();
    // What waited because of the old key or list has its turn now.
    await db
      .update(newsletterContacts)
      .set({ nextAttemptAt: new Date() })
      .where(and(eq(newsletterContacts.connectionId, id), eq(newsletterContacts.status, "pending")));
    return row ?? null;
  }
  const [row] = await db.insert(connections).values({ id, restaurantId, kind, ...values }).returning();
  return row;
}

/** What the settings page sees. The secret stays here. */
export async function shownConnections(restaurantId: string) {
  const rows = await db.select().from(connections).where(eq(connections.restaurantId, restaurantId));
  if (rows.length === 0) return [];
  const open = await db
    .select({ id: newsletterContacts.connectionId, n: sql<number>`count(*)::int` })
    .from(newsletterContacts)
    .where(
      and(
        inArray(
          newsletterContacts.connectionId,
          rows.map((r) => r.id),
        ),
        eq(newsletterContacts.status, "pending"),
        inArray(newsletterContacts.wanted, ["off", "erased"]),
        // Tried and refused. One that was asked for this second is on its way.
        gt(newsletterContacts.attempts, 0),
      ),
    )
    .groupBy(newsletterContacts.connectionId);
  return rows.map((r) => ({
    kind: r.kind as ServiceKind,
    settings: r.settings,
    lastError: r.lastError,
    createdAt: r.createdAt,
    /** Withdrawals the service has not taken yet; disconnecting would lose them. */
    openRemovals: isNewsletterKind(r.kind) ? (open.find((o) => o.id === r.id)?.n ?? 0) : 0,
  }));
}

/** What the booking page of this restaurant measures with; null when nothing is connected. */
export async function trackingOf(restaurantId: string): Promise<TrackingConfig | null> {
  const rows = await db
    .select({ kind: connections.kind, settings: connections.settings })
    .from(connections)
    .where(and(eq(connections.restaurantId, restaurantId), inArray(connections.kind, [...TRACKING_KINDS])));
  if (rows.length === 0) return null;
  const of = (kind: string) => rows.find((r) => r.kind === kind)?.settings;
  const [ga4, matomo, meta] = [of("ga4"), of("matomo"), of("meta")];
  return {
    ...(ga4 ? { ga4: { id: ga4.id } } : {}),
    ...(matomo ? { matomo: { url: matomo.url, siteId: matomo.id } } : {}),
    ...(meta ? { meta: { id: meta.id } } : {}),
  };
}
