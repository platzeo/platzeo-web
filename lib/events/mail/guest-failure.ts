/**
 * What the reservation drawer says about a mail the guest did not get, and
 * sending it again.
 */
import { and, desc, eq, ne } from "drizzle-orm";
import { db, type Database } from "@/lib/db";
import { guestMailOutbox, reservations } from "@/lib/db/schema";
import { reservationStart } from "@/lib/manage-links";
import { loadReservationForMail } from "./guest-build";
import type { GuestMailKind } from "./guest-kinds";
import { queueReservationMail } from "./guest-queue";
import { stillTrue } from "./guest-rules";

export type FailedGuestMail = {
  kind: GuestMailKind;
  /** The guest's address as it is now: the one the next attempt goes to. */
  address: string;
  /** refused: the address was turned down. late: the mail server did not take it in time. */
  reason: "refused" | "late";
  queuedAt: Date;
};

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * The mail that is missing in the guest's inbox, or null. Only the newest
 * one counts, only while it is true, and only before the visit: a later
 * mail that arrived tells the guest what stands.
 */
export async function failedGuestMail(
  reservationId: string,
  now: Date = new Date(),
  conn: Database | Tx = db,
): Promise<FailedGuestMail | null> {
  const [last] = await conn
    .select()
    .from(guestMailOutbox)
    .where(
      and(eq(guestMailOutbox.entityId, reservationId), eq(guestMailOutbox.channel, "mail"), ne(guestMailOutbox.status, "skipped")),
    )
    .orderBy(desc(guestMailOutbox.id))
    .limit(1);
  if (!last || (last.status !== "failed" && last.status !== "expired")) return null;
  const found = await loadReservationForMail(reservationId, conn);
  if (!found || reservationStart(found.reservation) <= now) return null;
  const kind = last.kind as GuestMailKind;
  if (!stillTrue({ kind, about: last.about }, found.state)) return null;
  return {
    kind,
    address: found.guest.email,
    reason: last.status === "failed" ? "refused" : "late",
    queuedAt: last.createdAt,
  };
}

export type GuestTextState = {
  kind: GuestMailKind;
  /**
   * sent: the provider took it and has not said yet whether it arrived.
   * unconfirmed: it was handed over and the provider's answer is missing.
   * unknown: that answer never came.
   */
  state: "waiting" | "sent" | "unconfirmed" | "delivered" | "unknown" | "failed";
};

/** The newest text to the guest of this reservation, for the drawer. */
export async function lastGuestText(reservationId: string): Promise<GuestTextState | null> {
  const [last] = await db
    .select({
      kind: guestMailOutbox.kind,
      status: guestMailOutbox.status,
      delivery: guestMailOutbox.delivery,
      lastError: guestMailOutbox.lastError,
    })
    .from(guestMailOutbox)
    .where(
      and(eq(guestMailOutbox.entityId, reservationId), eq(guestMailOutbox.channel, "sms"), ne(guestMailOutbox.status, "skipped")),
    )
    .orderBy(desc(guestMailOutbox.id))
    .limit(1);
  if (!last) return null;
  const state =
    last.status === "pending" ? "waiting" : last.status !== "sent" || last.delivery === "undelivered" ? "failed" : (last.delivery ?? (last.lastError ? "unconfirmed" : "sent"));
  return { kind: last.kind as GuestMailKind, state };
}

/** The same mail is sent again at most this often. */
const RESEND_EVERY_MS = 60_000;

export type Resend =
  | { queued: number; mail: FailedGuestMail }
  /** Nothing is missing (any more): somebody else sent it, or it is no longer true. */
  | { queued: null; retryAfter?: number };

/**
 * Queues the missing mail again. One at a time per reservation: of two
 * people who press the button at once, the second finds the mail on its way.
 */
export function resendGuestMail(reservationId: string): Promise<Resend> {
  return db.transaction(async (tx) => {
    await tx.select({ id: reservations.id }).from(reservations).where(eq(reservations.id, reservationId)).for("update");
    const now = new Date();
    const mail = await failedGuestMail(reservationId, now, tx);
    const found = mail && (await loadReservationForMail(reservationId, tx));
    if (!mail || !found) return { queued: null };
    const wait = mail.queuedAt.getTime() + RESEND_EVERY_MS - now.getTime();
    if (wait > 0) return { queued: null, retryAfter: Math.ceil(wait / 1000) };
    // What a move or a reopened request said about before is not kept. The
    // mail for the state as it is tells the guest what counts.
    const kind =
      mail.kind === "reservation.changed" || mail.kind === "reservation.reopened"
        ? found.reservation.status === "confirmed"
          ? "reservation.confirmed"
          : "reservation.received"
        : mail.kind;
    const queued = await queueReservationMail(tx, kind, found.reservation, { again: true, moment: now, now });
    return queued === null ? { queued } : { queued, mail };
  });
}

/** Waits until the mail server has answered, for a person at the screen. */
export async function outcomeOf(rowId: number, waitMs = 8_000): Promise<"sent" | "failed" | "waiting" | "skipped"> {
  const until = Date.now() + waitMs;
  for (;;) {
    const [row] = await db
      .select({ status: guestMailOutbox.status, lastError: guestMailOutbox.lastError })
      .from(guestMailOutbox)
      .where(eq(guestMailOutbox.id, rowId))
      .limit(1);
    if (row?.status === "sent") return "sent";
    // Not true any more by the time it was its turn, or the guest is erased.
    if (!row || row.status === "skipped") return "skipped";
    if (row.status !== "pending") return "failed";
    // Tried and not taken: it is tried again by itself.
    if (row.lastError || Date.now() > until) return "waiting";
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}
