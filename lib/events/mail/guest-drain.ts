/**
 * Sends the mails and texts to guests that are waiting in
 * `guest_mail_outbox`. What follows is about mails. A text is the other way
 * round (sendText below): one that may have left is never sent again.
 *
 * The same design as the mails to restaurants (drain.ts): the row is written
 * in the transaction of the booking (guest-queue.ts), every server process
 * looks right after a commit, and the cron job every minute is the net
 * under it.
 *
 * A mail goes out once:
 *  - a worker claims one row at a time (`SKIP LOCKED`), so two never have
 *    the same one;
 *  - the claim runs out after five minutes, so a process that dies frees its
 *    row. No attempt can take that long (the timeouts in lib/email/
 *    transport.ts);
 *  - a mail that left right before the process died, and was not marked yet,
 *    goes out again with the same Message-ID and the same links, which is
 *    how mail servers and mail programs recognise a copy. SMTP has no better
 *    answer to that moment;
 *  - mails about the same booking go out one after the other, in the order
 *    they were queued, and each is checked against the booking as it is by
 *    then (guest-rules.ts).
 *
 * A failed attempt is repeated with growing pauses until the mail is of no
 * use any more (guest-kinds.ts). An address the server refuses for good is
 * not tried again. Either way the restaurant finds an entry in its activity
 * log and a line in the reservation (guest-failure.ts).
 */
import { createHash } from "crypto";
import { and, eq, lt, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { guestMailOutbox } from "@/lib/db/schema";
import { reportError } from "@/lib/error-report";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { buildGuestText, numberKey, type BuiltText } from "@/lib/sms/build";
import { holdsCredit, releaseCredit, reserveCredit } from "@/lib/sms/credits";
import { tellOwners } from "@/lib/sms/owners";
import { SMS_PER_NUMBER } from "@/lib/sms/rules";
import { sendSms } from "@/lib/sms/seven";
import { deliverMail, type Delivery, type MailMessage } from "@/lib/email/transport";
import type { AuditAction } from "../catalogue";
import { recordEvent } from "../record";
import { buildGuestMail, type BuiltGuestMail, type GuestMailRow, type MailLog } from "./guest-build";
import { guestMailName, pauseMs } from "./guest-kinds";

const CLAIM_SECONDS = 300;
/** Mails on their way at the same time, per drain. */
const WORKERS = 4;
/** A drain stops taking new rows after this long; the next one goes on. */
const RUN_FOR_MS = 45_000;

export type GuestMailReport = {
  sent: number;
  skipped: number;
  /** Attempts that failed and are repeated. */
  retried: number;
  /** Refused for good, or not delivered in time. */
  failed: number;
};

export type GuestMailSender = (mail: MailMessage) => Promise<Delivery>;

async function claim(now: Date): Promise<GuestMailRow | null> {
  const at = sql`${now.toISOString()}::timestamptz`;
  // Not before the earlier mails about the same booking are settled. The
  // mails of a guest account have no order to keep: a sign-in link is of no
  // use after a quarter of an hour and waits for nothing. The most urgent
  // first, so it does not wait behind a hundred reminders either.
  const result = await db.execute(sql`
    WITH due AS MATERIALIZED (
      SELECT o.id FROM guest_mail_outbox o
      WHERE o.status = 'pending'
        AND o.next_attempt_at <= ${at}
        AND (o.claimed_until IS NULL OR o.claimed_until <= ${at})
        AND (o.kind LIKE 'account.%' OR NOT EXISTS (
          SELECT 1 FROM guest_mail_outbox earlier
          WHERE earlier.entity_id = o.entity_id AND earlier.channel = o.channel AND earlier.status = 'pending' AND earlier.id < o.id
        ))
      ORDER BY o.expires_at, o.id
      LIMIT 1
      FOR UPDATE OF o SKIP LOCKED
    )
    UPDATE guest_mail_outbox m
    SET attempts = m.attempts + 1, claimed_until = ${at} + make_interval(secs => ${CLAIM_SECONDS})
    FROM due WHERE m.id = due.id
    RETURNING m.id
  `);
  const [claimed] = result as unknown as { id: number | string }[];
  if (!claimed) return null;
  const [row] = await db.select().from(guestMailOutbox).where(eq(guestMailOutbox.id, Number(claimed.id))).limit(1);
  return row ?? null;
}

/**
 * The row, as long as it is still this worker's: a later claim counts one
 * attempt more. A text is marked as sent while its request runs.
 */
const mine = (row: GuestMailRow, status: "pending" | "sent" = "pending") =>
  and(eq(guestMailOutbox.id, row.id), eq(guestMailOutbox.attempts, row.attempts), eq(guestMailOutbox.status, status));

/** Whatever a settled row held about a person goes with it. */
const settled = (now: Date) => ({ payload: {}, claimedUntil: null, processedAt: now });

async function markSent(row: GuestMailRow, built: Extract<BuiltGuestMail, { message: unknown }>, now: Date) {
  // The mail is out. A database that is away for a moment must not make it
  // go out again, so this is worth more than one try.
  for (let attempt = 1; ; attempt++) {
    try {
      await db.transaction(async (tx) => {
        // The booking first, the outbox last: the order of every change that
        // queues a mail, so the two can never wait for each other.
        await built.onSent?.(tx, now);
        await tx
          .update(guestMailOutbox)
          .set({ status: "sent", reason: null, lastError: null, about: built.about ?? row.about, ...settled(now) })
          .where(and(eq(guestMailOutbox.id, row.id), eq(guestMailOutbox.status, "pending")));
      });
      return;
    } catch (err) {
      if (attempt >= 5) throw err;
      await new Promise((resolve) => setTimeout(resolve, attempt * 500));
    }
  }
}

/** The entry for a mail that could not even be built: which booking, without the guest's name. */
const LOG_WITHOUT_NAME: Record<string, { action: AuditAction; type: string }> = {
  reservation: { action: "reservation.mail_failed", type: "reservation" },
  signup: { action: "event.signup.mail_failed", type: "event_signup" },
  event: { action: "event.signup.mail_failed", type: "event_signup" },
  activity: { action: "resource.booking.mail_failed", type: "resource_booking" },
  waitlist: { action: "waitlist.mail_failed", type: "waitlist_entry" },
  loyalty: { action: "loyalty.card.mail_failed", type: "loyalty_card" },
};

async function giveUp(
  row: GuestMailRow,
  log: MailLog | undefined,
  why: { status: "failed" | "expired"; reason: "refused" | "broken" | null; error: string | null },
  now: Date,
  from: "pending" | "sent" = "pending",
) {
  const sms = row.channel === "sms";
  const because =
    why.reason === "refused"
      ? sms ? "die Nummer wurde abgelehnt" : "die Adresse wurde abgelehnt"
      : why.reason === "broken"
        ? "ein Fehler bei Platzeo"
        : sms ? "sie wurde nicht rechtzeitig angenommen" : "der Mailserver hat sie nicht rechtzeitig angenommen";
  // Both or none: a guest who is erased meanwhile waits for this, and then
  // finds the entry that names them (lib/guests/anonymise.ts).
  const gaveUp = await db.transaction(async (tx) => {
    const updated = await tx
      .update(guestMailOutbox)
      .set({ status: why.status, reason: why.reason, lastError: why.error, ...settled(now) })
      .where(mine(row, from))
      .returning({ id: guestMailOutbox.id });
    if (updated.length === 0) return false;
    if (sms) await releaseCredit(tx, row.id);
    if (!row.restaurantId) return true;
    const plain = sms ? { action: "reservation.sms_failed" as const, type: "reservation" } : LOG_WITHOUT_NAME[row.kind.split(".")[0]];
    const action = log?.action ?? plain?.action;
    if (!action) return true;
    await recordEvent(
      { system: "cron" },
      {
        action,
        restaurantId: row.restaurantId,
        entity: log?.entity ?? { type: plain.type, id: row.entityId },
        summary: `${sms ? "SMS" : "E-Mail"} „${guestMailName(row.kind)}“ nicht zugestellt, ${because}${log ? `: ${log.entity.label}` : ""}`,
        meta: { [sms ? "sms" : "mail"]: row.kind },
        ...(log?.date ? { realtime: { date: log.date } } : {}),
      },
      tx,
    );
    return true;
  });
  // A refused address or a full mailbox is the recipient's. No mail server to
  // talk to, or a mail that cannot be built, is ours.
  if (gaveUp && (why.reason === "broken" || row.reason === "away" || row.reason === "broken")) {
    reportError(new Error("gave up a guest mail"), {
      source: "mail",
      mailKind: row.kind,
      restaurantId: row.restaurantId,
      note: why.error,
    });
  }
  if (gaveUp) console.error(`[mail] gave up a guest mail (${row.kind}, row ${row.id}): ${why.reason ?? why.status}`);
}

/** Later again. Not later than the moment it is given up, so that is noticed in time. */
async function retry(
  row: GuestMailRow,
  why: { error: string; reason?: "away" | "broken" },
  now: Date,
  from: "pending" | "sent" = "pending",
) {
  const next = Math.min(now.getTime() + pauseMs(row.kind, row.attempts), Math.max(row.expiresAt.getTime(), now.getTime()));
  await db
    .update(guestMailOutbox)
    .set({
      status: "pending",
      processedAt: null,
      nextAttemptAt: new Date(next),
      claimedUntil: null,
      lastError: why.error,
      reason: why.reason ?? null,
    })
    .where(mine(row, from));
}

/**
 * The booking was deleted while its mail was being built: the link in it has
 * nothing to point to any more. The next look sees that and lets the mail go.
 * It must not wait for it, the cancellation is behind it in the queue.
 */
function deletedMeanwhile(err: unknown): boolean {
  const e = err as { code?: unknown; cause?: { code?: unknown } } | null;
  return (e?.cause?.code ?? e?.code) === "23503";
}

/** Stays the same however often this row is sent, and says nothing about it. */
function messageIdOf(row: GuestMailRow): string {
  const from = process.env.SMTP_FROM || process.env.SMTP_USER || "";
  const domain = /@([a-z0-9.-]+)/i.exec(from)?.[1] ?? "platzeo.de";
  const id = createHash("sha256").update(`${row.id}|${row.dedupeKey}|${row.createdAt.getTime()}`).digest("hex");
  return `<${id.slice(0, 40)}@${domain}>`;
}

/**
 * What was not sent does not count: its key is free, so the same message can
 * be queued again if it becomes true again.
 */
async function skip(row: GuestMailRow, reason: string, now: Date) {
  await db.transaction(async (tx) => {
    const updated = await tx
      .update(guestMailOutbox)
      .set({
        status: "skipped",
        reason,
        dedupeKey: sql`left(${guestMailOutbox.dedupeKey}, 180) || ':' || ${guestMailOutbox.id}`,
        ...settled(now),
      })
      .where(mine(row))
      .returning({ id: guestMailOutbox.id });
    if (updated.length > 0 && row.channel === "sms") await releaseCredit(tx, row.id);
  });
}

/**
 * One text. The provider can be asked nothing afterwards, and a second text
 * is worse than a missing one. So the attempt is written down before the
 * request, together with the credit: the text counts as sent from there on.
 * Only an answer that says it did not leave takes that back. Without an
 * answer, or when this process dies, it stays sent and waits for its report
 * (lib/sms/report.ts).
 */
async function sendText(row: GuestMailRow, clock: () => Date, report: GuestMailReport): Promise<void> {
  const now = clock();
  const built = await buildGuestText(row, now);
  if (!("skip" in built) && row.expiresAt <= now) {
    report.failed += 1;
    return giveUp(row, built.log, { status: "expired", reason: null, error: row.lastError }, now);
  }
  if ("skip" in built) {
    report.skipped += 1;
    return skip(row, built.skip, now);
  }
  const start = await startText(row, built, now);
  if (start === "taken") return;
  if (start !== "started") {
    report.skipped += 1;
    await skip(row, start, now);
    if (start !== "limit") await tellOwners(built, start, now);
    return;
  }
  const result = await sendSms(built.message);
  switch (result.state) {
    case "accepted":
    case "lost":
      report.sent += 1;
      await db
        .update(guestMailOutbox)
        .set({ payload: {}, ...(result.state === "accepted" ? { providerId: result.id, lastError: null } : { lastError: result.error }) })
        .where(mine(row, "sent"));
      return;
    case "refused":
      report.failed += 1;
      return giveUp(row, built.log, { status: "failed", reason: "refused", error: result.error }, clock(), "sent");
    case "later":
      report.retried += 1;
      return retry(row, { error: result.error, reason: "away" }, clock(), "sent");
  }
}

/** Takes the credit and writes the attempt down, or says why the text must not go out. */
async function startText(
  row: GuestMailRow,
  built: Exclude<BuiltText, { skip: unknown }>,
  now: Date,
): Promise<"started" | "taken" | "no_credits" | "limit" | "ceiling"> {
  // Counted once per text, not per attempt, and for all restaurants together:
  // nobody can fill somebody's phone by booking with their number.
  const again = await holdsCredit(db, row.id);
  if (!again && !(await rateLimitDb(`sms:number:${numberKey(built.message.to)}`, SMS_PER_NUMBER, 86_400_000)).ok) return "limit";
  return db.transaction(async (tx) => {
    const [ours] = await tx.select({ id: guestMailOutbox.id }).from(guestMailOutbox).where(mine(row)).for("update");
    if (!ours) return "taken";
    const credit = await reserveCredit(
      tx,
      { messageId: row.id, orgId: built.orgId, restaurantId: built.restaurant.id, reservationId: built.reservationId, kind: row.kind },
      now,
    );
    if (credit !== "reserved") return credit;
    await tx
      .update(guestMailOutbox)
      .set({ status: "sent", reason: null, about: built.about, claimedUntil: null, processedAt: now })
      .where(mine(row));
    return "started";
  });
}

/** One claimed row. Answers whether there is a mail server to talk to. */
async function sendRow(row: GuestMailRow, send: GuestMailSender, clock: () => Date, report: GuestMailReport): Promise<boolean> {
  if (row.channel === "sms") {
    await sendText(row, clock, report);
    // The provider of the texts being away holds up no mail.
    return true;
  }
  const now = clock();
  const built = await buildGuestMail(row, now);
  if ("skip" in built) {
    report.skipped += 1;
    await skip(row, built.skip, now);
    return true;
  }
  if (row.expiresAt <= now) {
    report.failed += 1;
    await giveUp(row, built.log, { status: "expired", reason: null, error: row.lastError }, now);
    return true;
  }

  const message = await built.message();
  if (!message) {
    report.skipped += 1;
    return true;
  }
  const result = await send({ ...message, messageId: messageIdOf(row) });
  if (result.ok) {
    await markSent(row, built, clock());
    report.sent += 1;
    return true;
  }
  if (result.permanent) {
    report.failed += 1;
    await giveUp(row, built.log, { status: "failed", reason: "refused", error: result.error }, clock());
    return true;
  }
  report.retried += 1;
  await retry(row, { error: result.error, ...(result.unreachable ? { reason: "away" as const } : {}) }, clock());
  return !result.unreachable;
}

/**
 * Send everything that is due. Never throws. `now` and `send` are for the
 * tests. When the mail server is away the drain stops: the rows it did not
 * get to stay due and go out as soon as the server answers again.
 */
export async function drainGuestMail(options: { now?: Date; send?: GuestMailSender } = {}): Promise<GuestMailReport> {
  const report: GuestMailReport = { sent: 0, skipped: 0, retried: 0, failed: 0 };
  const send = options.send ?? deliverMail;
  const clock = () => options.now ?? new Date();
  const until = performance.now() + RUN_FOR_MS;
  let away = false;

  const worker = async () => {
    while (!away && performance.now() < until) {
      const row = await claim(clock());
      if (!row) return;
      try {
        if (!(await sendRow(row, send, clock, report))) away = true;
      } catch (err) {
        if (deletedMeanwhile(err) && row.attempts <= 2) {
          await db.update(guestMailOutbox).set({ claimedUntil: null }).where(mine(row));
          continue;
        }
        console.error(`[mail] could not send guest mail ${row.id} (${row.kind}):`, err);
        const now = clock();
        if (row.expiresAt > now) await retry(row, { error: "could not be built or marked", reason: "broken" }, now);
        else {
          report.failed += 1;
          await giveUp(row, undefined, { status: "expired", reason: "broken", error: "could not be built" }, now);
        }
      }
    }
  };
  const results = await Promise.allSettled(Array.from({ length: WORKERS }, worker));
  for (const result of results) {
    if (result.status === "rejected") console.error("[mail] guest mail drain failed:", result.reason);
  }
  return report;
}

/** Settled rows are deleted by the nightly job after this many days. */
export const GUEST_MAIL_RETENTION_DAYS = 30;

export async function pruneGuestMail(now: Date = new Date()): Promise<number> {
  const before = new Date(now.getTime() - GUEST_MAIL_RETENTION_DAYS * 86_400_000);
  const rows = await db
    .delete(guestMailOutbox)
    .where(lt(guestMailOutbox.createdAt, before))
    .returning({ id: guestMailOutbox.id });
  return rows.length;
}
