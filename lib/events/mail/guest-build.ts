/**
 * One mail to a guest, built when it is sent and not when it was queued:
 * the names, the visit, the language and the address are read from the
 * booking as it is now, and a mail that is no longer true is dropped
 * (guest-rules.ts).
 *
 * The links in a mail are derived from its outbox row with a key of the
 * server, so a mail that has to be sent a second time carries the same
 * links, and the database never holds a link that works.
 */
import { createHmac } from "crypto";
import { and, eq, isNull, lt } from "drizzle-orm";
import { db, type Database } from "@/lib/db";
import {
  bookingVerifications,
  eventSignups,
  events,
  guestAccounts,
  guestMailOutbox,
  guests,
  paymentAttempts,
  reservationManageTokens,
  reservations,
  waitlistEntries,
  resourceBookingManageTokens,
  resourceBookings,
  resources,
  restaurants,
} from "@/lib/db/schema";
import { ARCHIVED_STATUS } from "@/lib/billing/gate";
import { dateStrInTz, timeStrInTz, zonedDateTime } from "@/lib/dates";
import {
  bookingCancelledMail,
  bookingChangedMail,
  bookingConfirmedMail,
  bookingDeclinedMail,
  bookingExpiredMail,
  bookingPendingMail,
  bookingReminderMail,
  bookingUnansweredMail,
  bookingVerificationMail,
  changeDeclinedMail,
  eventSignupCancelledMail,
  eventSignupConfirmedMail,
  guestMagicLinkMail,
  guestPasswordResetMail,
  resourceBookingCancelledMail,
  resourceBookingConfirmedMail,
  type SendReservationEmailParams,
} from "@/lib/email";
import { guestTyped, withGuestTyped } from "@/lib/email/guest-typed";
import { guestAccountDeletedMail, guestFirstPasswordMail, guestPasswordChangedMail } from "@/lib/email/account-mails";
import { eventCancelledMail, eventMovedMail, eventSignupCancelledByRestaurantMail } from "@/lib/email/event-notices";
import { eventTimeRange } from "@/lib/email/event-time";
import { formatEmailDate } from "@/lib/email/templates";
import { notConfirmedMail } from "@/lib/email/not-confirmed";
import { paymentLinkMail } from "@/lib/email/payment-link";
import { reservationReopenedMail } from "@/lib/email/reservation-reopened";
import { reviewMail } from "@/lib/email/review";
import { waitlistMail } from "@/lib/email/waitlist";
import { calendarFile, calendarLinks, type CalendarVisit } from "@/lib/calendar-file";
import { entryLabel } from "@/lib/waitlist/label";
import { waitlistUrl } from "@/lib/waitlist/link";
import { resourceBookingCancelledByRestaurantMail } from "@/lib/email/resource-booking-cancelled";
import type { MailMessage } from "@/lib/email/transport";
import { guestAccountLang } from "@/lib/guest-account-texts";
import { guestAccountIsVerified, issueMagicLinkToken } from "@/lib/guest-auth";
import { guestLangOf, withGuestLang } from "@/lib/guest-language";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";
import { ownOriginOf } from "@/lib/custom-domain/active";
import { eventSignupManageUrl, manageUrl } from "@/lib/manage-links";
import { paymentsConfigured } from "@/lib/payments/config";
import { feeIsDue, guestHasUntil } from "@/lib/payments/fee-due";
import { cancelledPaymentText } from "@/lib/payments/guest-texts";
import { openAttempt, paymentOfReservation, termsOf } from "@/lib/payments/store";
import { feeLink, paymentPageUrl } from "@/lib/payments/token";
import { ticketCode, ticketImageUrl } from "@/lib/tickets/code";
import { sellerName } from "@/lib/tickets/seller";
import { formatRestaurantAddress } from "@/lib/restaurant-address";
import { restaurantOrigin } from "@/lib/restaurant-url";
import { bookingLinksMail } from "@/lib/email/booking-links";
import { bookingsAhead } from "./guest-links";
import { resolveBookingLang } from "@/lib/booking-errors";
import { visitDay } from "@/lib/reminder-time";
import { loadReviewSettings, mayAskNow, noteAsked, reviewEndUrls } from "@/lib/reviews";
import { appBaseUrl, generateSecureToken, hashToken } from "@/lib/security";
import type { AuditAction } from "../catalogue";
import { shortDate, shortGuestName } from "../diff";
import { reservationLabel } from "../reservations";
import type { VoucherMailPayload } from "@/lib/vouchers/mail";
import { CONFIRM_WITHIN_MS, type GuestMailKind } from "./guest-kinds";
import {
  activitySnapshot,
  reservationKey,
  signupSnapshot,
  visitKey,
  type ActivitySnapshot,
  type SeriesNote,
  type SignupSnapshot,
  type WaitlistSnapshot,
} from "./guest-queue";
import { moneyMail, ticketMoney } from "./guest-money";
import { decide, type EarlierMail } from "./guest-rules";
import { ownTextsFor } from "./guest-texts/store";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

export type GuestMailRow = typeof guestMailOutbox.$inferSelect;

/** The entry for the activity log when a message cannot be delivered. */
export type MailLog = { action: AuditAction; entity: { type: string; id: string; label: string }; date?: string };

export type BuiltGuestMail =
  /** Nothing to send any more. */
  | { skip: "outdated" | "told" | "gone" | "no_address" | "locked" }
  | {
      /** Null: the mail was called off since it was claimed. */
      message: () => Promise<MailMessage | null>;
      /** The visit the mail names, when it is not the one it was queued for. */
      about?: string;
      /** In the transaction that marks the mail as sent. */
      onSent?: (tx: Tx, now: Date) => Promise<void>;
      log?: MailLog;
    };

type Payload = {
  previous?: string;
  previousPartySize?: number;
  byGuest?: boolean;
  /** The restaurant said yes to a change. */
  change?: boolean;
  /** An offer to the waitlist the restaurant took back. */
  withdrawn?: boolean;
  /** The offer to the waitlist the mail is about. */
  offerId?: string;
  ending?: "declined" | "guest" | "expired";
  lang?: string;
  again?: boolean;
  refundId?: string;
  attemptId?: string;
  declined?: boolean;
  selfSignup?: boolean;
  snapshot?: Record<string, unknown>;
  series?: SeriesNote;
};

// ── Links ─────────────────────────────────────────────────────────

/** The token of the link in this mail: the same one each time the mail is built. */
export function linkToken(scope: string): string {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) return generateSecureToken(32);
  // A key of its own, so a token of this kind is never valid anywhere else.
  const key = createHmac("sha256", secret).update("platzeo:guest-mail-link:v1").digest();
  return createHmac("sha256", key).update(scope).digest("base64url");
}

/** `ownOrigin`: the restaurant's own name while it has one (lib/custom-domain). */
type LinkedRestaurant = { slug: string; ownOrigin: string | null };

async function reservationManageLink(row: GuestMailRow, to: LinkedRestaurant, reservationId: string): Promise<string> {
  const token = linkToken(`reservation:${reservationId}:${row.id}`);
  await db
    .insert(reservationManageTokens)
    .values({ reservationId, token: hashToken(token) })
    .onConflictDoNothing({ target: reservationManageTokens.token });
  return manageUrl(to.slug, "reservation", token, to.ownOrigin);
}

async function activityManageLink(row: GuestMailRow, to: LinkedRestaurant, bookingId: string): Promise<string> {
  const token = linkToken(`activity:${bookingId}:${row.id}`);
  await db
    .insert(resourceBookingManageTokens)
    .values({ bookingId, token: hashToken(token) })
    .onConflictDoNothing({ target: resourceBookingManageTokens.token });
  return manageUrl(to.slug, "resource", token, to.ownOrigin);
}

// ── What every mail of a restaurant needs ─────────────────────────

async function loadRestaurant(id: string | null) {
  if (!id) return null;
  const [row] = await db
    .select({
      id: restaurants.id,
      name: restaurants.name,
      slug: restaurants.slug,
      address: restaurants.address,
      city: restaurants.city,
      phone: restaurants.phone,
      // The contact address from the profile, which is also where an answer
      // to the mail goes. Never the address somebody signs in with: without
      // a contact address there is no Reply-To.
      email: restaurants.email,
      bookingLanguage: restaurants.bookingLanguage,
      impressum: restaurants.impressum,
      status: restaurants.status,
      statusBeforeArchive: restaurants.statusBeforeArchive,
    })
    .from(restaurants)
    .where(eq(restaurants.id, id))
    .limit(1);
  return row ? { ...row, ownOrigin: await ownOriginOf(row.slug) } : null;
}

type Restaurant = NonNullable<Awaited<ReturnType<typeof loadRestaurant>>>;

/** Locked by the platform: nobody of the team can see a booking there. */
export const lockedByPlatform = (r: Pick<Restaurant, "status" | "statusBeforeArchive">) =>
  r.status === "suspended" || (r.status === ARCHIVED_STATUS && r.statusBeforeArchive === "suspended");

/** The earlier mails about the same thing, oldest first; for a text, the earlier texts. */
export async function earlierMessages(row: GuestMailRow): Promise<EarlierMail[]> {
  if (!row.entityId) return [];
  return db
    .select({
      kind: guestMailOutbox.kind,
      about: guestMailOutbox.about,
      status: guestMailOutbox.status,
      processedAt: guestMailOutbox.processedAt,
    })
    .from(guestMailOutbox)
    .where(
      and(eq(guestMailOutbox.entityId, row.entityId), eq(guestMailOutbox.channel, row.channel), lt(guestMailOutbox.id, row.id)),
    )
    .orderBy(guestMailOutbox.id);
}

export const inQuestion = (row: GuestMailRow, payload = row.payload as Payload) => ({
  kind: row.kind as GuestMailKind,
  about: row.about,
  createdAt: row.createdAt,
  again: payload.again,
  previous: payload.previous,
});

const canMail = (email: string | null | undefined): email is string =>
  !!email && email.includes("@") && !isPlaceholderEmail(email);

/** What a mail about money needs, whatever was booked. */
const paymentCommon = (restaurant: Restaurant, guest: { email: string; firstName: string; lastName: string }, lang: "de" | "en") => ({
  restaurantId: restaurant.id,
  to: guest.email,
  guestName: `${guest.firstName} ${guest.lastName}`.trim(),
  restaurantName: restaurant.name,
  restaurantPhone: restaurant.phone,
  restaurantEmail: restaurant.email,
  lang,
});
const moneyContext = (restaurant: Restaurant, payload: Payload, now: Date) => ({
  refundId: payload.refundId,
  origin: restaurant.ownOrigin ?? restaurantOrigin(restaurant.slug),
  now,
});

// ── Reservations ──────────────────────────────────────────────────

/** A reservation with what decides whether a mail about it is still true. */
export async function loadReservationForMail(reservationId: string, conn: Database | Tx = db) {
  const [found] = await conn
    .select({ reservation: reservations, guest: guests })
    .from(reservations)
    .innerJoin(guests, eq(guests.id, reservations.guestId))
    .where(eq(reservations.id, reservationId))
    .limit(1);
  if (!found) return null;
  const [open] = await conn
    .select({ id: bookingVerifications.id })
    .from(bookingVerifications)
    .where(and(eq(bookingVerifications.reservationId, reservationId), isNull(bookingVerifications.verifiedAt)))
    .limit(1);
  return {
    ...found,
    openVerificationId: open?.id ?? null,
    state: { status: found.reservation.status, about: reservationKey(found.reservation), awaitingGuest: !!open, awaitingPayment: found.reservation.waitingFor === "payment" },
  };
}

/** What the mail says about a card or a deposit: the terms again, or what became of it. */
async function paymentNote(kind: GuestMailKind, reservationId: string, lang: "de" | "en"): Promise<string | null> {
  const terms = kind === "reservation.confirmed" || kind === "reservation.received";
  if ((!terms && kind !== "reservation.cancelled" && kind !== "reservation.declined") || !paymentsConfigured()) return null;
  const payment = await paymentOfReservation(reservationId);
  if (!payment) return null;
  if (!terms) return cancelledPaymentText(payment, lang);
  return payment.status === "secured" || payment.status === "paid" ? ((await termsOf(db, payment.id))?.terms.text ?? null) : null;
}

async function buildReservation(row: GuestMailRow, now: Date): Promise<BuiltGuestMail> {
  const [found, restaurant] = await Promise.all([
    row.entityId ? loadReservationForMail(row.entityId) : null,
    loadRestaurant(row.restaurantId),
  ]);
  if (!found || !restaurant || found.reservation.restaurantId !== restaurant.id) return { skip: "gone" };
  const { openVerificationId, state } = found;
  const guest = withGuestTyped(found.guest, "firstName", "lastName");
  const reservation = {
    ...withGuestTyped(found.reservation, "occasion", "notes"),
    customFields: found.reservation.customFields?.map((f) => withGuestTyped(f, "value")) ?? null,
  };
  if (!canMail(guest.email)) return { skip: "no_address" };

  const kind = row.kind as GuestMailKind;
  const payload = row.payload as Payload;
  const earlier = await earlierMessages(row);
  const decision = decide(inQuestion(row, payload), state, earlier);
  if (!decision.send) return { skip: decision.reason };

  const mindsLock = kind === "reservation.reminder" || kind === "reservation.unanswered" || kind === "reservation.review";
  // "The team looks forward to your visit" and "the restaurant was reminded"
  // would both be untrue. Queued again by the cron if it is unlocked in time.
  if (mindsLock && lockedByPlatform(restaurant)) return { skip: "locked" };

  const lang = guestLangOf({ lang: payload.lang ?? reservation.lang }, restaurant.bookingLanguage);
  // The page a link opens is in the language of the mail.
  const link = <T extends string | undefined>(url: T): T => withGuestLang(url, { lang: payload.lang ?? reservation.lang });

  const params: SendReservationEmailParams = {
    guestEmail: guest.email,
    guestFirstName: guest.firstName,
    guestLastName: guest.lastName,
    restaurantName: restaurant.name,
    restaurantAddress: formatRestaurantAddress(restaurant.address, restaurant.city),
    restaurantPhone: restaurant.phone || "",
    restaurantId: restaurant.id,
    restaurantEmail: restaurant.email,
    date: reservation.date,
    time: reservation.time,
    partySize: reservation.partySize,
    lang,
    occasion: reservation.occasion,
    notes: reservation.notes,
    customFields: reservation.customFields,
    day: visitDay(reservation.date, now),
    series: payload.series,
    payment: await paymentNote(kind, reservation.id, lang),
  };
  const withLink = async () => ({
    ...params,
    manageUrl: link(await reservationManageLink(row, restaurant, reservation.id)),
  });
  const calendarOf = (manageUrl: string | null, method: "REQUEST" | "CANCEL") => {
    const visit: CalendarVisit = {
      id: reservation.id,
      sequence: reservation.revision,
      date: reservation.date,
      time: reservation.time,
      durationMinutes: reservation.durationMinutes,
      partySize: reservation.partySize,
      restaurantName: restaurant.name,
      address: params.restaurantAddress,
      phone: restaurant.phone,
      manageUrl,
      lang,
    };
    const from = process.env.SMTP_FROM || process.env.SMTP_USER || "";
    const to = { from, to: guest.email, toName: `${guest.firstName} ${guest.lastName}`.trim() };
    return { visit, calendar: { method, content: calendarFile(visit, method, to, now) } };
  };
  /** With the manage link and, once the visit stands, its calendar entry. */
  const withCalendar = async () => {
    const mail = await withLink();
    if (reservation.status !== "confirmed") return mail;
    const { visit, calendar } = calendarOf(mail.manageUrl, "REQUEST");
    const file = mail.manageUrl.replace("/manage?", "/manage/calendar?");
    return { ...mail, calendar, calendarLinks: { ...calendarLinks(visit), file } };
  };
  // A guest who was never told "confirmed" has no entry to take out.
  const hadEntry =
    earlier.some((m) => m.status === "sent" && ["reservation.confirmed", "reservation.changed"].includes(m.kind)) ||
    !earlier.some((m) => m.kind === "reservation.received" || m.kind === "reservation.verify");

  const built = (message: () => Promise<MailMessage>, onSent?: (tx: Tx, now: Date) => Promise<void>): BuiltGuestMail => ({
    message,
    onSent,
    about: state.about,
    log: {
      action: "reservation.mail_failed",
      entity: { type: "reservation", id: reservation.id, label: reservationLabel(reservation, guest) },
      date: reservation.date,
    },
  });
  switch (kind) {
    case "reservation.verify": {
      if (!openVerificationId) return { skip: "outdated" };
      return built(
        async () => {
          const token = linkToken(`verify:${openVerificationId}`);
          await db
            .update(bookingVerifications)
            .set({ token: hashToken(token) })
            .where(and(eq(bookingVerifications.id, openVerificationId), isNull(bookingVerifications.verifiedAt)));
          return bookingVerificationMail({
            ...params,
            guestName: `${guest.firstName} ${guest.lastName}`.trim(),
            verifyUrl: link(`${restaurant.ownOrigin ?? `${appBaseUrl()}/${restaurant.slug}`}/verify?token=${encodeURIComponent(token)}`),
          });
        },
        // The time to confirm starts now that the guest can.
        async (tx, at) => {
          await tx
            .update(bookingVerifications)
            .set({ expiresAt: new Date(at.getTime() + CONFIRM_WITHIN_MS) })
            .where(and(eq(bookingVerifications.id, openVerificationId), isNull(bookingVerifications.verifiedAt)));
        },
      );
    }
    case "reservation.confirmed":
      return built(async () =>
        bookingConfirmedMail({ ...(await withCalendar()), own: await ownTextsFor(restaurant.id, "confirmation", lang) }),
      );
    case "reservation.received":
      return built(async () => bookingPendingMail(await withLink()));
    case "reservation.declined":
      return built(() => bookingDeclinedMail(params));
    case "reservation.cancelled":
      return built(async () =>
        bookingCancelledMail({
          ...params,
          own: await ownTextsFor(restaurant.id, "cancellation", lang),
          ...(hadEntry ? { calendar: calendarOf(null, "CANCEL").calendar } : {}),
        }),
      );
    case "reservation.changed": {
      const [previousDate, previousTime] = (decision.previous ?? payload.previous ?? state.about).split("T");
      const { previousPartySize, byGuest } = payload;
      return built(async () =>
        bookingChangedMail({
          ...(await withCalendar()),
          previousDate,
          previousTime,
          // Named where it is part of what changed.
          previousPartySize: previousPartySize === reservation.partySize ? undefined : previousPartySize,
          byGuest,
        }),
      );
    }
    case "reservation.reopened":
      return built(() => reservationReopenedMail({ ...params, time: params.time.slice(0, 5), lang, ending: payload.ending }));
    case "reservation.unconfirmed":
      return built(() =>
        notConfirmedMail({
          kind: "reservation",
          restaurantId: restaurant.id,
          to: guest.email,
          guestName: `${guest.firstName} ${guest.lastName}`.trim(),
          restaurantName: restaurant.name,
          restaurantPhone: restaurant.phone,
          restaurantEmail: restaurant.email,
          date: reservation.date,
          time: reservation.time.slice(0, 5),
          partySize: reservation.partySize,
          lang,
        }),
      );
    case "reservation.reminder":
      return built(async () => {
        const mail = await withLink();
        return bookingReminderMail({
          ...mail,
          comingUrl: `${mail.manageUrl}&coming=1`,
          own: await ownTextsFor(restaurant.id, "reminder", lang),
        });
      });
    case "reservation.review": {
      const settings = await loadReviewSettings(restaurant.id);
      const end = reviewEndUrls(restaurant.slug, guest.id, restaurant.ownOrigin);
      if (!end || !(await mayAskNow(row.id, reservation, now))) return { skip: "outdated" };
      const mail = async () => ({
        ...(await reviewMail({
          restaurantId: restaurant.id,
          to: guest.email,
          guestName: `${guest.firstName} ${guest.lastName}`.trim(),
          restaurantName: restaurant.name,
          restaurantPhone: restaurant.phone,
          restaurantEmail: restaurant.email,
          date: reservation.date,
          time: reservation.time.slice(0, 5),
          partySize: reservation.partySize,
          reviewUrl: settings.url,
          endUrl: link(end.page),
          lang,
          own: await ownTextsFor(restaurant.id, "review", lang),
        })),
        unsubscribeUrl: end.api,
      });
      return built(mail, (tx, at) => noteAsked(tx, reservation.id, at));
    }
    case "reservation.change_declined":
      return built(async () => changeDeclinedMail(await withLink()));
    case "reservation.unanswered":
      return built(async () => bookingUnansweredMail(await withLink()));
    case "reservation.expired":
      return built(() => bookingExpiredMail({ ...params, bookingUrl: link(restaurant.ownOrigin ?? restaurantOrigin(restaurant.slug)) }));
    case "reservation.charged": {
      const [attempt] = payload.attemptId
        ? await db.select().from(paymentAttempts).where(eq(paymentAttempts.id, payload.attemptId))
        : [];
      const accepted = attempt && (await termsOf(db, attempt.paymentId));
      // Taken back meanwhile: the money goes back, and that has a mail of its own.
      if (!accepted || attempt.state !== "succeeded" || attempt.withdrawnAt) return { skip: "outdated" };
      return built(() =>
        paymentLinkMail({
          restaurantId: restaurant.id,
          to: guest.email,
          guestName: `${guest.firstName} ${guest.lastName}`.trim(),
          restaurantName: restaurant.name,
          restaurantPhone: restaurant.phone,
          restaurantEmail: restaurant.email,
          restaurantAddress: formatRestaurantAddress(restaurant.address, restaurant.city),
          lang,
          visit: zonedDateTime(reservation.date, reservation.time.slice(0, 5)),
          kind: "charged",
          cents: attempt.amount,
          cancelled: reservation.status === "cancelled",
          byGuest: attempt.guestAskedAt !== null,
          accepted: { text: accepted.terms.text, at: accepted.acceptedAt },
        }),
      );
    }
    case "reservation.pay":
    case "reservation.invited":
    case "reservation.unpaid":
    case "reservation.refund": {
      const common = {
        ...paymentCommon(restaurant, guest, lang),
        visit: zonedDateTime(reservation.date, reservation.time.slice(0, 5)),
        changedTo: payload.change ? reservation.partySize : null,
      };
      const mail = await moneyMail(kind, { type: "reservation", id: reservation.id }, common, moneyContext(restaurant, payload, now));
      return mail ? built(mail) : { skip: "outdated" };
    }
    case "reservation.fee": {
      const payment = await paymentOfReservation(reservation.id);
      const attempt = payment && (await openAttempt(db, payment.id));
      if (!payment || !attempt) return { skip: "outdated" };
      const origin = restaurant.ownOrigin ?? restaurantOrigin(restaurant.slug);
      const common = { ...paymentCommon(restaurant, guest, lang), visit: zonedDateTime(reservation.date, reservation.time.slice(0, 5)) };
      if (attempt.purpose !== "collect" || attempt.withdrawnAt || !feeIsDue(payment, reservation) || !attempt.expiresAt || attempt.expiresAt <= now) {
        return { skip: "outdated" };
      }
      // Seven days, counted from this mail.
      const until = guestHasUntil(now);
      return built(
        () =>
          paymentLinkMail({
            ...common,
            kind: "fee",
            cents: attempt.amount,
            cancelled: reservation.status === "cancelled",
            until,
            url: paymentPageUrl(origin, feeLink(attempt, until), lang),
          }),
        async (tx) => {
          await tx
            .update(paymentAttempts)
            .set({ expiresAt: until })
            .where(and(eq(paymentAttempts.id, attempt.id), eq(paymentAttempts.state, "open")));
        },
      );
    }
    default:
      return { skip: "gone" };
  }
}

// ── The waitlist ──────────────────────────────────────────────────

/** The entry is deleted already; its facts came along and go when the mail is sent. */
async function closedWaitlist(row: GuestMailRow, restaurant: Restaurant | null, left: WaitlistSnapshot | undefined): Promise<BuiltGuestMail> {
  if (!restaurant || !left || !row.entityId) return { skip: "gone" };
  const entry = withGuestTyped(left, "firstName", "lastName");
  return {
    message: () =>
      waitlistMail({
        kind: "closed",
        restaurantId: restaurant.id,
        to: entry.email,
        guestName: `${entry.firstName} ${entry.lastName}`.trim(),
        restaurantName: restaurant.name,
        restaurantPhone: restaurant.phone,
        restaurantEmail: restaurant.email,
        date: entry.date,
        timeFrom: entry.timeFrom.slice(0, 5),
        timeTo: entry.timeTo.slice(0, 5),
        partySize: entry.partySize,
        lang: guestLangOf(entry, restaurant.bookingLanguage),
      }),
    log: {
      action: "waitlist.mail_failed",
      entity: { type: "waitlist_entry", id: row.entityId, label: entryLabel(entry) },
      date: entry.date,
    },
  };
}

async function buildWaitlist(row: GuestMailRow, now: Date): Promise<BuiltGuestMail> {
  const restaurant = await loadRestaurant(row.restaurantId);
  const payload = row.payload as Payload;
  if (row.kind === "waitlist.closed") return closedWaitlist(row, restaurant, payload.snapshot as WaitlistSnapshot | undefined);
  const [found] = row.entityId
    ? await db
        .select({ entry: waitlistEntries, offer: reservations })
        .from(waitlistEntries)
        .leftJoin(reservations, eq(reservations.id, waitlistEntries.reservationId))
        .where(eq(waitlistEntries.id, row.entityId))
        .limit(1)
    : [];
  if (!restaurant || !found || found.entry.restaurantId !== restaurant.id) return { skip: "gone" };
  const { offer } = found;
  const entry = withGuestTyped(found.entry, "firstName", "lastName");
  const decision = decide(inQuestion(row, payload), { status: entry.status, about: row.about ?? "" }, []);
  if (!decision.send) return { skip: decision.reason };
  const offering = row.kind === "waitlist.offer";
  if (offering && (!offer?.offeredUntil || offer.offeredUntil <= now)) return { skip: "outdated" };
  // The mail about an earlier offer was stuck: the next one has its own.
  if (offering && payload.offerId && payload.offerId !== offer?.id) return { skip: "outdated" };
  const url = withGuestLang(waitlistUrl(restaurant.slug, entry.id, restaurant.ownOrigin), entry);
  if (!url) return { skip: "gone" };

  const lang = guestLangOf(entry, restaurant.bookingLanguage);
  const until = offering ? offer!.offeredUntil! : null;
  const clock = until && `${timeStrInTz(until)}${lang === "de" ? " Uhr" : ""}`;
  return {
    message: () =>
      waitlistMail({
        kind: offering ? "offer" : row.kind === "waitlist.joined" ? "joined" : "ended",
        restaurantId: restaurant.id,
        to: entry.email,
        guestName: `${entry.firstName} ${entry.lastName}`.trim(),
        restaurantName: restaurant.name,
        restaurantPhone: restaurant.phone,
        restaurantEmail: restaurant.email,
        date: entry.date,
        timeFrom: (offering ? offer!.time : entry.timeFrom).slice(0, 5),
        timeTo: (offering ? offer!.time : entry.timeTo).slice(0, 5),
        partySize: entry.partySize,
        until: until
          ? dateStrInTz(until) === dateStrInTz(now)
            ? clock!
            : `${formatEmailDate(dateStrInTz(until), lang)}, ${clock}`
          : undefined,
        withdrawn: payload.withdrawn,
        url,
        lang,
      }),
    log: {
      action: "waitlist.mail_failed",
      entity: { type: "waitlist_entry", id: entry.id, label: entryLabel(entry) },
      date: entry.date,
    },
  };
}

// ── Event sign-ups ────────────────────────────────────────────────

type SignupEvent = { title: string; startsAt: Date; endsAt: Date; signupPriceCents?: number | null; refundHours?: number; movedAt?: Date | null };

async function buildSignup(row: GuestMailRow, now: Date): Promise<BuiltGuestMail> {
  const restaurant = await loadRestaurant(row.restaurantId);
  if (!restaurant || !row.entityId) return { skip: "gone" };
  const payload = row.payload as Payload;
  const signupId = row.entityId;
  const log = (label: string) => ({
    action: "event.signup.mail_failed" as const,
    entity: { type: "event_signup", id: signupId, label },
  });

  type Facts = { signup: SignupSnapshot & { id: string }; event: SignupEvent; status: string | null };
  let facts: Facts;
  if (payload.snapshot) {
    // The sign-up is deleted, alone or with its event.
    const s = payload.snapshot as SignupSnapshot;
    facts = {
      signup: { ...s, id: signupId },
      event: { title: s.title, startsAt: new Date(s.startsAt), endsAt: new Date(s.endsAt) },
      status: null,
    };
  } else {
    const [found] = await db
      .select({ signup: eventSignups, event: events })
      .from(eventSignups)
      .innerJoin(events, eq(events.id, eventSignups.eventId))
      .where(and(eq(eventSignups.id, signupId), eq(events.restaurantId, restaurant.id)))
      .limit(1);
    if (!found) return { skip: "gone" };
    facts = {
      signup: { ...signupSnapshot(found.signup, found.event), id: signupId },
      event: found.event,
      status: found.signup.status,
    };
  }
  const { event } = facts;
  const signup = withGuestTyped(facts.signup, "firstName", "lastName");
  const to = signup.email.trim();
  if (!canMail(to)) return { skip: "no_address" };

  const about = visitKey(event.startsAt);
  let previous: string | null = null;
  // A guest who signs up a second time is told that the first one stands,
  // confirmed or still open. One that waits for its payment has a mail of
  // its own (`signup.pay`).
  if (facts.status !== null) {
    const status = payload.again && row.kind === "signup.confirmed" && facts.status === "pending" ? "confirmed" : facts.status;
    const decision = decide(inQuestion(row, payload), { status, about }, await earlierMessages(row));
    if (!decision.send) return { skip: decision.reason };
    previous = decision.previous ?? null;
  }

  const lang = guestLangOf({ lang: payload.lang ?? signup.lang }, restaurant.bookingLanguage);
  const common = {
    to,
    guestName: `${signup.firstName} ${signup.lastName}`.trim(),
    restaurantName: restaurant.name,
    restaurantPhone: restaurant.phone || "",
    restaurantId: restaurant.id,
    restaurantEmail: restaurant.email,
    partySize: signup.partySize,
    lang,
  };
  const ofEvent = { eventTitle: event.title, eventStartsAt: event.startsAt, eventEndsAt: event.endsAt };
  const built = (message: () => Promise<MailMessage>): BuiltGuestMail => ({
    message,
    about,
    log: log(`${shortGuestName(signup)}, ${event.title}`),
  });

  const kind = row.kind as GuestMailKind;
  const stands = kind === "signup.confirmed" || kind === "signup.moved";
  const dated = { start: event.startsAt, refundHours: event.refundHours ?? 0, movedAt: event.movedAt ?? null };
  const money = await ticketMoney({ type: "signup", id: signupId }, stands ? dated : null, lang);
  const manageUrl = withGuestLang(eventSignupManageUrl(restaurant.slug, signup.id, restaurant.ownOrigin), { lang: payload.lang ?? signup.lang });
  switch (kind) {
    case "signup.pay":
    case "signup.refund": {
      const about = { ...paymentCommon(restaurant, { ...signup, email: to }, lang), visit: event.startsAt, title: event.title };
      const mail = await moneyMail(kind, { type: "signup", id: signupId }, about, moneyContext(restaurant, payload, now));
      return mail ? built(mail) : { skip: "outdated" };
    }
    case "signup.confirmed":
      return built(() =>
        eventSignupConfirmedMail({
          ...common,
          ...ofEvent,
          restaurantAddress: formatRestaurantAddress(restaurant.address, restaurant.city),
          priceCents: event.signupPriceCents,
          paid: money.paid,
          note: money.note,
          // For the door, on a list that is ticked off.
          codeUrl: money.paid ? ticketImageUrl(restaurant.slug, ticketCode(signup.id)) : null,
          seller: money.paid ? sellerName(restaurant) : null,
          manageUrl,
          repeated: payload.again,
        }),
      );
    case "signup.moved":
      return built(() => eventMovedMail({ ...common, ...ofEvent, previous, note: money.note, manageUrl }));
    case "event.cancelled":
      return built(() => eventCancelledMail({ ...common, ...ofEvent, note: money.note }));
    case "signup.cancelled":
      return built(() => eventSignupCancelledMail({ ...common, ...ofEvent, note: money.note }));
    case "signup.removed":
      return built(() => eventSignupCancelledByRestaurantMail({ ...common, ...ofEvent, note: money.note }));
    case "signup.unconfirmed":
      return built(() =>
        notConfirmedMail({
          ...common,
          kind: "signup",
          title: event.title,
          date: dateStrInTz(event.startsAt),
          time: eventTimeRange(event.startsAt, event.endsAt),
        }),
      );
    default:
      return { skip: "gone" };
  }
}

// ── Activity bookings ─────────────────────────────────────────────

async function buildActivity(row: GuestMailRow, now: Date): Promise<BuiltGuestMail> {
  const restaurant = await loadRestaurant(row.restaurantId);
  if (!restaurant || !row.entityId) return { skip: "gone" };
  const bookingId = row.entityId;
  const payload = row.payload as Payload;

  let facts: ActivitySnapshot;
  let priceCents = 0;
  let refundHours = 0;
  if (payload.snapshot) {
    facts = payload.snapshot as ActivitySnapshot;
  } else {
    const [found] = await db
      .select({ booking: resourceBookings, resource: resources, guest: guests })
      .from(resourceBookings)
      .innerJoin(resources, eq(resources.id, resourceBookings.resourceId))
      .innerJoin(guests, eq(guests.id, resourceBookings.guestId))
      .where(and(eq(resourceBookings.id, bookingId), eq(resourceBookings.restaurantId, restaurant.id)))
      .limit(1);
    if (!found) return { skip: "gone" };
    const { booking, resource, guest } = found;
    const state = { status: booking.status, about: visitKey(booking.startsAt), awaitingPayment: booking.waitingFor === "payment" };
    const decision = decide(inQuestion(row, payload), state, await earlierMessages(row));
    if (!decision.send) return { skip: decision.reason };
    priceCents = booking.priceCents;
    refundHours = resource.cancellationHours;
    facts = activitySnapshot(guest, resource.name, booking);
  }
  if (!canMail(facts.email)) return { skip: "no_address" };
  facts = withGuestTyped(facts, "firstName", "lastName");

  const startsAt = new Date(facts.startsAt);
  const endsAt = new Date(facts.endsAt);
  const lang = guestLangOf(facts, restaurant.bookingLanguage);
  const params = {
    to: facts.email,
    guestName: `${facts.firstName} ${facts.lastName}`.trim(),
    restaurantName: restaurant.name,
    restaurantPhone: restaurant.phone || "",
    restaurantId: restaurant.id,
    restaurantEmail: restaurant.email,
    resourceName: facts.resourceName,
    startsAt,
    endsAt,
    partySize: facts.partySize,
    lang,
  };
  const date = dateStrInTz(startsAt);
  const built = (message: () => Promise<MailMessage>): BuiltGuestMail => ({
    message,
    about: visitKey(startsAt),
    log: {
      action: "resource.booking.mail_failed",
      entity: {
        type: "resource_booking",
        id: bookingId,
        label: `${shortGuestName(facts)}, ${facts.resourceName}, ${shortDate(date)} ${timeStrInTz(startsAt)} Uhr`,
      },
      date,
    },
  });

  const kind = row.kind as GuestMailKind;
  const confirms = kind === "activity.confirmed" || kind === "activity.received";
  const money = await ticketMoney({ type: "activity", id: bookingId }, confirms ? { start: startsAt, refundHours, movedAt: null } : null, lang);
  switch (kind) {
    case "activity.invited":
    case "activity.unpaid":
    case "activity.refund": {
      const about = { ...paymentCommon(restaurant, facts, lang), visit: startsAt, title: facts.resourceName };
      const mail = await moneyMail(kind, { type: "activity", id: bookingId }, about, moneyContext(restaurant, payload, now));
      return mail ? built(mail) : { skip: "outdated" };
    }
    case "activity.confirmed":
    case "activity.received":
      return built(async () =>
        resourceBookingConfirmedMail({
          ...params,
          priceCents,
          paid: money.paid,
          note: money.note,
          seller: money.paid ? sellerName(restaurant) : null,
          manageUrl: withGuestLang(await activityManageLink(row, restaurant, bookingId), facts),
          pending: row.kind === "activity.received",
        }),
      );
    case "activity.cancelled":
      return built(() => resourceBookingCancelledMail({ ...params, note: money.note }));
    case "activity.removed":
      return built(() => resourceBookingCancelledByRestaurantMail({ ...params, note: money.note, declined: payload.declined === true }));
    case "activity.unconfirmed":
      return built(() =>
        notConfirmedMail({
          ...params,
          kind: "activity",
          title: facts.resourceName,
          date,
          time: `${timeStrInTz(startsAt)}–${timeStrInTz(endsAt)}`,
        }),
      );
    default:
      return { skip: "gone" };
  }
}

// ── Loyalty cards and guest accounts ──────────────────────────────

/** The links a guest asked for again (app/api/booking/[slug]/links). */
async function buildLinks(row: GuestMailRow, now: Date): Promise<BuiltGuestMail> {
  const { email, lang } = row.payload as { email?: string; lang?: string };
  const restaurant = await loadRestaurant(row.restaurantId);
  if (!restaurant) return { skip: "gone" };
  if (!canMail(email)) return { skip: "no_address" };
  const ahead = await bookingsAhead(restaurant.id, email, now);
  if (ahead.length === 0) return { skip: "outdated" };
  return {
    message: async () => {
      const bookings = [];
      for (const { kind, id, ...facts } of ahead) {
        const url =
          kind === "reservation"
            ? await reservationManageLink(row, restaurant, id)
            : kind === "resource"
              ? await activityManageLink(row, restaurant, id)
              : eventSignupManageUrl(restaurant.slug, id, restaurant.ownOrigin);
        if (url) bookings.push({ ...facts, url: withGuestLang(url, { lang }) });
      }
      return bookingLinksMail({
        restaurantId: restaurant.id,
        to: email,
        restaurantName: restaurant.name,
        restaurantPhone: restaurant.phone,
        restaurantEmail: restaurant.email,
        lang: resolveBookingLang(lang),
        bookings,
      });
    },
  };
}

async function buildCard(row: GuestMailRow): Promise<BuiltGuestMail> {
  if (!row.entityId) return { skip: "gone" };
  const cardId = row.entityId;
  const { cardMail } = await import("@/lib/loyalty/card-mail");
  const card = await cardMail(cardId, { selfSignup: (row.payload as Payload).selfSignup });
  if (!card) return { skip: "gone" };
  if (!canMail(card.email)) return { skip: "no_address" };
  return {
    message: card.message,
    log: { action: "loyalty.card.mail_failed", entity: { type: "loyalty_card", id: cardId, label: card.label } },
  };
}

async function buildVoucher(row: GuestMailRow): Promise<BuiltGuestMail> {
  if (!row.entityId) return { skip: "gone" };
  const id = row.entityId;
  const { giftSent, voucherMail } = await import("@/lib/vouchers/mail");
  const { withdrawalMail } = await import("@/lib/vouchers/withdrawal");
  const mail = row.kind === "voucher.withdrawal" ? await withdrawalMail(id) : await voucherMail(row.kind as GuestMailKind, id, row.payload as VoucherMailPayload);
  if ("skip" in mail) return mail;
  if (!canMail(mail.to)) return { skip: "no_address" };
  return {
    message: mail.message,
    log: { action: "voucher.mail_failed", entity: { type: "voucher", id, label: mail.label } },
    ...(row.kind === "voucher.gift" ? { onSent: (tx, now) => giftSent(tx, id, now) } : {}),
  };
}

/**
 * The token for a sign-in or password link, unless the password was changed
 * since the mail was asked for: that ends the row (endWaitingLinks), and the
 * lock on it decides which of the two came first.
 */
function linkIfStillWanted(row: GuestMailRow, accountId: string, purpose: "magic" | "verify" | "reset"): Promise<string | null> {
  return db.transaction(async (tx) => {
    const [waiting] = await tx
      .select({ id: guestMailOutbox.id })
      .from(guestMailOutbox)
      .where(and(eq(guestMailOutbox.id, row.id), eq(guestMailOutbox.status, "pending")))
      .for("update");
    return waiting ? issueMagicLinkToken(accountId, purpose, tx) : null;
  });
}

async function buildAccount(row: GuestMailRow): Promise<BuiltGuestMail> {
  const payload = row.payload as {
    purpose?: "magic" | "verify";
    byResetLink?: boolean;
    email?: string;
    firstName?: string;
    lang?: string | null;
    cardsDeleted?: number;
  };
  if (row.kind === "account.deleted") {
    const { email, firstName = "", lang, cardsDeleted = 0 } = payload;
    if (!canMail(email)) return { skip: "no_address" };
    return { message: () => guestAccountDeletedMail({ email, firstName: guestTyped(firstName), lang, cardsDeleted }) };
  }

  const [account] = row.entityId
    ? await db
        .select({
          id: guestAccounts.id,
          email: guestAccounts.email,
          firstName: guestAccounts.firstName,
          locale: guestAccounts.locale,
          passwordHash: guestAccounts.passwordHash,
          emailVerifiedAt: guestAccounts.emailVerifiedAt,
        })
        .from(guestAccounts)
        .where(eq(guestAccounts.id, row.entityId))
        .limit(1)
    : [];
  if (!account) return { skip: "gone" };
  const lang = guestAccountLang(account.locale);
  const base = { email: account.email, firstName: guestTyped(account.firstName), lang };

  // The token of a link is made here, not when the link was asked for: its
  // quarter of an hour starts when the mail leaves, and none is stored in
  // the outbox. Built from the configured address, never from a Host header.
  switch (row.kind as GuestMailKind) {
    case "account.link": {
      const confirm = payload.purpose === "verify";
      if (confirm && guestAccountIsVerified(account)) return { skip: "outdated" };
      return {
        message: async () => {
          const token = await linkIfStillWanted(row, account.id, confirm ? "verify" : "magic");
          if (!token) return null;
          return guestMagicLinkMail({
            ...base,
            loginUrl: `${appBaseUrl()}/my/magic/${token}${confirm ? "?purpose=verify" : ""}`,
          });
        },
      };
    }
    case "account.password":
      return {
        message: async () => {
          const token = await linkIfStillWanted(row, account.id, "reset");
          if (!token) return null;
          const url = `${appBaseUrl()}/my/reset-password?token=${encodeURIComponent(token)}`;
          // An account without a password resets nothing: its mail says that
          // a password is being set.
          return account.passwordHash
            ? guestPasswordResetMail({ ...base, resetUrl: url })
            : guestFirstPasswordMail({ ...base, setUrl: url });
        },
      };
    case "account.password_changed":
      return {
        message: () =>
          guestPasswordChangedMail({
            ...base,
            resetUrl: `${appBaseUrl()}/my/forgot-password`,
            byResetLink: payload.byResetLink,
          }),
      };
    default:
      return { skip: "gone" };
  }
}

export function buildGuestMail(row: GuestMailRow, now: Date): Promise<BuiltGuestMail> {
  const [subject] = row.kind.split(".");
  switch (subject) {
    case "reservation":
      return buildReservation(row, now);
    case "waitlist":
      return buildWaitlist(row, now);
    case "signup":
    case "event":
      return buildSignup(row, now);
    case "activity":
      return buildActivity(row, now);
    case "loyalty":
      return buildCard(row);
    case "links":
      return buildLinks(row, now);
    case "voucher":
      return buildVoucher(row);
    case "account":
      return buildAccount(row);
    default:
      return Promise.resolve({ skip: "gone" });
  }
}
