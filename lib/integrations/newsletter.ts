/**
 * The newsletter service of a restaurant: who is asked there to confirm, and
 * who is taken off the list.
 *
 *  - Only somebody who ticked the box of the booking form goes there. The
 *    service sends its own double opt-in mail, so a ticked box with a
 *    stranger's address subscribes nobody.
 *  - A withdrawn consent and a deleted guest are taken off the list.
 *
 * `newsletter_contacts` has one row per address with what is wanted, not a
 * list of things to do: a withdrawal replaces a sign-up that still waits,
 * and nothing can arrive in the wrong order. Not the webhook outbox, which
 * gives a delivery up after half an hour: a withdrawal is never given up
 * while the service is connected.
 *
 * The booking writes its row in its own transaction and waits for nothing
 * else. The row is sent by this process a moment later, or by the cron
 * (GET /api/cron/events, every minute).
 */
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { db, type Database } from "@/lib/db";
import { connections, newsletterContacts, restaurants } from "@/lib/db/schema";
import { guestOrigin } from "@/lib/custom-domain/active";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";
import { webhookRetryDelayMs } from "@/lib/webhooks";
import { credentialsOf } from "./connections";
import { NEWSLETTER_SERVICES } from "./newsletter-service";
import { ServiceError } from "./service-request";
import { NEWSLETTER_KINDS, isNewsletterKind } from "./services";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Conn = Pick<Tx, "execute" | "select" | "update" | "delete" | "insert">;
type Guest = { id: string; restaurantId: string; email: string; firstName: string; lastName: string };

/** Longer than the calls for one address can take. */
const LEASE_SECONDS = 120;
const BATCH = 10;
const DRAIN_BUDGET_MS = 45_000;
/** Nobody wants a confirmation mail a week after the visit was booked. */
const SIGN_UP_MAX_AGE_MS = 7 * 86_400_000;

/** Is the box of the booking form shown? Needs `restaurants` in the query. */
export const newsletterOffered = sql<boolean>`("restaurants"."newsletter_enabled" AND EXISTS (
  SELECT 1 FROM "connections" AS c
  WHERE c."restaurant_id" = "restaurants"."id" AND c."kind" IN ('brevo', 'mailchimp', 'cleverreach')
))`;

const connectionIn = (conn: Conn, restaurantId: string) =>
  conn
    .select({ id: connections.id, settings: connections.settings })
    .from(connections)
    .where(and(eq(connections.restaurantId, restaurantId), inArray(connections.kind, [...NEWSLETTER_KINDS])));

/** The guest ticked the box. Asked again within a day, the service is left alone: its mail is on its way. */
export async function wantNewsletter(conn: Conn, guest: Guest): Promise<void> {
  if (isPlaceholderEmail(guest.email)) return;
  const [connection] = await connectionIn(conn, guest.restaurantId);
  if (!connection) return;
  const person = { guestId: guest.id, firstName: guest.firstName, lastName: guest.lastName };
  await conn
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
    });
}

/**
 * The guest withdrew the consent, or is deleted (`erased`). Call it before
 * the change of the guest row: `consented` is what the row says until now.
 * Somebody who was never sent to the service is not told to it here either.
 */
export async function leaveNewsletter(conn: Conn, guest: Guest & { consented: boolean }, erased = false): Promise<void> {
  const [connection] = await connectionIn(conn, guest.restaurantId);
  if (!connection) return;
  const known = or(eq(newsletterContacts.guestId, guest.id), eq(newsletterContacts.email, guest.email.toLowerCase()));
  const mine = and(eq(newsletterContacts.connectionId, connection.id), known);
  // Never told to the service: nothing to take back.
  const unsent = await conn
    .delete(newsletterContacts)
    .where(and(mine, eq(newsletterContacts.wanted, "on"), eq(newsletterContacts.attempts, 0), eq(newsletterContacts.version, 1)))
    .returning({ id: newsletterContacts.id });
  if (unsent.length > 0) return;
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
  await conn
    .update(newsletterContacts)
    .set({ ...off, version: sql`${newsletterContacts.version} + 1` })
    .where(mine);
  if (!guest.consented || isPlaceholderEmail(guest.email)) return;
  // Subscribed before this connection was made, for example with an earlier one.
  await conn
    .insert(newsletterContacts)
    .values({ connectionId: connection.id, email: guest.email.toLowerCase(), guestId: guest.id, ...off })
    .onConflictDoNothing();
}

export type NewsletterReport = { rows: number; done: number; retried: number; failed: number };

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

  const tooOld = contact.wanted === "on" && now.getTime() - contact.wantedAt.getTime() > SIGN_UP_MAX_AGE_MS;
  const outcome = !problem ? "done" : problem.kind === "contact" || tooOld ? "failed" : "retried";
  // The answer belongs to the wish it was asked for. When that has changed
  // meanwhile the row only becomes free, with the list the address is on now.
  const mine = and(eq(newsletterContacts.id, contact.id), eq(newsletterContacts.version, contact.version));
  const settled =
    outcome === "done" && contact.wanted !== "on"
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
