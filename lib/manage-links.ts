/**
 * Self-service links for guests: one page (`/<slug>/manage`) to look at a
 * booking and cancel it, for every kind of booking.
 *
 *   ?token=…           a table reservation   (reservation_manage_tokens)
 *   ?resource_token=…  an activity booking   (resource_booking_manage_tokens)
 *   ?event_token=…     an event sign-up      (signed, nothing stored)
 *
 * Reservation and activity tokens belong to one mail and are stored as a
 * hash (lib/events/mail/guest-build.ts makes them). A later mail (after the
 * guest confirmed the address, after staff accepted a request) gets a token
 * of its own, and the earlier ones keep working.
 *
 * An event sign-up has no token table. Its token is the sign-up id plus a
 * MAC over it with a key derived from the server secret, so the link can be
 * built for any mail and checked without a lookup.
 *
 * The rules for how long a link works and until when a guest may cancel
 * live here too, so the API, the page and the mails agree.
 */
import { createHmac, timingSafeEqual } from "crypto";
import { addDaysStr, dateStrInTz, zonedDateTime } from "@/lib/dates";
import { appBaseUrl } from "@/lib/security";

export type ManageKind = "reservation" | "resource" | "event";

/** Query parameter of the manage page for each kind of booking. */
export const MANAGE_PARAM: Record<ManageKind, string> = {
  reservation: "token",
  resource: "resource_token",
  event: "event_token",
};

/**
 * Absolute link to the manage page. The base is never taken from the request.
 * `ownOrigin` is the restaurant's own name while it has one that works
 * (`ownOriginOf` in lib/custom-domain/active.ts).
 */
export function manageUrl(slug: string, kind: ManageKind, token: string, ownOrigin: string | null = null): string {
  return `${ownOrigin ?? `${appBaseUrl()}/${slug}`}/manage?${MANAGE_PARAM[kind]}=${encodeURIComponent(token)}`;
}

// ─── Event sign-ups: signed tokens ──────────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function signupKey(): Buffer | null {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) return null;
  // A key of its own, so a token of this kind is never valid anywhere else.
  return createHmac("sha256", secret).update("platzeo:event-signup-manage:v1").digest();
}

function signupMac(key: Buffer, signupId: string): string {
  return createHmac("sha256", key).update(signupId.toLowerCase()).digest("base64url");
}

/** Token for the manage link of an event sign-up, or null without a server secret. */
export function eventSignupManageToken(signupId: string): string | null {
  const key = signupKey();
  if (!key) return null;
  return `${signupId}.${signupMac(key, signupId)}`;
}

/** The sign-up id a token was issued for, or null when the token is not ours. */
export function eventSignupIdFromToken(token: string): string | null {
  const key = signupKey();
  if (!key) return null;
  const dot = token.indexOf(".");
  if (dot < 0) return null;
  const id = token.slice(0, dot);
  if (!UUID.test(id)) return null;
  const given = Buffer.from(token.slice(dot + 1));
  const expected = Buffer.from(signupMac(key, id));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return id.toLowerCase();
}

/** Manage link of an event sign-up, or null without a server secret. */
export function eventSignupManageUrl(slug: string, signupId: string, ownOrigin: string | null = null): string | null {
  const token = eventSignupManageToken(signupId);
  return token ? manageUrl(slug, "event", token, ownOrigin) : null;
}

// ─── How long a link works, until when a guest may cancel ───────────

/**
 * A manage link shows its booking until the end of the second day after the
 * visit (restaurant time). Until then the guest may want to look something
 * up; afterwards the link would only hand name, address and phone number to
 * whoever finds the old mail.
 */
export const MANAGE_LINK_DAYS_AFTER_VISIT = 2;

/** Has the link of a booking whose visit starts at `startsAt` run out? */
export function manageLinkExpired(startsAt: Date, now: Date = new Date(), tz?: string): boolean {
  const lastDay = addDaysStr(dateStrInTz(startsAt, tz), MANAGE_LINK_DAYS_AFTER_VISIT);
  return dateStrInTz(now, tz) > lastDay;
}

/** Start of a table reservation as an instant (restaurant time). */
export function reservationStart(reservation: { date: string; time: string }, tz?: string): Date {
  return zonedDateTime(reservation.date, reservation.time.slice(0, 5), tz);
}

export type CancelRefusal = "already_cancelled" | "not_allowed" | "too_late";

/**
 * May the guest still cancel online?
 *
 * Until the start of the visit, minus `cancellationHours` where the booking
 * has such a rule (activities). A cancellation shortly before the start is
 * better for the restaurant than a table that stays empty without a word,
 * so table reservations have no earlier deadline. After the start the guest
 * has to call: by then it is a no-show or a visit, and that is for staff to
 * record.
 */
export function cancelRefusal(
  booking: { status: string; startsAt: Date; cancellationHours?: number | null; cancelUntil?: Date | null },
  now: Date = new Date(),
): CancelRefusal | null {
  if (booking.status === "cancelled") return "already_cancelled";
  if (booking.status !== "pending" && booking.status !== "confirmed") return "not_allowed";
  if (now > cancelDeadline(booking)) return "too_late";
  return null;
}

/** Last moment for an online cancellation (see `cancelRefusal`). `cancelUntil`: what holds for a booking that is paid, instead of the hours. */
export function cancelDeadline(booking: { startsAt: Date; cancellationHours?: number | null; cancelUntil?: Date | null }): Date {
  return booking.cancelUntil ?? new Date(booking.startsAt.getTime() - Math.max(0, booking.cancellationHours ?? 0) * 3_600_000);
}
