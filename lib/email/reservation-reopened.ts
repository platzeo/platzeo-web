/**
 * The mail a guest gets when the restaurant takes a "no" back: a request it
 * had declined (or a reservation it had cancelled) is an open request again.
 * The guest holds a mail that says the opposite, so this one says that the
 * earlier answer no longer applies and that the confirmation is still to
 * come.
 *
 * In a file of its own next to the other templates; it uses their layout and
 * building blocks. German or English by the restaurant's booking language.
 */
import { escapeHtml as h } from "@/lib/security";
import type { MailMessage } from "./transport";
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

const COPY = {
  de: {
    subject: (restaurant: string) => `Ihre Anfrage ist wieder offen – ${restaurant}`,
    title: "Ihre Anfrage ist wieder offen",
    greeting: (name: string) => `Guten Tag ${h(name)},`,
    intro: (restaurant: string) =>
      `<strong style="color:${TEXT_PRIMARY};">${h(restaurant)}</strong> prüft Ihre Reservierungsanfrage für den folgenden Termin erneut.`,
    // What no longer applies depends on how the request had ended.
    takenBack: {
      declined: "Die Absage, die Sie zuvor erhalten haben, gilt nicht mehr.",
      guest: "Ihre Stornierung der Anfrage gilt damit nicht mehr.",
      expired: "Die Nachricht, dass Ihre Anfrage verfallen ist, gilt nicht mehr.",
    },
    next: "Der Tisch ist damit noch nicht reserviert. Sie erhalten eine weitere E-Mail, sobald Ihre Anfrage bestätigt ist.",
    restaurant: "Restaurant",
    dateTime: "Datum &amp; Uhrzeit",
    persons: "Personen",
    time: (time: string) => `${h(time)} Uhr`,
    contact: "Bei Fragen erreichen Sie",
  },
  en: {
    subject: (restaurant: string) => `Your request is open again – ${restaurant}`,
    title: "Your request is open again",
    greeting: (name: string) => `Dear ${h(name)},`,
    intro: (restaurant: string) =>
      `<strong style="color:${TEXT_PRIMARY};">${h(restaurant)}</strong> is looking at your reservation request for the date below again.`,
    takenBack: {
      declined: "The earlier message that it could not be accepted no longer applies.",
      guest: "Your cancellation of the request no longer applies.",
      expired: "The message that your request had expired no longer applies.",
    },
    next: "This does not reserve the table yet. You will get another e-mail as soon as your request is confirmed.",
    restaurant: "Restaurant",
    dateTime: "Date &amp; time",
    persons: "Guests",
    time: (time: string) => h(time),
    contact: "For questions, please contact",
  },
} as const;

export interface ReservationReopenedMail {
  /** The restaurant the mail is sent for: its colour and logo are looked up by this. */
  restaurantId: string;
  guestEmail: string;
  guestFirstName: string;
  guestLastName: string;
  restaurantName: string;
  restaurantPhone?: string | null;
  /** The restaurant's own address: an answer to the mail goes there. */
  restaurantEmail?: string | null;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM or HH:MM:SS
  partySize: number;
  /** `restaurants.bookingLanguage`. */
  lang?: string | null;
  /**
   * How the request had ended: declined by the restaurant (the default),
   * cancelled by the guest, or run out unconfirmed. The guest holds a
   * different message in each case, and the mail names the right one.
   */
  ending?: "declined" | "guest" | "expired";
}

export function reservationReopenedHtml(data: ReservationReopenedMail): string {
  const lang: EmailLang = data.lang === "en" ? "en" : "de";
  const c = COPY[lang];
  const name = `${data.guestFirstName} ${data.guestLastName}`.trim();
  const contact = restaurantContactLine(
    { lang, restaurantName: data.restaurantName, restaurantPhone: data.restaurantPhone, restaurantEmail: data.restaurantEmail },
    c.contact,
  );
  return layout(
    `
    ${headline(c.title, TEXT_PRIMARY)}
    ${paragraph(c.greeting(name))}
    ${paragraph(`${c.intro(data.restaurantName)} ${c.takenBack[data.ending ?? "declined"]}`)}
    ${detailTable(
      [
        detailRow(c.restaurant, h(data.restaurantName)),
        detailRow(c.dateTime, `${h(formatEmailDate(data.date, lang))}, ${c.time(data.time.slice(0, 5))}`),
        detailRow(c.persons, h(data.partySize), true),
      ].join("\n  "),
    )}
    ${paragraph(c.next)}
    ${contact}
  `,
    "reservation",
    lang,
  );
}

export async function reservationReopenedMail(data: ReservationReopenedMail): Promise<MailMessage> {
  const lang: EmailLang = data.lang === "en" ? "en" : "de";
  return {
    to: data.guestEmail,
    subject: COPY[lang].subject(data.restaurantName),
    html: await withRestaurantBrand(reservationReopenedHtml(data), data),
    fromName: data.restaurantName,
    replyTo: data.restaurantEmail,
  };
}
