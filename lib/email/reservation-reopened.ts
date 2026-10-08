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
import { sendMail } from "./transport";
import { withRestaurantBrand } from "./brand";
import {
  BORDER_COLOR,
  BRAND_GREEN,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
  detailRow,
  detailTable,
  formatEmailDate,
  headline,
  layout,
  paragraph,
  telHref,
  type EmailLang,
} from "./templates";

const COPY = {
  de: {
    subject: (restaurant: string) => `Ihre Anfrage ist wieder offen – ${restaurant}`,
    title: "Ihre Anfrage ist wieder offen",
    greeting: (name: string) => `Guten Tag ${h(name)},`,
    intro: (restaurant: string) =>
      `<strong style="color:${TEXT_PRIMARY};">${h(restaurant)}</strong> prüft Ihre Reservierungsanfrage für den folgenden Termin erneut. Die Absage, die Sie zuvor erhalten haben, gilt nicht mehr.`,
    next: "Der Tisch ist damit noch nicht reserviert. Sie erhalten eine weitere E-Mail, sobald Ihre Anfrage bestätigt ist.",
    restaurant: "Restaurant",
    dateTime: "Datum &amp; Uhrzeit",
    persons: "Personen",
    time: (time: string) => `${h(time)} Uhr`,
    contact: (restaurant: string) => `Bei Fragen erreichen Sie <strong>${h(restaurant)}</strong>`,
    contactAt: "unter",
  },
  en: {
    subject: (restaurant: string) => `Your request is open again – ${restaurant}`,
    title: "Your request is open again",
    greeting: (name: string) => `Dear ${h(name)},`,
    intro: (restaurant: string) =>
      `<strong style="color:${TEXT_PRIMARY};">${h(restaurant)}</strong> is looking at your reservation request for the date below again. The earlier message that it could not be accepted no longer applies.`,
    next: "This does not reserve the table yet. You will get another e-mail as soon as your request is confirmed.",
    restaurant: "Restaurant",
    dateTime: "Date &amp; time",
    persons: "Guests",
    time: (time: string) => h(time),
    contact: (restaurant: string) => `For questions, please contact <strong>${h(restaurant)}</strong>`,
    contactAt: "at",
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
}

export function reservationReopenedHtml(data: ReservationReopenedMail): string {
  const lang: EmailLang = data.lang === "en" ? "en" : "de";
  const c = COPY[lang];
  const name = `${data.guestFirstName} ${data.guestLastName}`.trim();
  const phone = (data.restaurantPhone ?? "").trim();
  const contact = phone
    ? `<p style="margin:8px 0 0;padding-top:20px;border-top:1px solid ${BORDER_COLOR};font-size:14px;color:${TEXT_SECONDARY};line-height:1.6;">
  ${c.contact(data.restaurantName)} ${c.contactAt} <a href="${telHref(phone)}" style="color:${BRAND_GREEN};text-decoration:none;font-weight:600;">${h(phone)}</a>.
</p>`
    : "";
  return layout(
    `
    ${headline(c.title, TEXT_PRIMARY)}
    ${paragraph(c.greeting(name))}
    ${paragraph(c.intro(data.restaurantName))}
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

export async function sendReservationReopenedEmail(data: ReservationReopenedMail): Promise<void> {
  const lang: EmailLang = data.lang === "en" ? "en" : "de";
  await sendMail({
    to: data.guestEmail,
    subject: COPY[lang].subject(data.restaurantName),
    html: await withRestaurantBrand(reservationReopenedHtml(data), data),
    fromName: data.restaurantName,
    replyTo: data.restaurantEmail,
  });
}
