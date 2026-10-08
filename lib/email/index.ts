import { sendMail } from "./transport";
import { dateStrInTz, timeStrInTz } from "@/lib/dates";
import {
  bookingConfirmedHtml,
  bookingPendingHtml,
  bookingCancelledHtml,
  bookingReminderHtml,
  bookingVerificationHtml,
  passwordResetHtml,
  userInviteHtml,
  signupExistingAccountHtml,
  guestMagicLinkHtml,
  guestLoyaltyCardIssuedHtml,
  eventSignupConfirmedHtml,
  resourceBookingConfirmedHtml,
  formatEmailDate,
  type EmailLang,
  type ReservationEmailData,
} from "./templates";

export type { EmailLang };

/** `restaurants.bookingLanguage` (or anything) → "de" | "en", default "de". */
export function emailLang(lang: string | null | undefined): EmailLang {
  return lang === "en" ? "en" : "de";
}

export interface SendReservationEmailParams {
  guestEmail: string;
  guestFirstName: string;
  guestLastName: string;
  restaurantName: string;
  restaurantAddress: string;
  restaurantPhone: string;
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
}

const SUBJECTS = {
  de: {
    confirmed: (r: string) => `Reservierung bestätigt – ${r}`,
    pending: (r: string) => `Reservierungsanfrage – ${r}`,
    cancelled: (r: string) => `Reservierung storniert – ${r}`,
    reminder: (r: string) => `Erinnerung: Reservierung morgen – ${r}`,
    verification: (r: string) => `Reservierung bestätigen – ${r}`,
    magicLink: "Dein Anmeldelink – platzeo",
    eventSignup: (title: string) => `Anmeldung bestätigt – ${title}`,
    resourcePending: (name: string) => `Anfrage eingegangen – ${name}`,
    resourceConfirmed: (name: string) => `Buchung bestätigt – ${name}`,
  },
  en: {
    confirmed: (r: string) => `Reservation confirmed – ${r}`,
    pending: (r: string) => `Reservation request – ${r}`,
    cancelled: (r: string) => `Reservation cancelled – ${r}`,
    reminder: (r: string) => `Reminder: your reservation tomorrow – ${r}`,
    verification: (r: string) => `Please confirm your reservation – ${r}`,
    magicLink: "Your sign-in link – platzeo",
    eventSignup: (title: string) => `Sign-up confirmed – ${title}`,
    resourcePending: (name: string) => `Request received – ${name}`,
    resourceConfirmed: (name: string) => `Booking confirmed – ${name}`,
  },
} as const;

function buildData(params: SendReservationEmailParams): ReservationEmailData {
  const lang = emailLang(params.lang);
  return {
    lang,
    guestName: `${params.guestFirstName} ${params.guestLastName}`,
    restaurantName: params.restaurantName,
    restaurantAddress: params.restaurantAddress || "",
    restaurantPhone: params.restaurantPhone || "",
    date: formatEmailDate(params.date, lang),
    time: params.time,
    partySize: params.partySize,
    manageUrl: params.manageUrl,
    occasion: params.occasion ?? null,
    notes: params.notes ?? null,
    customFields: params.customFields ?? null,
  };
}

export async function sendBookingConfirmedEmail(params: SendReservationEmailParams) {
  const data = buildData(params);
  await sendMail({
    to: params.guestEmail,
    subject: SUBJECTS[data.lang].confirmed(params.restaurantName),
    html: bookingConfirmedHtml(data),
    fromName: params.restaurantName,
  });
}

export async function sendBookingPendingEmail(params: SendReservationEmailParams) {
  const data = buildData(params);
  await sendMail({
    to: params.guestEmail,
    subject: SUBJECTS[data.lang].pending(params.restaurantName),
    html: bookingPendingHtml(data),
    fromName: params.restaurantName,
  });
}

export async function sendBookingCancelledEmail(params: SendReservationEmailParams) {
  const data = buildData(params);
  await sendMail({
    to: params.guestEmail,
    subject: SUBJECTS[data.lang].cancelled(params.restaurantName),
    html: bookingCancelledHtml(data),
    fromName: params.restaurantName,
  });
}

export async function sendBookingReminderEmail(params: SendReservationEmailParams) {
  const data = buildData(params);
  await sendMail({
    to: params.guestEmail,
    subject: SUBJECTS[data.lang].reminder(params.restaurantName),
    html: bookingReminderHtml(data),
    fromName: params.restaurantName,
  });
}

/** Sent instead of an invite when the signup form is used with a known address. */
export async function sendSignupExistingAccountEmail(params: {
  email: string;
  firstName: string;
  loginUrl: string;
  resetUrl: string;
}): Promise<boolean> {
  return sendMail({
    to: params.email,
    subject: "Sie haben bereits ein platzeo-Konto",
    html: signupExistingAccountHtml(params),
    fromName: "platzeo",
  });
}

export async function sendUserInviteEmail(params: {
  email: string;
  firstName: string;
  inviteUrl: string;
}): Promise<boolean> {
  return sendMail({
    to: params.email,
    subject: "Einladung zu platzeo – Konto aktivieren",
    html: userInviteHtml({ firstName: params.firstName, inviteUrl: params.inviteUrl }),
    fromName: "platzeo",
  });
}

export async function sendBookingVerificationEmail(params: {
  guestEmail: string;
  guestName: string;
  restaurantName: string;
  verifyUrl: string;
  date: string;
  time: string;
  partySize: number;
  lang?: EmailLang | string | null;
}) {
  const lang = emailLang(params.lang);
  await sendMail({
    to: params.guestEmail,
    subject: SUBJECTS[lang].verification(params.restaurantName),
    html: bookingVerificationHtml({
      lang,
      guestName: params.guestName,
      restaurantName: params.restaurantName,
      verifyUrl: params.verifyUrl,
      date: formatEmailDate(params.date, lang),
      time: params.time,
      partySize: params.partySize,
    }),
    fromName: params.restaurantName,
  });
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

export async function sendGuestMagicLinkEmail(params: {
  email: string;
  firstName: string;
  loginUrl: string;
  lang?: EmailLang | string | null;
}) {
  const lang = emailLang(params.lang);
  await sendMail({
    to: params.email,
    subject: SUBJECTS[lang].magicLink,
    html: guestMagicLinkHtml({
      lang,
      firstName: params.firstName,
      loginUrl: params.loginUrl,
    }),
    fromName: "platzeo",
  });
}

export async function sendEventSignupConfirmedEmail(params: {
  to: string;
  guestName: string;
  restaurantName: string;
  restaurantPhone: string;
  eventTitle: string;
  eventStartsAt: Date;
  partySize: number;
  lang?: EmailLang | string | null;
}) {
  const lang = emailLang(params.lang);
  const date = dateStrInTz(params.eventStartsAt);
  const time = timeStrInTz(params.eventStartsAt);
  await sendMail({
    to: params.to,
    subject: SUBJECTS[lang].eventSignup(params.eventTitle),
    html: eventSignupConfirmedHtml({
      lang,
      guestName: params.guestName,
      restaurantName: params.restaurantName,
      restaurantPhone: params.restaurantPhone,
      eventTitle: params.eventTitle,
      date: formatEmailDate(date, lang),
      time,
      partySize: params.partySize,
    }),
    fromName: params.restaurantName,
  });
}

export async function sendResourceBookingConfirmedEmail(params: {
  to: string;
  guestName: string;
  restaurantName: string;
  restaurantPhone: string;
  resourceName: string;
  startsAt: Date;
  endsAt: Date;
  partySize: number;
  priceCents: number;
  manageUrl: string;
  pending?: boolean;
  lang?: EmailLang | string | null;
}) {
  const lang = emailLang(params.lang);
  const date = dateStrInTz(params.startsAt);
  const time = timeStrInTz(params.startsAt);
  const endTime = timeStrInTz(params.endsAt);
  const subject = params.pending
    ? SUBJECTS[lang].resourcePending(params.resourceName)
    : SUBJECTS[lang].resourceConfirmed(params.resourceName);
  await sendMail({
    to: params.to,
    subject,
    html: resourceBookingConfirmedHtml({
      lang,
      guestName: params.guestName,
      restaurantName: params.restaurantName,
      restaurantPhone: params.restaurantPhone,
      resourceName: params.resourceName,
      date: formatEmailDate(date, lang),
      time,
      endTime,
      partySize: params.partySize,
      priceCents: params.priceCents,
      manageUrl: params.manageUrl,
      pending: !!params.pending,
    }),
    fromName: params.restaurantName,
  });
}

export async function sendLoyaltyCardIssuedEmail(params: {
  email: string;
  firstName: string;
  restaurantName: string;
  cardNumber: string;
  cardUrl: string;
  appleWalletUrl?: string;
  googleWalletUrl?: string;
  rewardTitle: string;
  createAccountUrl?: string;
}) {
  await sendMail({
    to: params.email,
    subject: `Deine Treuekarte für ${params.restaurantName}`,
    html: guestLoyaltyCardIssuedHtml({
      firstName: params.firstName,
      restaurantName: params.restaurantName,
      cardNumber: params.cardNumber,
      cardUrl: params.cardUrl,
      appleWalletUrl: params.appleWalletUrl,
      googleWalletUrl: params.googleWalletUrl,
      rewardTitle: params.rewardTitle,
      createAccountUrl: params.createAccountUrl,
    }),
    fromName: params.restaurantName,
  });
}
