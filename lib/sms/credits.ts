/**
 * The credit of a text message. It is taken before the text leaves, in the
 * step that writes the attempt down, so two texts never share the last one.
 * It comes back once when the text was refused or did not arrive.
 *
 * Both entries carry the id of the text's row in the outbox, and the
 * database takes each of them once per text. What a delivery report needs is
 * in the first one: the outbox is emptied after a month, the ledger is not.
 */
import { and, eq, gte, sql } from "drizzle-orm";
import { changeCredits, payOffMissing } from "@/lib/billing/credits";
import type { Database } from "@/lib/db";
import { creditLedger, organisations, tables } from "@/lib/db/schema";
import { dateStrInTz, zonedDateTime } from "@/lib/dates";
import type { Tx } from "@/lib/events";
import { dailyCeiling } from "./rules";

type Entry = typeof creditLedger.$inferSelect;

async function entryOf(tx: Tx | Database, messageId: number, reason: "consume" | "release"): Promise<Entry | null> {
  const [row] = await tx
    .select()
    .from(creditLedger)
    .where(and(eq(creditLedger.messageId, messageId), eq(creditLedger.reason, reason)))
    .limit(1);
  return row ?? null;
}

const lockOrg = (tx: Tx, orgId: string) =>
  tx.select({ credits: organisations.smsCredits }).from(organisations).where(eq(organisations.id, orgId)).for("update");

/** Has this text its credit already, from an attempt that is repeated? */
export const holdsCredit = async (tx: Tx | Database, messageId: number) => (await entryOf(tx, messageId, "consume")) !== null;

export async function reserveCredit(
  tx: Tx,
  text: { messageId: number; orgId: string; restaurantId: string; reservationId: string; kind: string },
  now: Date,
): Promise<"reserved" | "no_credits" | "ceiling"> {
  // Everything below is decided under this lock, one text at a time.
  const [org] = await lockOrg(tx, text.orgId);
  if (await holdsCredit(tx, text.messageId)) return "reserved";
  if (!org || org.credits < 1) return "no_credits";
  const [{ seats }] = await tx
    .select({ seats: sql<number>`coalesce(sum(${tables.maxCapacity}), 0)::int` })
    .from(tables)
    .where(eq(tables.restaurantId, text.restaurantId));
  const [{ sent }] = await tx
    .select({ sent: sql<number>`count(*)::int` })
    .from(creditLedger)
    .where(
      and(
        eq(creditLedger.restaurantId, text.restaurantId),
        eq(creditLedger.unit, "sms"),
        eq(creditLedger.reason, "consume"),
        gte(creditLedger.createdAt, zonedDateTime(dateStrInTz(now), "00:00")),
      ),
    );
  if (sent >= dailyCeiling(seats)) return "ceiling";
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
  return "reserved";
}

/**
 * Gives the credit back. The entry it was taken with, or null when this text
 * holds none (any more). If the pack was refunded in the meantime and too
 * few credits were left, the returned one belongs to that.
 */
export async function releaseCredit(tx: Tx, messageId: number): Promise<Entry | null> {
  const taken = await entryOf(tx, messageId, "consume");
  if (!taken) return null;
  await lockOrg(tx, taken.orgId);
  if (await entryOf(tx, messageId, "release")) return null;
  await changeCredits(tx, {
    orgId: taken.orgId,
    unit: "sms",
    delta: 1,
    reason: "release",
    messageId,
    restaurantId: taken.restaurantId,
    reservationId: taken.reservationId,
    note: taken.note,
  });
  await payOffMissing(tx, { orgId: taken.orgId, unit: "sms", usedBy: { messageId } });
  return taken;
}
