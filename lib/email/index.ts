import { sendMail, type MailMessage } from "./transport";
import { withRestaurantBrand } from "./brand";
import { dateStrInTz, timeStrInTz } from "@/lib/dates";
import { VISIT_DAY, type VisitDay } from "@/lib/reminder-time";
import type { SeriesNote } from "@/lib/events/mail/guest-queue";
import { eventTimeRange } from "./event-time";
import { seriesLine } from "./series-line";
import { getLoyaltyStrings } from "@/lib/loyalty/guest-i18n";
import {
  bookingConfirmedHtml,
  bookingPendingHtml,
  bookingCancelledHtml,
  bookingDeclinedHtml,
  bookingChangedHtml,
  bookingReminderHtml,
  bookingUnansweredHtml,
  bookingExpiredHtml,
  changeDeclinedHtml,
  bookingVerificationHtml,
  passwordResetHtml,
  userInviteHtml,
  USER_INVITE_SUBJECTS,
  type InviteOccasion,
  verifyEmailHtml,
  loginCodeHtml,
  guestPasswordResetHtml,
  guestMagicLinkHtml,
  guestLoyaltyCardIssuedHtml,
  eventSignupConfirmedHtml,
  eventSignupCancelledHtml,
  resourceBookingConfirmedHtml,
  resourceBookingCancelledHtml,
  formatEmailDate,
  type EmailLang,
  type ReservationEmailData,
} from "./templates";

export type { EmailLang };

// Two kinds of functions here. A mail to a guest is only built: `…Mail`
// returns it and the outbox sends it (lib/events/mail/guest-drain.ts), so
// that no guest mail is lost when the mail server is away. A mail to
// somebody who works with platzeo is sent at once: `send…Email`.

/** `restaurants.bookingLanguage` (or anything) → "de" | "en", default "de". */
export function emailLang(lang: string | null | undefined): EmailLang {
  return lang === "en" ? "en" : "de";
}

export interface SendReservationEmailParams {
  /** The restaurant the mail is sent for: its colour and logo are looked up by this. */
  restaurantId: string;
  guestEmail: string;
  guestFirstName: string;
  guestLastName: string;
  restaurantName: string;
  restaurantAddress: string;
  restaurantPhone: string;
  /** The restaurant's own address: an answer to the mail goes there. */
  restaurantEmail?: string | null;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  partySize: number;
  manageUrl?: string;
  /** Guest-facing language (restaurant `bookingLanguage`); default "de". */
  lang?: EmailLang | string | null;
  /** Anlass – shown in the details block when present. */
  occasion?: string | null;
  /** Besondere Wünsche / Notizen – shown when present. */
  notes?: string | null;
  /** Eigene Felder – shown when present. */
  customFields?: { label: string; value: string }[] | null;
  /** The calendar entry of a mail about a visit, and the pages that take it over. */
  calendar?: MailMessage["calendar"];
  calendarLinks?: ReservationEmailData["calendarLinks"];
  /** The reminder: one tap and the restaurant knows that the guest comes. */
  comingUrl?: string;
  /** The guest made the change (or asked for it), not the restaurant. */
  byGuest?: boolean;
  /** What became of a card or a deposit, or its terms. */
  payment?: string | null;
  /** The reminder and the note about an open request: how far away the visit is. */
  day?: VisitDay;
  /** The restaurant's own words (lib/events/mail/guest-texts). */
  own?: ReservationEmailData["own"];
  /** The visit is one of a series, and the mail is about more than this date. */
  series?: SeriesNote;
}

const SUBJECTS = {
  de: {
    confirmed: (r: string) => `Reservierung bestätigt – ${r}`,
    pending: (r: string) => `Reservierungsanfrage – ${r}`,
    cancelled: (r: string) => `Reservierung storniert – ${r}`,
    declined: (r: string) => `Ihre Anfrage konnte nicht bestätigt werden – ${r}`,
    changed: (r: string) => `Reservierung geändert – ${r}`,
    reminder: (r: string, day: VisitDay = "tomorrow") => `Erinnerung: Reservierung ${VISIT_DAY.de[day]} – ${r}`,
    unanswered: (r: string, day: VisitDay = "tomorrow") => `Ihre Anfrage für ${VISIT_DAY.de[day]} ist noch nicht bestätigt – ${r}`,
    expired: (r: string) => `Reservierung verfallen – ${r}`,
    changeDeclined: (r: string) => `Ihre Änderung ist nicht möglich – ${r}`,
    verification: (r: string) => `Reservierung bestätigen – ${r}`,
    magicLink: "Ihr Anmeldelink – platzeo",
    eventSignup: (title: string) => `Anmeldung bestätigt – ${title}`,
    eventSignupRepeated: (title: string) => `Sie sind bereits angemeldet – ${title}`,
    eventCancelled: (title: string) => `Anmeldung storniert – ${title}`,
    resourcePending: (name: string) => `Anfrage eingegangen – ${name}`,
    resourceConfirmed: (name: string) => `Buchung bestätigt – ${name}`,
    resourceCancelled: (name: string) => `Buchung storniert – ${name}`,
  },
  en: {
    confirmed: (r: string) => `Reservation confirmed – ${r}`,
    pending: (r: string) => `Reservation request – ${r}`,
    cancelled: (r: string) => `Reservation cancelled – ${r}`,
    declined: (r: string) => `Your request could not be confirmed – ${r}`,
    changed: (r: string) => `Reservation changed – ${r}`,
    reminder: (r: string, day: VisitDay = "tomorrow") => `Reminder: your reservation ${VISIT_DAY.en[day]} – ${r}`,
    unanswered: (r: string, day: VisitDay = "tomorrow") => `Your request for ${VISIT_DAY.en[day]} is not confirmed yet – ${r}`,
    expired: (r: string) => `Reservation expired – ${r}`,
    changeDeclined: (r: string) => `Your change could not be made – ${r}`,
    verification: (r: string) => `Please confirm your reservation – ${r}`,
    magicLink: "Your sign-in link – platzeo",
    eventSignup: (title: string) => `Sign-up confirmed – ${title}`,
    eventSignupRepeated: (title: string) => `You are already signed up – ${title}`,
    eventCancelled: (title: string) => `Sign-up cancelled – ${title}`,
    resourcePending: (name: string) => `Request received – ${name}`,
    resourceConfirmed: (name: string) => `Booking confirmed – ${name}`,
    resourceCancelled: (name: string) => `Booking cancelled – ${name}`,
  },
} as const;

/** "19:00:00" (the database's notation) → "19:00". */
function shortTime(time: string): string {
  return /^[0-9]{2}:[0-9]{2}:[0-9]{2}/.test(time) ? time.slice(0, 5) : time;
}

/**
 * Callers pass "<address>, <city>". Many restaurants already have the city
 * in the address field, which printed it twice.
 */
function addressLine(address: string): string {
  const parts = address.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return parts.join(", ");
  const city = parts[parts.length - 1].toLowerCase();
  const rest = parts.slice(0, -1);
  return rest.some((p) => p.toLowerCase().includes(city)) ? rest.join(", ") : parts.join(", ");
}

function buildData(params: SendReservationEmailParams): ReservationEmailData {
  const lang = emailLang(params.lang);
  return {
    lang,
    guestName: `${params.guestFirstName} ${params.guestLastName}`.trim(),
    restaurantName: params.restaurantName,
    restaurantAddress: addressLine(params.restaurantAddress || ""),
    restaurantPhone: params.restaurantPhone || "",
    restaurantEmail: params.restaurantEmail,
    date: formatEmailDate(params.date, lang),
    time: shortTime(params.time),
    partySize: params.partySize,
    manageUrl: params.manageUrl,
    occasion: params.occasion ?? null,
    notes: params.notes ?? null,
    customFields: params.customFields ?? null,
    payment: params.payment ?? null,
    day: params.day,
    calendarLinks: params.calendarLinks,
    comingUrl: params.comingUrl,
    byGuest: params.byGuest,
    own: params.own,
    series: params.series ? seriesLine(params.series, lang) : null,
  };
}

/** The restaurant cannot take the guest's change; the reservation stands. */
export async function changeDeclinedMail(params: SendReservationEmailParams): Promise<MailMessage> {
  const data = buildData(params);
  return {
    to: params.guestEmail,
    subject: SUBJECTS[data.lang].changeDeclined(params.restaurantName),
    html: await withRestaurantBrand(changeDeclinedHtml(data), params),
    fromName: params.restaurantName,
    replyTo: params.restaurantEmail,
  };
}

export async function bookingConfirmedMail(params: SendReservationEmailParams): Promise<MailMessage> {
  const data = buildData(params);
  return {
    to: params.guestEmail,
    subject: SUBJECTS[data.lang].confirmed(params.restaurantName),
    html: await withRestaurantBrand(bookingConfirmedHtml(data), params),
    calendar: params.calendar,
    fromName: params.restaurantName,
    replyTo: params.restaurantEmail,
  };
}

export async function bookingPendingMail(params: SendReservationEmailParams): Promise<MailMessage> {
  const data = buildData(params);
  return {
    to: params.guestEmail,
    subject: SUBJECTS[data.lang].pending(params.restaurantName),
    html: await withRestaurantBrand(bookingPendingHtml(data), params),
    fromName: params.restaurantName,
    replyTo: params.restaurantEmail,
  };
}

export async function bookingCancelledMail(params: SendReservationEmailParams): Promise<MailMessage> {
  const data = buildData(params);
  return {
    to: params.guestEmail,
    subject: SUBJECTS[data.lang].cancelled(params.restaurantName),
    html: await withRestaurantBrand(bookingCancelledHtml(data), params),
    calendar: params.calendar,
    fromName: params.restaurantName,
    replyTo: params.restaurantEmail,
  };
}

/** The restaurant declined a request (it never became a reservation). */
export async function bookingDeclinedMail(params: SendReservationEmailParams): Promise<MailMessage> {
  const data = buildData(params);
  return {
    to: params.guestEmail,
    subject: SUBJECTS[data.lang].declined(params.restaurantName),
    html: await withRestaurantBrand(bookingDeclinedHtml(data), params),
    fromName: params.restaurantName,
    replyTo: params.restaurantEmail,
  };
}

/** Staff changed the date or time; previousDate and previousTime are what the guest knew. */
export async function bookingChangedMail(
  params: SendReservationEmailParams & { previousDate: string; previousTime: string; previousPartySize?: number },
): Promise<MailMessage> {
  const data = buildData(params);
  return {
    to: params.guestEmail,
    subject: SUBJECTS[data.lang].changed(params.restaurantName),
    html: await withRestaurantBrand(bookingChangedHtml({
      ...data,
      previousDate: formatEmailDate(params.previousDate, data.lang),
      previousTime: shortTime(params.previousTime),
      previousPartySize: params.previousPartySize,
    }), params),
    calendar: params.calendar,
    fromName: params.restaurantName,
    replyTo: params.restaurantEmail,
  };
}

export async function bookingReminderMail(params: SendReservationEmailParams): Promise<MailMessage> {
  const data = buildData(params);
  return {
    to: params.guestEmail,
    subject: SUBJECTS[data.lang].reminder(params.restaurantName, params.day),
    html: await withRestaurantBrand(bookingReminderHtml(data), params),
    fromName: params.restaurantName,
    replyTo: params.restaurantEmail,
  };
}

/**
 * The evening before the visit, for a request the restaurant has not
 * answered: it is not confirmed, and the restaurant was reminded.
 */
export async function bookingUnansweredMail(params: SendReservationEmailParams): Promise<MailMessage> {
  const data = buildData(params);
  return {
    to: params.guestEmail,
    subject: SUBJECTS[data.lang].unanswered(params.restaurantName, params.day),
    html: await withRestaurantBrand(bookingUnansweredHtml(data), params),
    fromName: params.restaurantName,
    replyTo: params.restaurantEmail,
  };
}

/** The booking ran out of time because its e-mail address was never confirmed. */
export async function bookingExpiredMail(params: SendReservationEmailParams & { bookingUrl?: string }): Promise<MailMessage> {
  const data = buildData(params);
  return {
    to: params.guestEmail,
    subject: SUBJECTS[data.lang].expired(params.restaurantName),
    html: await withRestaurantBrand(bookingExpiredHtml({ ...data, bookingUrl: params.bookingUrl }), params),
    fromName: params.restaurantName,
    replyTo: params.restaurantEmail,
  };
}

/** The link that confirms the address of a new signup (lib/sign-in-links.ts). */
export async function sendVerifyEmail(params: {
  email: string;
  firstName: string;
  verifyUrl: string;
  restaurantName?: string | null;
}): Promise<boolean> {
  return sendMail({
    to: params.email,
    subject: "Bitte bestätigen Sie Ihre E-Mail-Adresse – platzeo",
    html: verifyEmailHtml(params),
    fromName: "platzeo",
  });
}

/** "Code per E-Mail" on the login page. */
export async function sendLoginCodeEmail(params: {
  email: string;
  firstName: string;
  code: string;
  minutes: number;
}): Promise<boolean> {
  return sendMail({
    to: params.email,
    subject: `Ihr Anmeldecode für platzeo: ${params.code}`,
    html: loginCodeHtml(params),
    fromName: "platzeo",
  });
}

export async function sendUserInviteEmail(params: {
  email: string;
  firstName: string;
  inviteUrl: string;
  /** The restaurant the account was created for, and who created it (PF-02). */
  restaurantName?: string | null;
  inviterName?: string | null;
  /** Why the mail goes out; decides subject and wording (S2AC-3). */
  occasion?: InviteOccasion;
}): Promise<boolean> {
  return sendMail({
    to: params.email,
    subject: USER_INVITE_SUBJECTS[params.occasion ?? "invitation"],
    html: userInviteHtml({
      firstName: params.firstName,
      inviteUrl: params.inviteUrl,
      restaurantName: params.restaurantName,
      inviterName: params.inviterName,
      occasion: params.occasion,
    }),
    fromName: "platzeo",
  });
}

export async function bookingVerificationMail(params: {
  restaurantId: string;
  guestEmail: string;
  guestName: string;
  restaurantName: string;
  verifyUrl: string;
  date: string;
  time: string;
  partySize: number;
  /** One line; shown so the guest knows which restaurant this is about. */
  restaurantAddress?: string;
  restaurantPhone?: string;
  restaurantEmail?: string | null;
  lang?: EmailLang | string | null;
}): Promise<MailMessage> {
  const lang = emailLang(params.lang);
  return {
    to: params.guestEmail,
    subject: SUBJECTS[lang].verification(params.restaurantName),
    html: await withRestaurantBrand(bookingVerificationHtml({
      lang,
      guestName: params.guestName,
      restaurantName: params.restaurantName,
      verifyUrl: params.verifyUrl,
      date: formatEmailDate(params.date, lang),
      time: shortTime(params.time),
      partySize: params.partySize,
      restaurantAddress: params.restaurantAddress,
      restaurantPhone: params.restaurantPhone,
      restaurantEmail: params.restaurantEmail,
    }), params),
    fromName: params.restaurantName,
    replyTo: params.restaurantEmail,
  };
}

export async function sendPasswordResetEmail(params: {
  email: string;
  firstName: string;
  resetUrl: string;
}): Promise<boolean> {
  return sendMail({
    to: params.email,
    subject: "Passwort zurücksetzen – platzeo",
    html: passwordResetHtml({ firstName: params.firstName, resetUrl: params.resetUrl }),
    fromName: "platzeo",
  });
}

/** Guest account: the link for setting a new password, in the account's language. */
export async function guestPasswordResetMail(reset: { email: string; firstName: string; resetUrl: string; lang?: string | null }): Promise<MailMessage> {
  const resetLang = emailLang(reset.lang);
  const resetSubject = resetLang === "en" ? "Reset your password – platzeo" : "Passwort zurücksetzen – platzeo";
  const resetHtml = guestPasswordResetHtml({ lang: resetLang, firstName: reset.firstName, resetUrl: reset.resetUrl });
  return { to: reset.email, subject: resetSubject, html: resetHtml, fromName: "platzeo" };
}

export async function guestMagicLinkMail(params: {
  email: string;
  firstName: string;
  loginUrl: string;
  lang?: EmailLang | string | null;
}): Promise<MailMessage> {
  const lang = emailLang(params.lang);
  // A link that confirms the address of an account carries `purpose=verify`
  // (sign-up, and a login with a password before the address was confirmed).
  // Its mail says so; it used to be the plain "your sign-in link" mail.
  const confirm = /[?&]purpose=verify(?:&|$)/.test(params.loginUrl);
  const confirmSubject = lang === "en" ? "Confirm your email address – platzeo" : "Bitte bestätigen Sie Ihre E-Mail-Adresse – platzeo";
  return {
    to: params.email,
    subject: confirm ? confirmSubject : SUBJECTS[lang].magicLink,
    html: guestMagicLinkHtml({
      lang,
      firstName: params.firstName,
      loginUrl: params.loginUrl,
      confirm,
    }),
    fromName: "platzeo",
  };
}

export async function eventSignupConfirmedMail(params: {
  restaurantId: string;
  to: string;
  guestName: string;
  restaurantName: string;
  restaurantPhone: string;
  eventTitle: string;
  eventStartsAt: Date;
  /** When the event ends; shown as "19:00–23:00" when given (AC-224). */
  eventEndsAt?: Date | null;
  partySize: number;
  /** Price per person in cents, when the event has one. */
  priceCents?: number | null;
  /** Paid with the sign-up, "90 €": stands in place of the price. */
  paid?: string | null;
  /** What became of a payment, or what holds for it. */
  note?: string | null;
  /** The picture of the code for the door. */
  codeUrl?: string | null;
  /** Who the guest paid, by the name in the Impressum. */
  seller?: string | null;
  restaurantAddress?: string;
  /** Link to look at the sign-up and cancel it. */
  manageUrl?: string | null;
  restaurantEmail?: string | null;
  lang?: EmailLang | string | null;
  /** The address signed up a second time: the mail says that the first sign-up stands. */
  repeated?: boolean;
}): Promise<MailMessage> {
  const lang = emailLang(params.lang);
  const date = dateStrInTz(params.eventStartsAt);
  const time = eventTimeRange(params.eventStartsAt, params.eventEndsAt);
  return {
    to: params.to,
    subject: (params.repeated ? SUBJECTS[lang].eventSignupRepeated : SUBJECTS[lang].eventSignup)(params.eventTitle),
    html: await withRestaurantBrand(eventSignupConfirmedHtml({
      lang,
      guestName: params.guestName,
      restaurantName: params.restaurantName,
      restaurantPhone: params.restaurantPhone,
      restaurantEmail: params.restaurantEmail,
      eventTitle: params.eventTitle,
      date: formatEmailDate(date, lang),
      time,
      partySize: params.partySize,
      priceCents: params.priceCents,
      paid: params.paid,
      note: params.note,
      codeUrl: params.codeUrl,
      seller: params.seller,
      restaurantAddress: params.restaurantAddress,
      manageUrl: params.manageUrl,
      repeated: params.repeated,
    }), params),
    fromName: params.restaurantName,
    replyTo: params.restaurantEmail,
  };
}

/**
 * What every guest mail of a restaurant takes besides its content: the
 * restaurant's id (for its look), its booking language, and its own address
 * for answers.
 */
type MailLangParam = { restaurantId: string; lang?: EmailLang | string | null; restaurantEmail?: string | null };

/** The guest cancelled an event sign-up through the manage link. */
export async function eventSignupCancelledMail(params: MailLangParam & {
  to: string;
  guestName: string;
  restaurantName: string;
  restaurantPhone: string;
  eventTitle: string;
  eventStartsAt: Date;
  /** When the event ends; shown as in the confirmation when given (S2CB-02). */
  eventEndsAt?: Date | null;
  partySize: number;
  /** What became of a payment, or what holds for it. */
  note?: string | null;
}): Promise<MailMessage> {
  const mailLang = emailLang(params.lang);
  return {
    to: params.to,
    subject: SUBJECTS[mailLang].eventCancelled(params.eventTitle),
    html: await withRestaurantBrand(eventSignupCancelledHtml({
      lang: mailLang,
      guestName: params.guestName,
      restaurantName: params.restaurantName,
      restaurantPhone: params.restaurantPhone,
      restaurantEmail: params.restaurantEmail,
      eventTitle: params.eventTitle,
      date: formatEmailDate(dateStrInTz(params.eventStartsAt), mailLang),
      time: eventTimeRange(params.eventStartsAt, params.eventEndsAt),
      partySize: params.partySize,
      note: params.note,
    }), params),
    fromName: params.restaurantName,
    replyTo: params.restaurantEmail,
  };
}

/** The guest cancelled an activity booking through the manage link. */
export async function resourceBookingCancelledMail(params: MailLangParam & {
  to: string;
  guestName: string;
  restaurantName: string;
  restaurantPhone: string;
  resourceName: string;
  startsAt: Date;
  endsAt: Date;
  partySize: number;
  /** What became of a payment, or what holds for it. */
  note?: string | null;
}): Promise<MailMessage> {
  const mailLang = emailLang(params.lang);
  return {
    to: params.to,
    subject: SUBJECTS[mailLang].resourceCancelled(params.resourceName),
    html: await withRestaurantBrand(resourceBookingCancelledHtml({
      lang: mailLang,
      guestName: params.guestName,
      restaurantName: params.restaurantName,
      restaurantPhone: params.restaurantPhone,
      restaurantEmail: params.restaurantEmail,
      resourceName: params.resourceName,
      date: formatEmailDate(dateStrInTz(params.startsAt), mailLang),
      time: timeStrInTz(params.startsAt),
      endTime: timeStrInTz(params.endsAt),
      partySize: params.partySize,
      note: params.note,
    }), params),
    fromName: params.restaurantName,
    replyTo: params.restaurantEmail,
  };
}

export async function resourceBookingConfirmedMail(params: {
  restaurantId: string;
  to: string;
  guestName: string;
  restaurantName: string;
  restaurantPhone: string;
  resourceName: string;
  startsAt: Date;
  endsAt: Date;
  partySize: number;
  priceCents: number;
  /** Paid with the booking, "90 €": stands in place of the price. */
  paid?: string | null;
  /** What became of a payment, or what holds for it. */
  note?: string | null;
  /** Who the guest paid, by the name in the Impressum. */
  seller?: string | null;
  manageUrl: string;
  pending?: boolean;
  restaurantEmail?: string | null;
  lang?: EmailLang | string | null;
}): Promise<MailMessage> {
  const lang = emailLang(params.lang);
  const date = dateStrInTz(params.startsAt);
  const time = timeStrInTz(params.startsAt);
  const endTime = timeStrInTz(params.endsAt);
  const subject = params.pending
    ? SUBJECTS[lang].resourcePending(params.resourceName)
    : SUBJECTS[lang].resourceConfirmed(params.resourceName);
  return {
    to: params.to,
    subject,
    html: await withRestaurantBrand(resourceBookingConfirmedHtml({
      lang,
      guestName: params.guestName,
      restaurantName: params.restaurantName,
      restaurantPhone: params.restaurantPhone,
      restaurantEmail: params.restaurantEmail,
      resourceName: params.resourceName,
      date: formatEmailDate(date, lang),
      time,
      endTime,
      partySize: params.partySize,
      priceCents: params.priceCents,
      paid: params.paid,
      note: params.note,
      seller: params.seller,
      manageUrl: params.manageUrl,
      pending: !!params.pending,
    }), params),
    fromName: params.restaurantName,
    replyTo: params.restaurantEmail,
  };
}

export async function loyaltyCardIssuedMail(params: {
  restaurantId: string;
  email: string;
  firstName: string;
  restaurantName: string;
  cardNumber: string;
  cardUrl: string;
  /** Pass a wallet link only when this server can produce the pass. */
  appleWalletUrl?: string;
  googleWalletUrl?: string;
  rewardTitle: string;
  balance?: string;
  validUntil?: string;
  selfSignup?: boolean;
  blocked?: boolean;
  createAccountUrl?: string;
  /** The restaurant's own address: an answer to the mail goes there. */
  restaurantEmail?: string | null;
  lang?: EmailLang | string | null;
}): Promise<MailMessage> {
  const lang = emailLang(params.lang);
  return {
    to: params.email,
    subject: getLoyaltyStrings(lang).mailSubject(params.restaurantName),
    html: await withRestaurantBrand(guestLoyaltyCardIssuedHtml({
      lang,
      firstName: params.firstName,
      restaurantName: params.restaurantName,
      cardNumber: params.cardNumber,
      cardUrl: params.cardUrl,
      appleWalletUrl: params.appleWalletUrl,
      googleWalletUrl: params.googleWalletUrl,
      rewardTitle: params.rewardTitle,
      balance: params.balance,
      validUntil: params.validUntil,
      selfSignup: params.selfSignup,
      blocked: params.blocked,
      createAccountUrl: params.createAccountUrl,
    }), params),
    fromName: params.restaurantName,
    replyTo: params.restaurantEmail,
  };
}
