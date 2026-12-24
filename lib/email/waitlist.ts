/** The mails to a guest on the waitlist (lib/waitlist), German and English. */
import { escapeHtml as h } from "@/lib/security";
import { withRestaurantBrand } from "./brand";
import type { MailMessage } from "./transport";
import {
  TEXT_PRIMARY,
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

const strong = (value: string) => `<strong style="color:${TEXT_PRIMARY};">${h(value)}</strong>`;

const COPY = {
  de: {
    greeting: (name: string) => `Guten Tag ${h(name)},`,
    restaurant: "Restaurant",
    dateTime: "Datum &amp; Uhrzeit",
    persons: "Personen",
    window: (from: string, to: string) => (from === to ? `${h(from)} Uhr` : `zwischen ${h(from)} und ${h(to)} Uhr`),
    contact: "Bei Fragen erreichen Sie",
    footer: "Sie erhalten diese E-Mail, weil Sie sich auf die Warteliste gesetzt haben. Ihr Eintrag wird nach dem Tag gelöscht.",
    joined: {
      subject: (r: string) => `Sie stehen auf der Warteliste – ${r}`,
      title: "Sie stehen auf der Warteliste",
      intro: (r: string) =>
        `${strong(r)} meldet sich per E-Mail, wenn ein Tisch für Sie frei wird. Es ist noch <strong>kein Tisch reserviert</strong>.`,
      button: "Eintrag ansehen oder löschen",
    },
    offer: {
      subject: (r: string) => `Ein Tisch ist frei geworden – ${r}`,
      title: "Ein Tisch ist frei geworden",
      intro: (r: string, until: string) =>
        `${strong(r)} hält ihn für Sie bis <strong>${h(until)}</strong> frei. Bitte nehmen Sie ihn bis dahin an.`,
      button: "Tisch nehmen",
    },
    ended: {
      subject: (r: string) => `Der Tisch ist nicht mehr für Sie frei – ${r}`,
      title: "Der Tisch ist nicht mehr für Sie frei",
      expired: "die Zeit, in der Sie den angebotenen Tisch annehmen konnten, ist vorbei.",
      withdrawn: (r: string) => `${strong(r)} musste das Angebot für den Tisch leider zurücknehmen.`,
      next: "Sie stehen weiter auf der Warteliste. Wenn wieder ein Tisch frei wird, erhalten Sie eine E-Mail.",
      button: "Eintrag ansehen oder löschen",
    },
    closed: {
      subject: (_r: string, day: string) => `Die Warteliste für ${day} ist geschlossen`,
      title: "Die Warteliste ist geschlossen",
      intro: (r: string) => `für diesen Tag kann ${strong(r)} Ihnen leider keinen Tisch mehr anbieten. Ihr Eintrag ist gelöscht.`,
      button: "",
    },
  },
  en: {
    greeting: (name: string) => `Dear ${h(name)},`,
    restaurant: "Restaurant",
    dateTime: "Date &amp; time",
    persons: "Guests",
    window: (from: string, to: string) => (from === to ? h(from) : `between ${h(from)} and ${h(to)}`),
    contact: "For questions, please contact",
    footer: "You are receiving this email because you joined the waitlist. Your entry is deleted after the day.",
    joined: {
      subject: (r: string) => `You are on the waitlist – ${r}`,
      title: "You are on the waitlist",
      intro: (r: string) =>
        `${strong(r)} will send you an email when a table becomes free for you. <strong>No table is reserved</strong> yet.`,
      button: "View or delete your entry",
    },
    offer: {
      subject: (r: string) => `A table has become free – ${r}`,
      title: "A table has become free",
      intro: (r: string, until: string) =>
        `${strong(r)} is holding it for you until <strong>${h(until)}</strong>. Please accept it by then.`,
      button: "Take the table",
    },
    ended: {
      subject: (r: string) => `The table is no longer held for you – ${r}`,
      title: "The table is no longer held for you",
      expired: "the time to accept the table you were offered is over.",
      withdrawn: (r: string) => `unfortunately ${strong(r)} had to take back the offer.`,
      next: "You are still on the waitlist. You will get an email when another table becomes free.",
      button: "View or delete your entry",
    },
    closed: {
      subject: (_r: string, day: string) => `The waitlist for ${day} is closed`,
      title: "The waitlist is closed",
      intro: (r: string) => `unfortunately ${strong(r)} can no longer offer you a table on this day. Your entry has been deleted.`,
      button: "",
    },
  },
} as const;

export type WaitlistMail = {
  kind: "joined" | "offer" | "ended" | "closed";
  restaurantId: string;
  to: string;
  guestName: string;
  restaurantName: string;
  restaurantPhone?: string | null;
  restaurantEmail?: string | null;
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM: what the guest would take, for an offer the start of the visit twice. */
  timeFrom: string;
  timeTo: string;
  partySize: number;
  /** "18:30 Uhr" or "Freitag, 18:30 Uhr": when an offer ends. */
  until?: string;
  withdrawn?: boolean;
  /** The page of the entry; none when it is deleted. */
  url?: string;
  lang?: string | null;
};

export async function waitlistMail(data: WaitlistMail): Promise<MailMessage> {
  const lang: EmailLang = data.lang === "en" ? "en" : "de";
  const c = COPY[lang];
  const own = c[data.kind];
  const texts =
    data.kind === "joined"
      ? [c.joined.intro(data.restaurantName)]
      : data.kind === "offer"
        ? [c.offer.intro(data.restaurantName, data.until ?? "")]
        : data.kind === "closed"
          ? [c.closed.intro(data.restaurantName)]
          : [data.withdrawn ? c.ended.withdrawn(data.restaurantName) : c.ended.expired, c.ended.next];
  const html = layout(
    `
    ${headline(own.title, data.kind === "ended" || data.kind === "closed" ? TEXT_PRIMARY : undefined)}
    ${paragraph(c.greeting(data.guestName))}
    ${texts.map(paragraph).join("\n    ")}
    ${detailTable(
      [
        detailRow(c.restaurant, h(data.restaurantName)),
        detailRow(c.dateTime, `${h(formatEmailDate(data.date, lang))}, ${c.window(data.timeFrom, data.timeTo)}`),
        detailRow(c.persons, h(data.partySize), true),
      ].join("\n  "),
    )}
    ${data.url ? primaryButton(data.url, own.button) : ""}
    ${restaurantContactLine(
      { lang, restaurantName: data.restaurantName, restaurantPhone: data.restaurantPhone, restaurantEmail: data.restaurantEmail },
      c.contact,
    )}
  `,
    "reservation",
    lang,
    c.footer,
  );
  return {
    to: data.to,
    subject: own.subject(data.restaurantName, formatEmailDate(data.date, lang)),
    html: await withRestaurantBrand(html, data),
    fromName: data.restaurantName,
    replyTo: data.restaurantEmail,
  };
}
