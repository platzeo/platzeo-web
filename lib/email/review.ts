/** The mail after a visit that asks for a review (lib/reviews), German and English. */
import { escapeHtml as h, escapeUrl as u } from "@/lib/security";
import { withRestaurantBrand } from "./brand";
import type { MailMessage } from "./transport";
import {
  TEXT_MUTED,
  TEXT_PRIMARY,
  formatEmailDate,
  headline,
  layout,
  ownText,
  paragraph,
  primaryButton,
  restaurantContactLine,
  type EmailLang,
  type ReservationEmailData,
} from "./templates";

const strong = (value: string) => `<strong style="color:${TEXT_PRIMARY};">${h(value)}</strong>`;

// Every guest is asked the same, whatever the visit was like: no question
// first that only leads the happy ones to the review page.
const COPY = {
  de: {
    subject: (r: string) => `Wie war Ihr Besuch? – ${r}`,
    title: "Wie war Ihr Besuch?",
    greeting: (name: string) => `Guten Tag ${h(name)},`,
    intro: (r: string, date: string) => `Sie waren am ${h(date)} bei ${strong(r)} zu Gast. Wir freuen uns über Ihre Bewertung.`,
    button: "Bewertung schreiben",
    contact: "Bei Fragen erreichen Sie",
    footer: "Sie erhalten diese E-Mail, weil Sie online einen Tisch reserviert haben.",
    end: "Keine E-Mails zu Bewertungen mehr",
  },
  en: {
    subject: (r: string) => `How was your visit? – ${r}`,
    title: "How was your visit?",
    greeting: (name: string) => `Dear ${h(name)},`,
    intro: (r: string, date: string) => `Thank you for visiting ${strong(r)} on ${h(date)}. We would love to read your review.`,
    button: "Write a review",
    contact: "For questions, please contact",
    footer: "You are receiving this email because you booked a table online.",
    end: "Unsubscribe from review emails",
  },
} satisfies Record<EmailLang, unknown>;

export async function reviewMail(params: {
  restaurantId: string;
  to: string;
  guestName: string;
  restaurantName: string;
  restaurantPhone: string | null;
  restaurantEmail: string | null;
  date: string;
  time: string;
  partySize: number;
  reviewUrl: string;
  /** Ends these mails. */
  endUrl: string;
  lang: EmailLang;
  own?: ReservationEmailData["own"];
}): Promise<MailMessage> {
  const { lang } = params;
  const c = COPY[lang];
  const date = formatEmailDate(params.date, lang);
  const facts = { own: params.own, guestName: params.guestName, date, time: params.time, partySize: params.partySize };
  const html = layout(
    `
    ${headline(c.title)}
    ${paragraph(c.greeting(params.guestName))}
    ${paragraph(c.intro(params.restaurantName, date))}
    ${ownText(facts, "above")}
    ${primaryButton(params.reviewUrl, c.button)}
    ${ownText(facts, "below")}
    ${restaurantContactLine({ ...params }, c.contact)}
  `,
    "reservation",
    lang,
    `${c.footer} <a href="${u(params.endUrl)}" style="color:${TEXT_MUTED};">${c.end}</a>`,
  );
  return {
    to: params.to,
    subject: c.subject(params.restaurantName),
    html: await withRestaurantBrand(html, params),
    fromName: params.restaurantName,
    replyTo: params.restaurantEmail,
  };
}
