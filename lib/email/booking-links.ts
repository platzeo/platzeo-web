/** The mail to a guest who lost the link: one for everything that lies ahead. */
import { escapeHtml as h } from "@/lib/security";
import { withRestaurantBrand } from "./brand";
import type { MailMessage } from "./transport";
import {
  detailRow,
  detailTable,
  formatEmailDate,
  headline,
  layout,
  paragraph,
  primaryButton,
  restaurantContactLine,
  type EmailLang,
} from "./templates";

const COPY = {
  de: {
    title: "Ihre Reservierungen",
    subject: (r: string) => `Ihre Links – ${r}`,
    greeting: "Guten Tag,",
    intro: "hier ändern Sie oder sagen Sie ab:",
    dateTime: "Datum &amp; Uhrzeit",
    persons: "Personen",
    table: "Tisch",
    clock: " Uhr",
    button: "Ändern oder absagen",
    contact: "Bei Fragen erreichen Sie",
    footer: "Sie erhalten diese E-Mail, weil jemand auf der Buchungsseite nach Reservierungen mit Ihrer Adresse gefragt hat. Waren Sie das nicht, müssen Sie nichts tun.",
  },
  en: {
    title: "Your reservations",
    subject: (r: string) => `Your links – ${r}`,
    greeting: "Hello,",
    intro: "Here you can change or cancel:",
    dateTime: "Date &amp; time",
    persons: "Guests",
    table: "Table",
    clock: "",
    button: "Change or cancel",
    contact: "For questions, please contact",
    footer: "You are receiving this email because somebody asked for reservations with your address on the booking page. If that was not you, there is nothing to do.",
  },
} as const;

export async function bookingLinksMail(data: {
  restaurantId: string;
  to: string;
  restaurantName: string;
  restaurantPhone?: string | null;
  restaurantEmail?: string | null;
  lang: EmailLang;
  bookings: { title: string | null; date: string; time: string; partySize: number; url: string }[];
}): Promise<MailMessage> {
  const c = COPY[data.lang];
  const html = layout(
    `
    ${headline(c.title)}
    ${paragraph(c.greeting)}
    ${paragraph(c.intro)}
    ${data.bookings
      .map(
        (b) => `${detailTable(
          [
            detailRow(b.title === null ? c.table : h(b.title), h(data.restaurantName)),
            detailRow(c.dateTime, `${h(formatEmailDate(b.date, data.lang))}, ${h(b.time)}${c.clock}`),
            detailRow(c.persons, h(b.partySize), true),
          ].join("\n  "),
        )}
    ${primaryButton(b.url, c.button)}`,
      )
      .join("\n    ")}
    ${restaurantContactLine(
      { lang: data.lang, restaurantName: data.restaurantName, restaurantPhone: data.restaurantPhone, restaurantEmail: data.restaurantEmail },
      c.contact,
    )}
  `,
    "reservation",
    data.lang,
    c.footer,
  );
  return {
    to: data.to,
    subject: c.subject(data.restaurantName),
    html: await withRestaurantBrand(html, data),
    fromName: data.restaurantName,
    replyTo: data.restaurantEmail,
  };
}
