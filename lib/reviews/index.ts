/**
 * The mail after a visit that asks for a review. Off by default.
 *
 * Who gets it: guests who read in the booking form that they will be asked
 * and how to end it, which a mail of this kind needs in Germany (UWG § 7
 * Abs. 3). The form says which notice it showed and the reservation keeps
 * it. Nobody whose table was cancelled or who did not come, nobody twice in
 * 90 days, nobody who ended these mails.
 *
 * Everybody else is asked the same way. Nothing here looks at how the visit
 * went, and no question comes before the link.
 *
 * Queued by the reminder cron, sent by the outbox (lib/events/mail), and
 * everything above is asked again right before it leaves. The 90 days count
 * from the mail that was sent: one that was dropped uses nothing up.
 */
import { and, eq, gte, inArray, isNull, lt, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { db, type Database } from "@/lib/db";
import { guests, reservations, restaurants, reviewMailSettings } from "@/lib/db/schema";
import { ARCHIVED_STATUS } from "@/lib/billing/gate";
import { addDaysStr, dateStrInTz, zonedDateTime } from "@/lib/dates";
import { recordEvent, shortGuestName, type Tx } from "@/lib/events";
import { queueReservationMail } from "@/lib/events/mail/guest-queue";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";
import { appBaseUrl } from "@/lib/security";
import { signedId } from "@/lib/signed-id";
import { REVIEW_EVERY_DAYS, REVIEW_NOTICES, reviewDueAt, type ReviewSettings } from "./rules";

const DAY = 86_400_000;
/** A mail that could not be queued in time (the cron stood still) is not sent days later. */
const CATCH_UP_MS = DAY;

export async function loadReviewSettings(restaurantId: string, conn: Database | Tx = db): Promise<ReviewSettings> {
  const [row] = await conn
    .select({ enabled: reviewMailSettings.enabled, url: reviewMailSettings.url, sendAt: reviewMailSettings.sendAt })
    .from(reviewMailSettings)
    .where(eq(reviewMailSettings.restaurantId, restaurantId))
    .limit(1);
  return row ?? { enabled: false, url: "", sendAt: "next_day" };
}

export async function saveReviewSettings(tx: Tx, restaurantId: string, next: ReviewSettings): Promise<void> {
  const values = { ...next, updatedAt: new Date() };
  await tx
    .insert(reviewMailSettings)
    .values({ restaurantId, ...values })
    .onConflictDoUpdate({ target: reviewMailSettings.restaurantId, set: values });
}

/** Visits their guest may be asked about right now. `except`: the mail that asks, which does not stand in its own way. */
const mayBeAsked = (now: Date, except?: number) =>
  and(
    eq(reviewMailSettings.enabled, true),
    ne(reviewMailSettings.url, ""),
    notInArray(restaurants.status, ["suspended", ARCHIVED_STATUS]),
    // Many restaurants never mark a visit as over.
    inArray(reservations.status, ["confirmed", "seated", "completed"]),
    inArray(reservations.reviewNotice, [...REVIEW_NOTICES]),
    isNull(guests.reviewEndedAt),
    or(isNull(guests.reviewAskedAt), lt(guests.reviewAskedAt, new Date(now.getTime() - REVIEW_EVERY_DAYS * DAY))),
    // One mail at a time: an earlier one that still waits comes first.
    sql`NOT EXISTS (
      SELECT 1 FROM guest_mail_outbox o JOIN reservations visit ON visit.id = o.entity_id
      WHERE visit.guest_id = ${guests.id} AND o.kind = 'reservation.review' AND o.status = 'pending'
        ${except === undefined ? sql`` : sql`AND o.id < ${except}`}
    )`,
  );

const visits = (conn: Database | Tx) =>
  conn
    .select({ reservation: reservations, email: guests.email, sendAt: reviewMailSettings.sendAt })
    .from(reservations)
    .innerJoin(guests, eq(guests.id, reservations.guestId))
    .innerJoin(restaurants, eq(restaurants.id, reservations.restaurantId))
    .innerJoin(reviewMailSettings, eq(reviewMailSettings.restaurantId, restaurants.id));

/** Queues the mails that are due. */
export async function queueReviewMails(now: Date = new Date()): Promise<number> {
  const today = dateStrInTz(now);
  const rows = await visits(db)
    .where(and(gte(reservations.date, addDaysStr(today, -4)), lte(reservations.date, today), mayBeAsked(now)))
    .orderBy(reservations.id);

  let queued = 0;
  for (const { reservation, email, sendAt } of rows) {
    if (isPlaceholderEmail(email)) continue;
    const startsAt = zonedDateTime(reservation.date, reservation.time.slice(0, 5));
    const late = now.getTime() - reviewDueAt({ startsAt, durationMinutes: reservation.durationMinutes }, sendAt).getTime();
    if (late < 0 || late > CATCH_UP_MS) continue;
    await db.transaction(async (tx) => {
      // Of two visits, or two runs at once, one gets the mail: the guest is
      // locked first, then asked about again.
      await tx.select({ id: guests.id }).from(guests).where(eq(guests.id, reservation.guestId)).for("update");
      const [still] = await visits(tx).where(and(eq(reservations.id, reservation.id), mayBeAsked(now)));
      if (still && (await queueReservationMail(tx, "reservation.review", still.reservation, { now })) !== null) queued++;
    });
  }
  return queued;
}

/** Right before the mail leaves: is everything still so? `mailId`: its row in the outbox. */
export async function mayAskNow(
  mailId: number,
  visit: Pick<typeof reservations.$inferSelect, "id" | "date" | "time">,
  now: Date,
): Promise<boolean> {
  const [still] = await visits(db).where(
    and(eq(reservations.id, visit.id), eq(reservations.date, visit.date), eq(reservations.time, visit.time), mayBeAsked(now, mailId)),
  );
  return !!still;
}

/** The mail is out: the 90 days begin. */
export async function noteAsked(tx: Tx, reservationId: string, at: Date): Promise<void> {
  await tx
    .update(guests)
    .set({ reviewAskedAt: at })
    .where(inArray(guests.id, tx.select({ id: reservations.guestId }).from(reservations).where(eq(reservations.id, reservationId))));
}

// ── The link that ends these mails ────────────────────────────────

const link = signedId("review-mails-end:v1");

/**
 * The page with the button; `api` is the address mail programs call
 * themselves (RFC 8058). `ownOrigin`: the restaurant's own name while it has
 * one (lib/custom-domain).
 */
export function reviewEndUrls(slug: string, guestId: string, ownOrigin: string | null): { page: string; api: string } | null {
  const token = link.token(guestId);
  if (!token) return null;
  const query = `?token=${encodeURIComponent(token)}`;
  return { page: `${ownOrigin ?? `${appBaseUrl()}/${slug}`}/manage/reviews${query}`, api: `${appBaseUrl()}/api/booking/${slug}/reviews/end${query}` };
}

/** The guest a link belongs to, at this restaurant, also after the record it was made for went into another. */
export async function guestOfReviewLink(slug: string, token: string) {
  const guestId = link.idOf(token);
  if (!guestId) return null;
  const [row] = await db
    .select({ guest: guests })
    .from(guests)
    .innerJoin(restaurants, eq(restaurants.id, guests.restaurantId))
    .where(and(eq(restaurants.slug, slug), or(eq(guests.id, guestId), sql`${guests.mergedIds} ? ${guestId}`)))
    .limit(1);
  return row?.guest ?? null;
}

export async function endReviewMails(guest: typeof guests.$inferSelect): Promise<void> {
  await db.transaction(async (tx) => {
    const [ended] = await tx
      .update(guests)
      .set({ reviewEndedAt: new Date() })
      .where(and(eq(guests.id, guest.id), isNull(guests.reviewEndedAt)))
      .returning({ id: guests.id });
    if (!ended) return;
    await recordEvent(
      { guest },
      { action: "guest.reviews_ended", restaurantId: guest.restaurantId, entity: { type: "guest", id: guest.id, label: shortGuestName(guest) } },
      tx,
    );
  });
}
