/**
 * Mails a guest gets when the restaurant changes something about an event
 * sign-up: staff cancelled the sign-up, the event was moved or called off.
 * (The confirmation itself is `eventSignupConfirmedMail` in ./index.)
 *
 * German or English by the restaurant's booking language, like every other
 * guest mail.
 */
import type { MailMessage } from "./transport";
import { withRestaurantBrand } from "./brand";
import { dateStrInTz } from "@/lib/dates";
import { eventTimeRange } from "./event-time";
import { escapeHtml } from "@/lib/security";
import {
  formatEmailDate,
  headline,
  layout,
  paragraph,
  primaryButton,
  restaurantContactLine,
  TEXT_MUTED,
  TEXT_PRIMARY,
  type EmailLang,
} from "./templates";

const h = escapeHtml;

const strong = (text: string) => `<strong style="color:${TEXT_PRIMARY};">${h(text)}</strong>`;

const COPY = {
  de: {
    greeting: (name: string) => `Guten Tag ${h(name)},`,
    event: "Veranstaltung",
    dateTime: "Datum &amp; Uhrzeit",
    persons: "Personen",
    time: (t: string) => `${t} Uhr`,
    contact: "Bei Fragen erreichen Sie",
    signupCancelled: {
      subject: (title: string) => `Ihre Anmeldung wurde storniert – ${title}`,
      title: "Ihre Anmeldung wurde storniert",
      intro: (title: string, r: string) =>
        `${strong(r)} hat Ihre Anmeldung für ${strong(title)} storniert. Die Plätze sind nicht mehr für Sie reserviert.`,
    },
    before: "Bisher",
    manage: "Anmeldung verwalten",
    eventMoved: {
      subject: (title: string) => `Neuer Termin – ${title}`,
      title: "Neuer Termin",
      intro: (title: string, r: string) =>
        `${strong(title)} bei ${strong(r)} findet zu einer anderen Zeit statt. Ihre Anmeldung gilt weiter.`,
      cancel: "Passt Ihnen das nicht, stornieren Sie bitte über den Knopf.",
    },
    eventCancelled: {
      subject: (title: string) => `Veranstaltung abgesagt – ${title}`,
      title: "Veranstaltung abgesagt",
      intro: (title: string, r: string) =>
        `leider findet ${strong(title)} bei ${strong(r)} nicht statt. Ihre Anmeldung ist damit hinfällig, Sie müssen nichts weiter tun.`,
    },
  },
  en: {
    greeting: (name: string) => `Dear ${h(name)},`,
    event: "Event",
    dateTime: "Date &amp; time",
    persons: "Guests",
    time: (t: string) => t,
    contact: "For questions, please contact",
    signupCancelled: {
      subject: (title: string) => `Your sign-up was cancelled – ${title}`,
      title: "Your sign-up was cancelled",
      intro: (title: string, r: string) =>
        `${strong(r)} has cancelled your sign-up for ${strong(title)}. The seats are no longer held for you.`,
    },
    before: "Before",
    manage: "Manage sign-up",
    eventMoved: {
      subject: (title: string) => `New date – ${title}`,
      title: "New date",
      intro: (title: string, r: string) =>
        `${strong(title)} at ${strong(r)} takes place at another time. Your sign-up is still valid.`,
      cancel: "If that does not suit you, please cancel with the button.",
    },
    eventCancelled: {
      subject: (title: string) => `Event cancelled – ${title}`,
      title: "Event cancelled",
      intro: (title: string, r: string) =>
        `Unfortunately ${strong(title)} at ${strong(r)} will not take place. Your sign-up is void, there is nothing you need to do.`,
    },
  },
} as const;

export interface EventNoticeParams {
  /** The restaurant the mail is sent for: its colour and logo are looked up by this. */
  restaurantId: string;
  to: string;
  guestName: string;
  restaurantName: string;
  restaurantPhone?: string | null;
  /** The restaurant's own address: an answer to the mail goes there. */
  restaurantEmail?: string | null;
  eventTitle: string;
  eventStartsAt: Date;
  /** When the event ends; the mail then shows "19:00–22:00" like the confirmation (S2CB-02). */
  eventEndsAt?: Date | null;
  partySize: number;
  /** What becomes of the money of a guest who has paid. */
  note?: string | null;
  /** `restaurants.bookingLanguage`; anything but "en" is German. */
  lang?: EmailLang | string | null;
}

/** The facts as plain rows under a rule: no box inside the card. */
function details(rows: [string, string][]): string {
  const body = rows
    .map(
      ([label, value], i) =>
        `<p style="margin:0 0 4px;font-size:13px;color:${TEXT_MUTED};">${label}</p>
  <p style="margin:0 0 ${i === rows.length - 1 ? 0 : 16}px;font-size:16px;font-weight:600;color:${TEXT_PRIMARY};">${value}</p>`,
    )
    .join("\n  ");
  return `<div style="margin:28px 0;">
  ${body}
</div>`;
}

type Moved = { previous: string | null; manageUrl: string | null };

function noticeHtml(kind: "signupCancelled" | "eventMoved" | "eventCancelled", params: EventNoticeParams, lang: EmailLang, moved?: Moved): string {
  const c = COPY[lang];
  const date = formatEmailDate(dateStrInTz(params.eventStartsAt), lang);
  const time = c.time(eventTimeRange(params.eventStartsAt, params.eventEndsAt));
  // Without a phone number the line says how else, or that there is no way.
  const contact = restaurantContactLine(
    {
      lang,
      restaurantName: params.restaurantName,
      restaurantPhone: params.restaurantPhone,
      restaurantEmail: params.restaurantEmail,
      plain: true,
    },
    c.contact,
  );
  return layout(
    `
    ${headline(c[kind].title)}
    ${paragraph(c.greeting(params.guestName))}
    ${paragraph(c[kind].intro(params.eventTitle, params.restaurantName))}
    ${details([
      [c.event, h(params.eventTitle)],
      [c.dateTime, `${h(date)}, ${h(time)}`],
      ...(moved?.previous
        ? [[c.before, `${h(formatEmailDate(moved.previous.slice(0, 10), lang))}, ${h(c.time(moved.previous.slice(11, 16)))}`] as [string, string]]
        : []),
      [c.persons, h(params.partySize)],
    ])}
    ${params.note ? paragraph(h(params.note)) : moved ? paragraph(c.eventMoved.cancel) : ""}
    ${moved?.manageUrl ? primaryButton(moved.manageUrl, c.manage) : ""}
    ${contact}
  `,
    "event",
    lang,
  );
}

function resolveLang(lang: EventNoticeParams["lang"]): EmailLang {
  return lang === "en" ? "en" : "de";
}

/** Staff set a sign-up to "Storniert". */
export async function eventSignupCancelledByRestaurantMail(params: EventNoticeParams): Promise<MailMessage> {
  const lang = resolveLang(params.lang);
  return {
    to: params.to,
    subject: COPY[lang].signupCancelled.subject(params.eventTitle),
    html: await withRestaurantBrand(noticeHtml("signupCancelled", params, lang), params),
    fromName: params.restaurantName,
    replyTo: params.restaurantEmail,
  };
}

/** The event was moved. `note`: what a guest who has paid gets back, and until when. */
export async function eventMovedMail(params: EventNoticeParams & Moved): Promise<MailMessage> {
  const lang = resolveLang(params.lang);
  return {
    to: params.to,
    subject: COPY[lang].eventMoved.subject(params.eventTitle),
    html: await withRestaurantBrand(noticeHtml("eventMoved", params, lang, params), params),
    fromName: params.restaurantName,
    replyTo: params.restaurantEmail,
  };
}

/** The restaurant deleted an event that guests had signed up for. */
export async function eventCancelledMail(params: EventNoticeParams): Promise<MailMessage> {
  const lang = resolveLang(params.lang);
  return {
    to: params.to,
    subject: COPY[lang].eventCancelled.subject(params.eventTitle),
    html: await withRestaurantBrand(noticeHtml("eventCancelled", params, lang), params),
    fromName: params.restaurantName,
    replyTo: params.restaurantEmail,
  };
}
