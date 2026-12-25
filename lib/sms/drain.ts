/**
 * Sends the texts that wait in `guest_mail_outbox`, apart from the mails
 * (lib/events/mail/guest-drain.ts): workers and time of their own, so a
 * provider that is slow holds up no mail.
 *
 * The provider can be asked nothing afterwards, and a second text is worse
 * than a missing one. So the attempt is written down before the request,
 * together with the credit: the text counts as sent from there on. Only an
 * answer that says it did not leave takes that back. Without an answer, or
 * when this process dies, it stays sent and waits for its report
 * (report.ts); after three days without one the credit goes back
 * (credits.ts).
 */
import { db } from "@/lib/db";
import { guestMailOutbox } from "@/lib/db/schema";
import { claim, giveUp, mine, retry, runWorkers, skip, type GuestMailReport } from "@/lib/events/mail/guest-drain";
import type { GuestMailRow } from "@/lib/events/mail/guest-build";
import { buildGuestText, numberKey, type BuiltText } from "./build";
import { reserveCredit } from "./credits";
import { tellOwners } from "./owners";
import { sendSms } from "./seven";

/** Texts on their way at the same time, per drain. */
const WORKERS = 2;
/** In the row from the attempt until the answer; a text that keeps it was never answered for. */
const NO_ANSWER = "no answer yet";

async function sendText(row: GuestMailRow, clock: () => Date, report: GuestMailReport): Promise<void> {
  const now = clock();
  const built = await buildGuestText(row, now);
  if ("skip" in built) {
    report.skipped += 1;
    return skip(row, built.skip, now);
  }
  if (row.expiresAt <= now) {
    report.failed += 1;
    return giveUp(row, built.log, { status: "expired", reason: null, error: row.lastError }, now);
  }
  const start = await startText(row, built, now);
  if (start === "taken") return;
  if (start !== "reserved") {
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
    case "duplicate":
      report.skipped += 1;
      return skip(row, "duplicate", clock(), "sent");
    case "refused":
      report.failed += 1;
      return giveUp(row, built.log, { status: "failed", reason: "refused", error: result.error }, clock(), "sent");
    case "later":
      report.retried += 1;
      return retry(row, { error: result.error, reason: "away" }, clock(), "sent");
  }
}

/** Takes the credit and writes the attempt down, or says why the text must not go out. */
function startText(row: GuestMailRow, built: Exclude<BuiltText, { skip: unknown }>, now: Date) {
  return db.transaction(async (tx) => {
    const [ours] = await tx.select({ id: guestMailOutbox.id }).from(guestMailOutbox).where(mine(row)).for("update");
    if (!ours) return "taken" as const;
    const credit = await reserveCredit(
      tx,
      {
        messageId: row.id,
        orgId: built.orgId,
        restaurantId: built.restaurant.id,
        reservationId: built.reservationId,
        kind: row.kind,
        recipient: numberKey(built.message.to),
      },
      now,
    );
    if (credit === "reserved") {
      await tx
        .update(guestMailOutbox)
        .set({ status: "sent", reason: null, about: built.about, lastError: NO_ANSWER, claimedUntil: null, processedAt: now })
        .where(mine(row));
    }
    return credit;
  });
}

/** Sends everything that is due. Never throws. `now` is for the tests. */
export function drainGuestTexts(options: { now?: Date } = {}): Promise<GuestMailReport> {
  const clock = () => options.now ?? new Date();
  return runWorkers(WORKERS, clock, () => claim(clock(), "sms"), async (row, report) => {
    await sendText(row, clock, report);
    return true;
  });
}
