/**
 * Whether a mail to a guest is still true when it is about to be sent, and
 * what it has to say then. Pure, so every case can be tested without a
 * database (tests/unit/guest-mail-rules.test.ts).
 *
 * Mails about one reservation are sent in the order they were queued (the
 * claim in guest-drain.ts), so everything in `history` is settled: sent,
 * dropped or given up.
 */
import type { GuestMailKind } from "./guest-kinds";

/** An earlier mail about the same reservation, sign-up or booking. */
export type EarlierMail = {
  kind: string;
  about: string | null;
  status: string;
  processedAt: Date | null;
};

export type MailInQuestion = {
  kind: GuestMailKind;
  /** The visit as it was when the mail was queued, "2026-12-24T19:00". */
  about: string | null;
  createdAt: Date;
  /** Asked for again (the guest booked twice, staff pressed "Erneut senden"). */
  again?: boolean;
  /** The visit before a change. */
  previous?: string | null;
};

export type Decision = { send: true; previous?: string | null } | { send: false; reason: "outdated" | "told" };

const outdated: Decision = { send: false, reason: "outdated" };
const told: Decision = { send: false, reason: "told" };

/** The state a mail needs to be true. */
const NEEDS: Partial<Record<GuestMailKind, readonly string[]>> = {
  "reservation.verify": ["pending"],
  "reservation.confirmed": ["confirmed"],
  "reservation.received": ["pending"],
  "reservation.declined": ["cancelled"],
  "reservation.cancelled": ["cancelled"],
  "reservation.changed": ["pending", "confirmed"],
  "reservation.reopened": ["pending"],
  "reservation.unconfirmed": ["pending"],
  "reservation.reminder": ["confirmed"],
  "reservation.unanswered": ["pending"],
  "reservation.expired": ["cancelled"],
  "reservation.change_declined": ["pending", "confirmed"],
  // Many restaurants never mark a visit as over.
  "reservation.review": ["confirmed", "seated", "completed"],
  "waitlist.joined": ["waiting", "offered"],
  "waitlist.offer": ["offered"],
  "waitlist.offer_ended": ["waiting"],
  "reservation.pay": ["pending"],
  "reservation.invited": ["pending"],
  "reservation.unpaid": ["cancelled"],
  "reservation.fee": ["no_show", "cancelled"],
  "reservation.charged": ["no_show", "cancelled"],
  "reservation.refund": ["pending", "confirmed", "seated", "completed", "cancelled", "no_show"],
  "signup.confirmed": ["confirmed"],
  "signup.cancelled": ["cancelled"],
  "signup.removed": ["cancelled"],
  "signup.unconfirmed": ["pending"],
  "event.cancelled": ["cancelled"],
  "signup.moved": ["pending", "confirmed"],
  "signup.pay": ["pending"],
  "signup.refund": ["pending", "confirmed", "cancelled"],
  "activity.invited": ["pending"],
  "activity.unpaid": ["cancelled"],
  "activity.refund": ["pending", "confirmed", "completed", "cancelled", "no_show"],
  "activity.confirmed": ["confirmed"],
  "activity.received": ["pending"],
  "activity.cancelled": ["cancelled"],
  "activity.removed": ["cancelled"],
  "activity.unconfirmed": ["pending"],
};

/** Mails that say when the guest is expected. */
const NAMES_THE_VISIT = new Set<string>([
  "reservation.confirmed",
  "reservation.received",
  "reservation.changed",
  "reservation.reopened",
  "reservation.unconfirmed",
  "reservation.reminder",
  "reservation.unanswered",
  "reservation.change_declined",
  "signup.confirmed",
  "signup.moved",
]);

const ABOUT_ONE_VISIT = new Set<GuestMailKind>(["reservation.reminder", "reservation.unanswered", "reservation.review"]);

/** What a mail takes back. Without that mail in the inbox there is nothing to take back. */
const TAKES_BACK: Partial<Record<GuestMailKind, readonly string[]>> = {
  "reservation.reopened": ["reservation.declined", "reservation.cancelled", "reservation.expired"],
  "reservation.unconfirmed": ["reservation.confirmed"],
  "signup.unconfirmed": ["signup.confirmed"],
  "activity.unconfirmed": ["activity.confirmed"],
};

/** Mails about a request that waits for the restaurant. */
const UNTIL_THE_ANSWER = new Set<GuestMailKind>([
  "reservation.received",
  "reservation.unanswered",
  "reservation.reopened",
  "reservation.unconfirmed",
  "activity.received",
  "activity.unconfirmed",
]);

/** `awaitingPayment`: `waiting_for` is "payment". */
export type StateNow = { status: string; about: string; awaitingGuest?: boolean; awaitingPayment?: boolean };

/** Is what the mail says the case right now? `about`: the visit as it is now. */
export function stillTrue(
  mail: Pick<MailInQuestion, "kind" | "about">,
  now: StateNow,
): boolean {
  if (!(NEEDS[mail.kind] ?? []).includes(now.status)) return false;
  // Pending has three reasons: the guest has not confirmed the address yet,
  // the restaurant has not answered, or it said yes and the payment is missing.
  if (now.awaitingPayment && UNTIL_THE_ANSWER.has(mail.kind)) return false;
  if (mail.kind === "reservation.verify") return now.awaitingGuest === true;
  if (mail.kind === "reservation.unanswered" || mail.kind === "reservation.received") {
    if (now.awaitingGuest) return false;
  }
  // These are about one visit. One that moved gets its own.
  if (ABOUT_ONE_VISIT.has(mail.kind)) return mail.about === now.about;
  return true;
}

export function decide(
  mail: MailInQuestion,
  now: StateNow,
  history: readonly EarlierMail[],
): Decision {
  if (!stillTrue(mail, now)) return outdated;
  if (mail.again) return { send: true };

  let lastSent = -1;
  history.forEach((h, i) => {
    if (h.status === "sent") lastSent = i;
  });
  const last = lastSent >= 0 ? history[lastSent] : null;
  /** Mails since then that never left: the guest doesn't know what they said. */
  const unsaid = history.slice(lastSent + 1);

  const takesBack = TAKES_BACK[mail.kind];
  if (takesBack) {
    const taken = history.filter((h) => takesBack.includes(h.kind)).pop();
    if (taken && taken.status !== "sent") return { send: false, reason: "told" };
  }

  if (mail.kind === "reservation.changed" || mail.kind === "signup.moved") {
    // A mail that left after the change was queued named the visit as it is.
    const sentSince = !!last?.processedAt && last.processedAt > mail.createdAt;
    const unsaidMove = unsaid.some((h) => h.kind === mail.kind);
    const known = last && NAMES_THE_VISIT.has(last.kind) && (sentSince || unsaidMove) ? last.about : null;
    const previous = known ?? mail.previous ?? null;
    if (previous === now.about) return told;
    return { send: true, previous };
  }

  // Confirmed, taken back, confirmed again while no mail got through: the
  // guest has read exactly this already.
  if (last && unsaid.length > 0 && last.kind === mail.kind && last.about === now.about) return told;
  return { send: true };
}
