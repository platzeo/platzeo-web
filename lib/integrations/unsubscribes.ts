/**
 * Guests who unsubscribed at the restaurant's newsletter service, with the
 * link in a newsletter. The service does not tell us, so it is asked once a
 * night who left since the last time (GET /api/cron/events?job=prune), and the
 * consent here ends. Without that the guest would count as subscribed and be
 * kept past the 36 months (lib/guests/retention.ts, which runs right after).
 *
 * A service that does not answer is asked again the next night, for the time
 * since its last answer.
 */
import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { connections, guests, newsletterContacts } from "@/lib/db/schema";
import { recordEvent, shortGuestName, touched } from "@/lib/events";
import { dispatchWebhook } from "@/lib/webhooks";
import { credentialsOf, type ConnectionRow } from "./connections";
import { NEWSLETTER_SERVICES, type Unsubscribed } from "./newsletter-service";
import { ServiceError } from "./service-request";
import { NEWSLETTER_KINDS, SERVICE_LABELS, isNewsletterKind, type NewsletterKind } from "./services";

/** The night's other work waits for this. Who is not asked in time is asked the next night. */
const BUDGET_MS = 90_000;
const AT_ONCE = 5;
/** Their clocks are not ours. */
const OVERLAP_MS = 3_600_000;
const ADDRESSES_PER_QUERY = 500;

export type UnsubscribesReport = { asked: number; failed: number; ended: number };

export async function takeOverUnsubscribes(now: Date = new Date()): Promise<UnsubscribesReport> {
  const report: UnsubscribesReport = { asked: 0, failed: 0, ended: 0 };
  const started = Date.now();
  // In any order: services that never answer must not keep the others from their turn.
  const waiting = await db
    .select()
    .from(connections)
    .where(inArray(connections.kind, [...NEWSLETTER_KINDS]))
    .orderBy(sql`random()`);
  const worker = async () => {
    while (Date.now() - started < BUDGET_MS) {
      const connection = waiting.pop();
      if (!connection) return;
      report.asked += 1;
      try {
        report.ended += await askOne(connection, now);
      } catch (err) {
        report.failed += 1;
        if (!(err instanceof ServiceError)) console.error(`[newsletter] could not take over who left ${connection.kind}:`, err);
        else await db.update(connections).set({ lastError: err.message }).where(eq(connections.id, connection.id));
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return report;
}

async function askOne(connection: ConnectionRow, now: Date): Promise<number> {
  const { id, kind, settings, unsubscribesCheckedAt: last } = connection;
  if (!isNewsletterKind(kind)) return 0;
  const credentials = credentialsOf(connection);
  if (!credentials) {
    throw new ServiceError("connection", "Der gespeicherte Schlüssel ist nicht mehr lesbar. Bitte geben Sie ihn neu ein.");
  }
  // The chosen list can have changed; who is on an earlier one can still leave it.
  const lists = await db
    .selectDistinct({ id: newsletterContacts.listId })
    .from(newsletterContacts)
    .where(and(eq(newsletterContacts.connectionId, id), eq(newsletterContacts.wanted, "on"), isNotNull(newsletterContacts.listId)));
  const since = last && new Date(last.getTime() - OVERLAP_MS);
  const left = await NEWSLETTER_SERVICES[kind].unsubscribed(credentials, settings, lists.map((l) => l.id!), since);

  let ended = 0;
  for (let i = 0; i < left.length; i += ADDRESSES_PER_QUERY) {
    ended += await endConsents(connection, kind, left.slice(i, i + ADDRESSES_PER_QUERY));
  }
  await db.update(connections).set({ unsubscribesCheckedAt: now }).where(eq(connections.id, id));
  return ended;
}

async function endConsents(connection: ConnectionRow, kind: NewsletterKind, left: Unsubscribed[]): Promise<number> {
  const { id: connectionId, restaurantId } = connection;
  const contactOfGuest = and(eq(newsletterContacts.connectionId, connectionId), eq(newsletterContacts.email, sql`lower(${guests.email})`));
  const subscribed = or(eq(guests.marketingConsent, true), eq(newsletterContacts.wanted, "on"));
  const known = await db
    .select({ id: guests.id, email: sql<string>`lower(${guests.email})` })
    .from(guests)
    .leftJoin(newsletterContacts, contactOfGuest)
    .where(and(eq(guests.restaurantId, restaurantId), inArray(sql`lower(${guests.email})`, left.map((u) => u.email)), subscribed));

  let ended = 0;
  for (const { id, email } of known) {
    const after = await db.transaction(async (tx) => {
      const [guest] = await tx.select().from(guests).where(eq(guests.id, id)).for("update");
      if (!guest || guest.email.toLowerCase() !== email) return null;
      const mine = and(eq(newsletterContacts.connectionId, connectionId), eq(newsletterContacts.email, email));
      const [contact] = await tx.select().from(newsletterContacts).where(mine).for("update");
      const asked = contact?.wanted === "on" ? contact : null;
      if (!guest.marketingConsent && !asked) return null;
      // Said yes again since, or left a list they were moved from.
      const saidYes = Math.max(guest.marketingConsentAt?.getTime() ?? 0, asked?.wantedAt.getTime() ?? 0);
      const holds = left.some(
        (u) => u.email === email && u.at.getTime() > saidYes && (!u.listId || !asked?.listId || u.listId === asked.listId),
      );
      if (!holds) return null;

      // Nothing to send: the service knows. The row stays, so a deletion of
      // the guest still reaches it.
      const off = { wanted: "off" as const, status: "done" as const, firstName: "", lastName: "", wantedAt: new Date(), lastError: null };
      await tx
        .insert(newsletterContacts)
        .values({ connectionId, email, guestId: id, ...off })
        .onConflictDoUpdate({
          target: [newsletterContacts.connectionId, newsletterContacts.email],
          set: { ...off, version: sql`${newsletterContacts.version} + 1` },
        });
      const [row] = await tx
        .update(guests)
        .set({ marketingConsent: false, marketingConsentAt: null, marketingConsentText: null, updatedAt: new Date() })
        .where(eq(guests.id, id))
        .returning();
      await recordEvent(
        { system: "cron" },
        {
          action: "guest.updated",
          restaurantId,
          entity: { type: "guest", id, label: shortGuestName(row) },
          summary: `Newsletter bei ${SERVICE_LABELS[kind]} abbestellt: ${shortGuestName(row)}`,
          changes: touched({ marketingConsent: true }, { marketingConsent: false }, ["marketingConsent"]),
          meta: { source: kind },
        },
        tx,
      );
      return row;
    });
    if (!after) continue;
    ended += 1;
    dispatchWebhook({ restaurantId, event: "guest.updated", data: { guest: after } });
  }
  return ended;
}
