/**
 * The credit of a text message. It is taken before the text leaves, in the
 * step that writes the attempt down, so two texts never share the last one.
 * It comes back once when the text did not arrive.
 *
 * The entry it is taken with keeps what is known about the text: whom it
 * went to (a key that cannot be read back), when it was last tried and how
 * it ended. The outbox is emptied after a month, the ledger is not. The
 * first end that is written down counts, whatever is reported later.
 */
import { and, eq, gte, isNull, lt, ne, or, sql } from "drizzle-orm";
import { changeCredits, payOffMissing } from "@/lib/billing/credits";
import { db } from "@/lib/db";
import { creditLedger, guestMailOutbox, organisations, tables } from "@/lib/db/schema";
import { dateStrInTz, zonedDateTime } from "@/lib/dates";
import type { Tx } from "@/lib/events";
import { SMS_PER_NUMBER, dailyCeiling } from "./rules";

export type LedgerEntry = typeof creditLedger.$inferSelect;
/** unsent: it never left. unknown: nobody ever said what became of it. */
export type TextOutcome = "delivered" | "undelivered" | "unsent" | "unknown";

const entryOf = (messageId: number) => and(eq(creditLedger.messageId, messageId), eq(creditLedger.reason, "consume"));

const lockOrg = (tx: Tx, orgId: string) =>
  tx.select({ credits: organisations.smsCredits }).from(organisations).where(eq(organisations.id, orgId)).for("update");

/**
 * The credit for one attempt, or why there must be none. A text that is
 * tried again keeps the credit it has, but the limits are asked about the
 * number and the day of this attempt. Only texts that hold a credit count.
 */
export async function reserveCredit(
  tx: Tx,
  text: { messageId: number; orgId: string; restaurantId: string; reservationId: string; kind: string; recipient: string },
  now: Date,
): Promise<"reserved" | "no_credits" | "limit" | "ceiling"> {
  // One at a time per number, across all restaurants, then per organisation.
  // Always in this order, so nobody waits in a circle.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`sms:${text.recipient}`}, 0))`);
  const [org] = await lockOrg(tx, text.orgId);
  const [held] = await tx.select().from(creditLedger).where(entryOf(text.messageId)).limit(1);
  if (!held && (!org || org.credits < 1)) return "no_credits";

  const others = and(
    eq(creditLedger.unit, "sms"),
    eq(creditLedger.reason, "consume"),
    gte(creditLedger.attemptedAt, zonedDateTime(dateStrInTz(now), "00:00")),
    ne(creditLedger.messageId, text.messageId),
    or(isNull(creditLedger.outcome), eq(creditLedger.outcome, "delivered")),
  );
  const count = async (which: ReturnType<typeof eq>) =>
    (await tx.select({ n: sql<number>`count(*)::int` }).from(creditLedger).where(and(others, which)))[0].n;
  if ((await count(eq(creditLedger.recipient, text.recipient))) >= SMS_PER_NUMBER) return "limit";
  const [{ seats }] = await tx
    .select({ seats: sql<number>`coalesce(sum(${tables.maxCapacity}), 0)::int` })
    .from(tables)
    .where(eq(tables.restaurantId, text.restaurantId));
  if ((await count(eq(creditLedger.restaurantId, text.restaurantId))) >= dailyCeiling(seats)) return "ceiling";

  if (!held) {
    await changeCredits(tx, {
      orgId: text.orgId,
      unit: "sms",
      delta: -1,
      reason: "consume",
      messageId: text.messageId,
      restaurantId: text.restaurantId,
      reservationId: text.reservationId,
      note: text.kind,
    });
  }
  await tx.update(creditLedger).set({ recipient: text.recipient, attemptedAt: now }).where(entryOf(text.messageId));
  return "reserved";
}

/**
 * Writes down how a text ended and gives the credit back unless it arrived.
 * The entry, or null when there is none or its end is known already. If the
 * pack was refunded in the meantime and too few credits were left, the
 * returned one belongs to that.
 */
export async function settleText(tx: Tx, messageId: number, outcome: TextOutcome): Promise<LedgerEntry | null> {
  const [seen] = await tx.select({ orgId: creditLedger.orgId }).from(creditLedger).where(entryOf(messageId)).limit(1);
  if (!seen) return null;
  await lockOrg(tx, seen.orgId);
  const [entry] = await tx
    .update(creditLedger)
    .set({ outcome })
    .where(and(entryOf(messageId), isNull(creditLedger.outcome)))
    .returning();
  if (!entry || outcome === "delivered") return entry ?? null;
  await changeCredits(tx, {
    orgId: entry.orgId,
    unit: "sms",
    delta: 1,
    reason: "release",
    messageId,
    restaurantId: entry.restaurantId,
    reservationId: entry.reservationId,
    note: entry.note,
  });
  await payOffMissing(tx, { orgId: entry.orgId, unit: "sms", usedBy: { messageId } });
  return entry;
}

/** A text nobody ever answered for gives its credit back after this long. seven.io gives up after 48 hours. */
export const UNANSWERED_AFTER_HOURS = 72;
/** Whom a text went to is only needed for the limit of the day. */
const FORGET_RECIPIENT_AFTER_DAYS = 3;

/**
 * The nightly job: texts whose answer got lost and that no report ever came
 * for. `last_error` stands in their row from the attempt until an answer
 * (lib/sms/drain.ts). Answers how many credits went back.
 */
export async function settleUnansweredTexts(now: Date = new Date()): Promise<number> {
  const waiting = await db
    .select({ id: guestMailOutbox.id })
    .from(guestMailOutbox)
    .where(
      and(
        eq(guestMailOutbox.channel, "sms"),
        eq(guestMailOutbox.status, "sent"),
        isNull(guestMailOutbox.delivery),
        sql`${guestMailOutbox.lastError} IS NOT NULL`,
        lt(guestMailOutbox.processedAt, new Date(now.getTime() - UNANSWERED_AFTER_HOURS * 3_600_000)),
      ),
    );
  let settled = 0;
  for (const { id } of waiting) {
    await db.transaction(async (tx) => {
      // The row first, as a report does: one of the two is first.
      const [ours] = await tx
        .update(guestMailOutbox)
        .set({ delivery: "unknown" })
        .where(and(eq(guestMailOutbox.id, id), isNull(guestMailOutbox.delivery)))
        .returning({ id: guestMailOutbox.id });
      if (ours && (await settleText(tx, id, "unknown"))) settled++;
    });
  }
  await db
    .update(creditLedger)
    .set({ recipient: null })
    .where(
      and(
        sql`${creditLedger.recipient} IS NOT NULL`,
        lt(creditLedger.attemptedAt, new Date(now.getTime() - FORGET_RECIPIENT_AFTER_DAYS * 86_400_000)),
      ),
    );
  return settled;
}
