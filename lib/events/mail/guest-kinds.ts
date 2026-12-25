/**
 * Mails to guests: which exist, what staff call them, how long each is worth
 * sending, and the key that keeps one from going out twice.
 *
 * No imports, so the reservation drawer can use the names.
 */

/** Every mail to a guest, with the name staff read for it. */
export const GUEST_MAIL_KINDS = {
  "reservation.verify": "Link zum Bestätigen",
  "reservation.confirmed": "Bestätigung",
  "reservation.received": "Eingang der Anfrage",
  "reservation.declined": "Absage",
  "reservation.cancelled": "Stornierung",
  "reservation.changed": "Neuer Termin",
  "reservation.reopened": "Anfrage wieder offen",
  "reservation.unconfirmed": "Bestätigung zurückgenommen",
  "reservation.reminder": "Erinnerung",
  "reservation.unanswered": "Anfrage noch offen",
  "reservation.expired": "Reservierung verfallen",
  /** The restaurant said no to a change; the reservation stands. */
  "reservation.change_declined": "Änderung nicht möglich",
  /** After the visit, for restaurants that ask for reviews (lib/reviews). */
  "reservation.review": "Bitte um eine Bewertung",

  "waitlist.joined": "Eintrag auf der Warteliste",
  /** A table to accept within a time the restaurant set. */
  "waitlist.offer": "Tisch von der Warteliste",
  /** The offer ran out or was taken back; the guest is still on the list. */
  "waitlist.offer_ended": "Angebot abgelaufen",
  /** Staff removed the entry, closed the day or switched the list off. */
  "waitlist.closed": "Warteliste geschlossen",
  /** The link to a booking whose card or deposit is still missing. */
  "reservation.pay": "Link zum Abschließen",
  /** The restaurant said yes to a group; the link to its card or deposit. */
  "reservation.invited": "Zusage mit Link für Karte oder Anzahlung",
  /** After such a yes, and nothing came in time. */
  "reservation.unpaid": "Zusage verfallen",
  /** The link to a fee the guest's bank declined. */
  "reservation.fee": "Link zum Bezahlen der Gebühr",
  /** What was collected, and what for. */
  "reservation.charged": "Eingezogene Gebühr",
  /** Money that goes back without a cancellation that says so. */
  "reservation.refund": "Erstattung",

  "signup.confirmed": "Bestätigung der Anmeldung",
  /** Cancelled by the guest, through the link in the mail. */
  "signup.cancelled": "Stornierung der Anmeldung",
  /** Cancelled by the restaurant. */
  "signup.removed": "Stornierung der Anmeldung",
  "signup.unconfirmed": "Bestätigung zurückgenommen",
  /** The link to a sign-up that is not paid yet. */
  "signup.pay": "Link zum Bezahlen",
  "signup.refund": "Erstattung",
  /** The event takes place at another time. */
  "signup.moved": "Neuer Termin",
  "event.cancelled": "Absage der Veranstaltung",

  "activity.confirmed": "Bestätigung der Buchung",
  "activity.received": "Eingang der Anfrage",
  /** Cancelled by the guest, through the link in the mail. */
  "activity.cancelled": "Stornierung der Buchung",
  /** Cancelled or declined by the restaurant. */
  "activity.removed": "Stornierung der Buchung",
  "activity.unconfirmed": "Bestätigung zurückgenommen",
  /** The restaurant said yes to a request; the link to pay. */
  "activity.invited": "Zusage mit Link zum Bezahlen",
  "activity.unpaid": "Zusage verfallen",
  "activity.refund": "Erstattung",

  "loyalty.card": "Treuekarte",

  /** A guest who lost the mail asked for the links again. */
  "links.requested": "Links zum Ändern oder Absagen",

  /** To the buyer, with the sheet to print. */
  "voucher.bought": "Gutschein",
  /** To the person it is for, on the day the buyer chose. */
  "voucher.gift": "Gutschein an den Beschenkten",
  "voucher.refund": "Erstattung",
  /** To the address known so far: there is a new code, or it goes to another one now. */
  "voucher.changed": "Änderung an Ihrem Gutschein",
  /** To the buyer: no restaurant is open, so the one it is for gets it later. */
  "voucher.waiting": "Gutschein wartet",
  /** To the buyer: it did not reach the person it is for. */
  "voucher.undelivered": "Gutschein kam nicht an",
  /** To the buyer: the address it should go to by itself was deleted. */
  "voucher.unaddressed": "Gutschein ohne Empfänger",
  /** To the buyer: somebody withdrew from the purchase with another address. */
  "voucher.withdrawn": "Widerruf mit einer anderen Adresse",
  /** To whoever declared it: that and when it came in. */
  "voucher.withdrawal": "Eingang des Widerrufs",

  /** A sign-in link, or the link that confirms the address of an account. */
  "account.link": "Anmeldelink",
  /** The link for setting a password. */
  "account.password": "Link für das Passwort",
  "account.password_changed": "Passwort geändert",
  "account.deleted": "Gästekonto gelöscht",
} as const;

export type GuestMailKind = keyof typeof GUEST_MAIL_KINDS;

export function guestMailName(kind: string): string {
  return (GUEST_MAIL_KINDS as Record<string, string>)[kind] ?? "Nachricht";
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** How long a guest has to confirm a booking, from the moment the link went out. */
export const CONFIRM_WITHIN_MS = 30 * MINUTE;

/** The link itself is tried for this long. The table is held no longer than that. */
export const LINK_GIVEN_UP_AFTER_MS = 24 * HOUR;

/** A link somebody waits for at the screen: late is as good as never. */
const AT_ONCE = new Set<GuestMailKind>(["account.link", "account.password", "links.requested", "reservation.pay", "signup.pay"]);
const ABOUT_MONEY = new Set<GuestMailKind>(["reservation.fee", "reservation.charged", "reservation.refund", "signup.refund", "activity.refund", "voucher.refund"]);
/** Pointless once the visit has begun. */
const BEFORE_THE_VISIT = new Set<GuestMailKind>(["reservation.reminder", "reservation.unanswered"]);

/**
 * When a mail is given up. `visit` is the start of what it is about.
 *
 *  - sign-in and password links, links asked for again, and the link to a table that is held for
 *    a payment: after a quarter of an hour;
 *  - the reminder: when the visit begins;
 *  - the request for a review: after a day;
 *  - the link that confirms a booking: after a day, or when the visit begins;
 *  - everything else: after two days or when the visit begins, but never
 *    within the first hour. A table cancelled five minutes before the visit
 *    is worth a second try.
 */
export function givenUpAt(kind: GuestMailKind, visit: Date | null, now: Date): Date {
  const after = (ms: number) => new Date(now.getTime() + ms);
  if (AT_ONCE.has(kind)) return after(15 * MINUTE);
  if (kind === "reservation.review") return after(24 * HOUR);
  // About money, and the visit may be over.
  if (!visit || ABOUT_MONEY.has(kind)) return after(48 * HOUR);
  if (BEFORE_THE_VISIT.has(kind)) return visit;
  const longest = kind === "reservation.verify" ? LINK_GIVEN_UP_AFTER_MS : 48 * HOUR;
  return new Date(Math.max(Math.min(visit.getTime(), now.getTime() + longest), now.getTime() + HOUR));
}

/** Pauses after a failed attempt, by attempt number. The cron looks every minute. */
const PAUSES_AT_ONCE = [0.5, 1, 1, 2, 2, 3];
const PAUSES = [1, 2, 5, 10, 15, 30];

export function pauseMs(kind: string, attempts: number): number {
  const steps = AT_ONCE.has(kind as GuestMailKind) ? PAUSES_AT_ONCE : PAUSES;
  return steps[Math.min(Math.max(attempts, 1), steps.length) - 1] * MINUTE;
}

/**
 * What it is about, which mail, and the visit it names: a reservation that
 * moved gets its reminder again, the same one is never sent twice. `moment`
 * tells two mails apart that may both be due for one visit (confirmed, taken
 * back, confirmed again): the time of the change that caused it.
 */
export function guestMailKey(kind: GuestMailKind, entityId: string, about: string | null, moment?: string | null): string {
  return [kind, entityId, about, moment].filter(Boolean).join(":").slice(0, 200);
}
