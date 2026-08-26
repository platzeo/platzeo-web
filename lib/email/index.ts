import { sendMail } from "./transport";
import {
  bookingConfirmedHtml,
  bookingPendingHtml,
  bookingCancelledHtml,
  bookingReminderHtml,
  bookingVerificationHtml,
  passwordResetHtml,
  userInviteHtml,
  guestMagicLinkHtml,
  guestLoyaltyCardIssuedHtml,
  eventSignupConfirmedHtml,
  resourceBookingConfirmedHtml,
  formatDateDE,
  type ReservationEmailData,
} from "./templates";

interface SendReservationEmailParams {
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
}

function buildData(params: SendReservationEmailParams): ReservationEmailData {
  return {
    guestName: `${params.guestFirstName} ${params.guestLastName}`,
    restaurantName: params.restaurantName,
    restaurantAddress: params.restaurantAddress || "",
    restaurantPhone: params.restaurantPhone || "",
    date: formatDateDE(params.date),
    time: params.time,
    partySize: params.partySize,
    manageUrl: params.manageUrl,
  };
}

export async function sendBookingConfirmedEmail(params: SendReservationEmailParams) {
  const data = buildData(params);
  await sendMail({
    to: params.guestEmail,
    subject: `Reservierung bestätigt – ${params.restaurantName}`,
    html: bookingConfirmedHtml(data),
    fromName: params.restaurantName,
  });
}

export async function sendBookingPendingEmail(params: SendReservationEmailParams) {
  const data = buildData(params);
  await sendMail({
    to: params.guestEmail,
    subject: `Reservierungsanfrage – ${params.restaurantName}`,
    html: bookingPendingHtml(data),
    fromName: params.restaurantName,
  });
}

export async function sendBookingCancelledEmail(params: SendReservationEmailParams) {
  const data = buildData(params);
  await sendMail({
    to: params.guestEmail,
    subject: `Reservierung storniert – ${params.restaurantName}`,
    html: bookingCancelledHtml(data),
    fromName: params.restaurantName,
  });
}

export async function sendBookingReminderEmail(params: SendReservationEmailParams) {
  const data = buildData(params);
  await sendMail({
    to: params.guestEmail,
    subject: `Erinnerung: Reservierung morgen – ${params.restaurantName}`,
    html: bookingReminderHtml(data),
    fromName: params.restaurantName,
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
}) {
  await sendMail({
    to: params.guestEmail,
    subject: `Reservierung bestätigen – ${params.restaurantName}`,
    html: bookingVerificationHtml({
      guestName: params.guestName,
      restaurantName: params.restaurantName,
      verifyUrl: params.verifyUrl,
      date: formatDateDE(params.date),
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
}) {
  await sendMail({
    to: params.email,
    subject: "Dein Anmeldelink – platzeo",
    html: guestMagicLinkHtml({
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
}) {
  const date = params.eventStartsAt.toISOString().split("T")[0];
  const time = params.eventStartsAt
    .toISOString()
    .split("T")[1]
    .substring(0, 5);
  await sendMail({
    to: params.to,
    subject: `Anmeldung bestätigt – ${params.eventTitle}`,
    html: eventSignupConfirmedHtml({
      guestName: params.guestName,
      restaurantName: params.restaurantName,
      restaurantPhone: params.restaurantPhone,
      eventTitle: params.eventTitle,
      date: formatDateDE(date),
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
}) {
  const date = params.startsAt.toISOString().split("T")[0];
  const time = params.startsAt.toISOString().split("T")[1].substring(0, 5);
  const endTime = params.endsAt.toISOString().split("T")[1].substring(0, 5);
  const subject = params.pending
    ? `Anfrage eingegangen – ${params.resourceName}`
    : `Buchung bestätigt – ${params.resourceName}`;
  await sendMail({
    to: params.to,
    subject,
    html: resourceBookingConfirmedHtml({
      guestName: params.guestName,
      restaurantName: params.restaurantName,
      restaurantPhone: params.restaurantPhone,
      resourceName: params.resourceName,
      date: formatDateDE(date),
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
