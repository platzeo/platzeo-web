/**
 * The newsletter service of a restaurant: who is asked there to confirm, and
 * who is taken off the list.
 *
 *  - Only somebody who ticked the box of the booking form goes there. The
 *    service sends its own double opt-in mail, so a ticked box with a
 *    stranger's address subscribes nobody.
 *  - A withdrawn consent and a deleted guest are taken off the list.
 *  - Who unsubscribes there: lib/integrations/unsubscribes.ts.
 *
 * `newsletter_contacts` has one row per address with what is wanted, not a
 * list of things to do: a withdrawal replaces a sign-up that still waits,
 * and nothing can arrive in the wrong order. Not the webhook outbox, which
 * gives a delivery up after half an hour: a withdrawal is repeated for 90
 * days. A row stays after a withdrawal, because the service still has the
 * person then, and goes when it has deleted a guest who was deleted here.
 *
 * The booking writes its row in its own transaction and waits for nothing
 * else. The row is sent by this process a moment later, or by the cron
 * (GET /api/cron/events, every minute).
 */
import { and, eq, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import type { Broken } from "@/lib/cron";
import { db, type Database } from "@/lib/db";
import { auditLog, connections, newsletterContacts, restaurants } from "@/lib/db/schema";
import { guestOrigin } from "@/lib/custom-domain/active";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";
import { webhookRetryDelayMs } from "@/lib/webhooks";
import { credentialsOf } from "./connections";
import { NEWSLETTER_SERVICES } from "./newsletter-service";
import { ServiceError } from "./service-request";
import { NEWSLETTER_KINDS, isNewsletterKind } from "./services";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Guest = { id: string; restaurantId: string; email: string; firstName: string; lastName: string };

/** Longer than the calls for one address can take. */
const LEASE_SECONDS = 120;
const BATCH = 10;
/** Nothing new is started after this time; the call of the cron ends after 55 seconds. */
const DRAIN_BUDGET_MS = 20_000;
/** Nobody wants a confirmation mail a week after the visit was booked. */
const SIGN_UP_MAX_AGE_MS = 7 * 86_400_000;
/** A service that takes no withdrawal for so long is one the restaurant has left. */
const REMOVAL_MAX_AGE_MS = 90 * 86_400_000;

/** Is the box of the booking form shown? Needs `restaurants` in the query. */
export const newsletterOffered = sql<boolean>`("restaurants"."newsletter_enabled" AND EXISTS (
  SELECT 1 FROM "connections" AS c
  WHERE c."restaurant_id" = "restaurants"."id" AND c."kind" IN ('brevo', 'mailchimp', 'cleverreach')
))`;

const askedOf = <T>(what: SQL) => sql<T>`(
  SELECT ${what} FROM "newsletter_contacts" AS n JOIN "connections" AS c ON c."id" = n."connection_id"
  WHERE c."restaurant_id" = "guests"."restaurant_id" AND n."wanted" = 'on' AND n."status" <> 'failed'
    AND (n."guest_id" = "guests"."id" OR n."email" = lower("guests"."email"))
  ORDER BY n."wanted_at" DESC LIMIT 1
)`;

/**
 * When the guest last ticked the box and was sent to the connected service;
 * null for everybody else. Only the service knows whether they confirmed.
 * Needs `guests` in the query, like the kind of the service below it.
 */
export const newsletterAskedAt = askedOf<Date | null>(sql`n."wanted_at"`).mapWith(newsletterContacts.wantedAt) as SQL<Date | null>;
export const newsletterAskedKind = askedOf<string | null>(sql`c."kind"`);

/**
 * Did the log see this guest sent to a service? A guest who was known before
 * the tick has no consent on record, and the contact row ends with its
 * connection: after a new connection only the log is left.
 */
export async function askedInLog(conn: Tx, restaurantId: string, guestIds: string[]): Promise<boolean> {
  const [entry] = await conn
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.restaurantId, restaurantId),
        eq(auditLog.entityType, "guest"),
        inArray(auditLog.entityId, guestIds),
        sql`${auditLog.meta} ->> 'askedToConfirm' = 'true'`,
      ),
    )
    .limit(1);
  return !!entry;
}

/** The connection can end between reading it and writing the row. Then there is nobody to tell, and the caller goes on. */
async function unlessDisconnected(conn: Tx, write: (savepoint: Tx) => Promise<unknown>): Promise<void> {
  try {
    await conn.transaction(async (savepoint) => {
      await write(savepoint);
    });
  } catch (err) {
    const e = err as { code?: string; cause?: { code?: string } };
    if (e.code !== "23503" && e.cause?.code !== "23503") throw err;
  }
}

const connectionIn = (conn: Tx, restaurantId: string) =>
  conn
    .select({ id: connections.id, settings: connections.settings })
    .from(connections)
    .where(and(eq(connections.restaurantId, restaurantId), inArray(connections.kind, [...NEWSLETTER_KINDS])));

/** The guest ticked the box. Asked again within a day, the service is left alone: its mail is on its way. */
export async function wantNewsletter(conn: Tx, guest: Guest): Promise<void> {
  if (isPlaceholderEmail(guest.email)) return;
  const [connection] = await connectionIn(conn, guest.restaurantId);
  if (!connection) return;
  const person = { guestId: guest.id, firstName: guest.firstName, lastName: guest.lastName };
  await unlessDisconnected(conn, (savepoint) =>
    savepoint
      .insert(newsletterContacts)
      .values({ connectionId: connection.id, email: guest.email.toLowerCase(), wanted: "on", ...person })
      .onConflictDoUpdate({
        target: [newsletterContacts.connectionId, newsletterContacts.email],
        set: {
          ...person,
          wanted: "on",
          status: "pending",
          version: sql`${newsletterContacts.version} + 1`,
          attempts: 0,
          nextAttemptAt: new Date(),
          wantedAt: new Date(),
          lastError: null,
        },
        setWhere: sql`${newsletterContacts.wanted} <> 'on' OR ${newsletterContacts.status} = 'failed'
          OR (${newsletterContacts.status} = 'done' AND ${newsletterContacts.wantedAt} < now() - interval '1 day')`,
      }),
  );
}

/**
 * The guest withdrew the consent, or is deleted (`erased`). Call it before
 * the change of the guest row: `consented` is what the row says until now.
 * Somebody who was never sent to the service is not told to it here either.
 * Returns whether there was something to take back.
 */
export async function leaveNewsletter(conn: Tx, guest: Guest & { consented: boolean }, erased = false): Promise<boolean> {
  const [connection] = await connectionIn(conn, guest.restaurantId);
  if (!connection) return false;
  const email = guest.email.toLowerCase();
  const known = or(eq(newsletterContacts.guestId, guest.id), eq(newsletterContacts.email, email));
  const mine = and(eq(newsletterContacts.connectionId, connection.id), known);
  // Never told to the service: nothing to take back.
  const unsent = await conn
    .delete(newsletterContacts)
    .where(and(mine, eq(newsletterContacts.wanted, "on"), eq(newsletterContacts.attempts, 0), eq(newsletterContacts.version, 1)))
    .returning({ email: newsletterContacts.email });
  const off = {
    wanted: erased ? ("erased" as const) : ("off" as const),
    status: "pending" as const,
    firstName: "",
    lastName: "",
    attempts: 0,
    nextAttemptAt: new Date(),
    wantedAt: new Date(),
    lastError: null,
  };
  const changed = await conn
    .update(newsletterContacts)
    .set({ ...off, version: sql`${newsletterContacts.version} + 1` })
    .where(and(mine, erased ? ne(newsletterContacts.wanted, "erased") : eq(newsletterContacts.wanted, "on")))
    .returning({ id: newsletterContacts.id });
  const found = unsent.length + changed.length > 0;
  if (!guest.consented || isPlaceholderEmail(email) || unsent.some((u) => u.email === email)) return found;
  // Subscribed before this connection was made, for example with an earlier one.
  await unlessDisconnected(conn, (savepoint) =>
    savepoint
      .insert(newsletterContacts)
      .values({ connectionId: connection.id, email, guestId: guest.id, ...off })
      .onConflictDoNothing(),
  );
  return true;
}

export type NewsletterReport = { rows: number; done: number; retried: number; failed: number } & Broken;

type Claimed = typeof newsletterContacts.$inferSelect;

/** Tell the services everything that is due. Never throws, and may run in several processes at once. */
export async function drainNewsletter(options: { now?: Date } = {}): Promise<NewsletterReport> {
  const report: NewsletterReport = { rows: 0, done: 0, retried: 0, failed: 0 };
  const started = Date.now();
  try {
    while (Date.now() - started < DRAIN_BUDGET_MS) {
      const now = options.now ?? new Date();
      const at = sql`${now.toISOString()}::timestamptz`;
      // A row whose call still runs is not taken, also when it has a new wish.
      const claimed = (await db.execute(sql`
        UPDATE newsletter_contacts
        SET attempts = attempts + 1, leased_until = ${at} + make_interval(secs => ${LEASE_SECONDS})
        WHERE id IN (
          SELECT id FROM newsletter_contacts
          WHERE status = 'pending' AND next_attempt_at <= ${at} AND (leased_until IS NULL OR leased_until <= ${at})
          ORDER BY next_attempt_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED
        )
        RETURNING id
      `)) as unknown as { id: string }[];
      if (claimed.length === 0) break;
      report.rows += claimed.length;
      const due = await db
        .select({ contact: newsletterContacts, connection: connections, slug: restaurants.slug })
        .from(newsletterContacts)
        .innerJoin(connections, eq(connections.id, newsletterContacts.connectionId))
        .innerJoin(restaurants, eq(restaurants.id, connections.restaurantId))
        .where(inArray(newsletterContacts.id, claimed.map((c) => c.id)));
      await Promise.all(
        due.map(async ({ contact, connection, slug }) => {
          try {
            report[await tell(contact, connection, slug, now)] += 1;
          } catch (err) {
            // The lease keeps the row for a later drain.
            console.error(`[newsletter] could not settle ${contact.id}:`, err);
          }
        }),
      );
    }
  } catch (err) {
    report.broken = true;
    console.error("[newsletter] drain failed:", err);
  }
  return report;
}

async function tell(
  contact: Claimed,
  connection: typeof connections.$inferSelect,
  slug: string,
  now: Date,
): Promise<"done" | "retried" | "failed"> {
  let listId = contact.listId;
  let problem: ServiceError | null = null;
  try {
    const credentials = credentialsOf(connection);
    if (!isNewsletterKind(connection.kind) || !credentials) {
      throw new ServiceError("connection", "Der gespeicherte Schlüssel ist nicht mehr lesbar. Bitte geben Sie ihn neu ein.");
    }
    const service = NEWSLETTER_SERVICES[connection.kind];
    if (contact.wanted === "on") {
      listId = await service.send(credentials, connection.settings, contact, await guestOrigin(slug));
    } else {
      await service.takeBack(credentials, connection.settings, contact, contact.wanted === "erased");
    }
  } catch (err) {
    if (!(err instanceof ServiceError)) console.error(`[newsletter] ${connection.kind} failed:`, err);
    problem = err instanceof ServiceError ? err : new ServiceError("retry", "Das hat gerade nicht geklappt. Wir versuchen es weiter.");
  }

  const age = now.getTime() - contact.wantedAt.getTime();
  const tooOld = age > (contact.wanted === "on" ? SIGN_UP_MAX_AGE_MS : REMOVAL_MAX_AGE_MS);
  const outcome = !problem ? "done" : problem.kind === "contact" || tooOld ? "failed" : "retried";
  // The answer belongs to the wish it was asked for. When that has changed
  // meanwhile the row only becomes free, with the list the address is on now.
  const mine = and(eq(newsletterContacts.id, contact.id), eq(newsletterContacts.version, contact.version));
  const settled =
    outcome !== "retried" && contact.wanted === "erased"
      ? await db.delete(newsletterContacts).where(mine).returning({ id: newsletterContacts.id })
      : await db
          .update(newsletterContacts)
          .set({
            listId,
            leasedUntil: null,
            lastError: problem?.message ?? null,
            ...(outcome === "retried"
              ? { nextAttemptAt: new Date(now.getTime() + webhookRetryDelayMs(contact.attempts)) }
              : { status: outcome }),
          })
          .where(mine)
          .returning({ id: newsletterContacts.id });
  if (settled.length === 0) {
    await db.update(newsletterContacts).set({ listId, leasedUntil: null }).where(eq(newsletterContacts.id, contact.id));
    scheduleNewsletterDrain();
  }
  // One address the service refuses says nothing about the connection.
  if (!problem) await db.update(connections).set({ lastSuccessAt: now, lastError: null }).where(eq(connections.id, connection.id));
  else if (problem.kind !== "contact") {
    await db.update(connections).set({ lastError: problem.message }).where(eq(connections.id, connection.id));
  }
  return outcome;
}

// ── In-process trigger ────────────────────────────────────────────

const globalForNewsletter = globalThis as unknown as { __platzeoNewsletterDrain?: ReturnType<typeof setTimeout> | null };

/** Soon, in this process, without anybody waiting for it. Retries are the cron's. */
export function scheduleNewsletterDrain(): void {
  // Inside a test runner the tests call the drain themselves.
  if (process.env.VITEST || globalForNewsletter.__platzeoNewsletterDrain) return;
  const timer = setTimeout(() => {
    globalForNewsletter.__platzeoNewsletterDrain = null;
    void drainNewsletter();
  }, 500);
  timer.unref?.();
  globalForNewsletter.__platzeoNewsletterDrain = timer;
}
