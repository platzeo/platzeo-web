/**
 * The mail a guest gets when staff take a confirmation back: a reservation,
 * an event sign-up or an activity booking that was confirmed is an open
 * request again ("Rückgängig" after "Bestätigen", or "Offen" chosen again).
 *
 * The guest holds a mail that says it is confirmed. That mail left at once
 * when it was confirmed (nothing holds it back to be withdrawn), so the guest
 * is told that it does not hold yet and that the restaurant will answer
 * (S2CE-1).
 *
 * In a file of its own next to the other templates; it uses their layout and
 * building blocks. German or English, in the language of the booking.
 */
import { escapeHtml as h } from "@/lib/security";
import { sendMail } from "./transport";
import { withRestaurantBrand } from "./brand";
import {
  TEXT_PRIMARY,
  detailRow,
  detailTable,
  formatEmailDate,
  headline,
  layout,
  paragraph,
  restaurantContactLine,
  type EmailLang,
} from "./templates";

export type NotConfirmedKind = "reservation" | "signup" | "activity";

const strong = (text: string) => `<strong style="color:${TEXT_PRIMARY};">${h(text)}</strong>`;

const COPY = {
  de: {
    reservation: {
      subject: (restaurant: string) => `Ihre Reservierung ist noch nicht bestätigt – ${restaurant}`,
      title: "Ihre Reservierung ist noch nicht bestätigt",
      intro: (restaurant: string) =>
        `${strong(restaurant)} hat die Bestätigung Ihrer Reservierung zurückgenommen. Ihre Anfrage für den folgenden Termin ist wieder offen; die Bestätigung, die Sie erhalten haben, gilt nicht.`,
      what: "Restaurant",
    },
    signup: {
      subject: (_restaurant: string, title: string) => `Ihre Anmeldung ist noch nicht bestätigt – ${title}`,
      title: "Ihre Anmeldung ist noch nicht bestätigt",
      intro: (restaurant: string, title: string) =>
        `${strong(restaurant)} hat die Bestätigung Ihrer Anmeldung zu ${strong(title)} zurückgenommen. Ihre Anmeldung ist wieder offen; die Bestätigung, die Sie erhalten haben, gilt nicht.`,
      what: "Veranstaltung",
    },
    activity: {
      subject: (_restaurant: string, title: string) => `Ihre Buchung ist noch nicht bestätigt – ${title}`,
      title: "Ihre Buchung ist noch nicht bestätigt",
      intro: (restaurant: string, title: string) =>
        `${strong(restaurant)} hat die Bestätigung Ihrer Buchung von ${strong(title)} zurückgenommen. Ihre Anfrage ist wieder offen; die Bestätigung, die Sie erhalten haben, gilt nicht.`,
      what: "Aktivität",
    },
    greeting: (name: string) => `Guten Tag ${h(name)},`,
    next: "Das Restaurant meldet sich bei Ihnen, sobald es über Ihre Anfrage entschieden hat.",
    dateTime: "Datum &amp; Uhrzeit",
    persons: "Personen",
    time: (time: string) => `${h(time)} Uhr`,
    contact: "Bei Fragen erreichen Sie",
  },
  en: {
    reservation: {
      subject: (restaurant: string) => `Your reservation is not confirmed yet – ${restaurant}`,
      title: "Your reservation is not confirmed yet",
      intro: (restaurant: string) =>
        `${strong(restaurant)} has taken back the confirmation of your reservation. Your request for the date below is open again; the confirmation you received does not apply.`,
      what: "Restaurant",
    },
    signup: {
      subject: (_restaurant: string, title: string) => `Your sign-up is not confirmed yet – ${title}`,
      title: "Your sign-up is not confirmed yet",
      intro: (restaurant: string, title: string) =>
        `${strong(restaurant)} has taken back the confirmation of your sign-up for ${strong(title)}. Your sign-up is open again; the confirmation you received does not apply.`,
      what: "Event",
    },
    activity: {
      subject: (_restaurant: string, title: string) => `Your booking is not confirmed yet – ${title}`,
      title: "Your booking is not confirmed yet",
      intro: (restaurant: string, title: string) =>
        `${strong(restaurant)} has taken back the confirmation of your booking of ${strong(title)}. Your request is open again; the confirmation you received does not apply.`,
      what: "Activity",
    },
    greeting: (name: string) => `Dear ${h(name)},`,
    next: "The restaurant will get back to you as soon as it has decided on your request.",
    dateTime: "Date &amp; time",
    persons: "Guests",
    time: (time: string) => h(time),
    contact: "For questions, please contact",
  },
} as const;

export interface NotConfirmedMail {
  kind: NotConfirmedKind;
  /** The restaurant the mail is sent for: its colour and logo are looked up by this. */
  restaurantId: string;
  to: string;
  guestName: string;
  restaurantName: string;
  restaurantPhone?: string | null;
  /** The restaurant's own address: an answer to the mail goes there. */
  restaurantEmail?: string | null;
  /** The event's title or the activity's name; not used for a reservation. */
  title?: string;
  /** YYYY-MM-DD, in the restaurant's zone. */
  date: string;
  /** "19:00" or "19:00–21:00", in the restaurant's zone. */
  time: string;
  partySize: number;
  /** The booking's language; anything but "en" is German. */
  lang?: string | null;
}

export function notConfirmedHtml(data: NotConfirmedMail): string {
  const lang: EmailLang = data.lang === "en" ? "en" : "de";
  const c = COPY[lang];
  const k = c[data.kind];
  const title = data.title ?? "";
  const contact = restaurantContactLine(
    { lang, restaurantName: data.restaurantName, restaurantPhone: data.restaurantPhone, restaurantEmail: data.restaurantEmail },
    c.contact,
  );
  return layout(
    `
    ${headline(k.title, TEXT_PRIMARY)}
    ${paragraph(c.greeting(data.guestName))}
    ${paragraph(k.intro(data.restaurantName, title))}
    ${detailTable(
      [
        detailRow(k.what, h(data.kind === "reservation" ? data.restaurantName : title)),
        detailRow(c.dateTime, `${h(formatEmailDate(data.date, lang))}, ${c.time(data.time)}`),
        detailRow(c.persons, h(data.partySize), true),
      ].join("\n  "),
    )}
    ${paragraph(c.next)}
    ${contact}
  `,
    data.kind === "reservation" ? "reservation" : data.kind === "signup" ? "event" : "activity",
    lang,
  );
}

export function notConfirmedSubject(data: Pick<NotConfirmedMail, "kind" | "lang" | "restaurantName" | "title">): string {
  const lang: EmailLang = data.lang === "en" ? "en" : "de";
  return COPY[lang][data.kind].subject(data.restaurantName, data.title ?? "");
}

/** Resolves to whether the mail went out. Never throws. */
export async function sendNotConfirmedEmail(data: NotConfirmedMail): Promise<boolean> {
  try {
    return await sendMail({
      to: data.to,
      subject: notConfirmedSubject(data),
      html: await withRestaurantBrand(notConfirmedHtml(data), data),
      fromName: data.restaurantName,
      replyTo: data.restaurantEmail,
    });
  } catch (err) {
    console.error("not confirmed mail failed", err);
    return false;
  }
}
