/**
 * Mails a guest gets when the restaurant changes something about an event
 * sign-up: staff cancelled the sign-up, or the whole event was called off.
 * (The confirmation itself is `sendEventSignupConfirmedEmail` in ./index.)
 *
 * German or English by the restaurant's booking language, like every other
 * guest mail.
 */
import { sendMail } from "./transport";
import { withRestaurantBrand } from "./brand";
import { dateStrInTz, timeStrInTz } from "@/lib/dates";
import { escapeHtml } from "@/lib/security";
import {
  formatEmailDate,
  headline,
  layout,
  paragraph,
  BORDER_COLOR,
  BRAND_GREEN,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
  type EmailLang,
} from "./templates";

const h = escapeHtml;

const strong = (text: string) => `<strong style="color:${TEXT_PRIMARY};">${h(text)}</strong>`;

const COPY = {
  de: {
    greeting: (name: string) => `Guten Tag ${h(name)},`,
    event: "Veranstaltung",
    dateTime: "Datum und Uhrzeit",
    persons: "Personen",
    time: (t: string) => `${t} Uhr`,
    contact: (r: string) => `Bei Fragen erreichen Sie ${strong(r)}`,
    contactAt: "unter",
    signupCancelled: {
      subject: (title: string) => `Ihre Anmeldung wurde storniert – ${title}`,
      title: "Ihre Anmeldung wurde storniert",
      intro: (title: string, r: string) =>
        `${strong(r)} hat Ihre Anmeldung für ${strong(title)} storniert. Die Plätze sind nicht mehr für Sie reserviert.`,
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
    dateTime: "Date and time",
    persons: "Guests",
    time: (t: string) => t,
    contact: (r: string) => `For questions, please contact ${strong(r)}`,
    contactAt: "at",
    signupCancelled: {
      subject: (title: string) => `Your sign-up was cancelled – ${title}`,
      title: "Your sign-up was cancelled",
      intro: (title: string, r: string) =>
        `${strong(r)} has cancelled your sign-up for ${strong(title)}. The seats are no longer held for you.`,
    },
    eventCancelled: {
      subject: (title: string) => `Event cancelled – ${title}`,
      title: "Event cancelled",
      intro: (title: string, r: string) =>
        `unfortunately ${strong(title)} at ${strong(r)} will not take place. Your sign-up is void, there is nothing you need to do.`,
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
  partySize: number;
  /** `restaurants.bookingLanguage`; anything but "en" is German. */
  lang?: EmailLang | string | null;
}

function telHref(phone: string): string {
  const digits = phone.replace(/[^0-9+]/g, "").replace(/(?!^)\+/g, "");
  return digits ? `tel:${digits}` : "#";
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
  return `<div style="margin:20px 0;padding:20px 0;border-top:1px solid ${BORDER_COLOR};border-bottom:1px solid ${BORDER_COLOR};">
  ${body}
</div>`;
}

function noticeHtml(kind: "signupCancelled" | "eventCancelled", params: EventNoticeParams, lang: EmailLang): string {
  const c = COPY[lang];
  const date = formatEmailDate(dateStrInTz(params.eventStartsAt), lang);
  const time = c.time(timeStrInTz(params.eventStartsAt));
  const phone = (params.restaurantPhone ?? "").trim();
  const contact = phone
    ? `<p style="margin:0;font-size:14px;color:${TEXT_SECONDARY};line-height:1.6;">
  ${c.contact(params.restaurantName)} ${c.contactAt} <a href="${telHref(phone)}" style="color:${BRAND_GREEN};text-decoration:none;font-weight:600;white-space:nowrap;">${h(phone)}</a>.
</p>`
    : "";
  return layout(
    `
    ${headline(c[kind].title, TEXT_PRIMARY)}
    ${paragraph(c.greeting(params.guestName))}
    ${paragraph(c[kind].intro(params.eventTitle, params.restaurantName))}
    ${details([
      [c.event, h(params.eventTitle)],
      [c.dateTime, `${h(date)}, ${h(time)}`],
      [c.persons, h(params.partySize)],
    ])}
    ${contact}
  `,
    "event",
    lang,
  );
}

function resolveLang(lang: EventNoticeParams["lang"]): EmailLang {
  return lang === "en" ? "en" : "de";
}

/** Staff set a sign-up to "Storniert". Resolves to whether the mail went out. */
export async function sendEventSignupCancelledByRestaurantEmail(params: EventNoticeParams): Promise<boolean> {
  const lang = resolveLang(params.lang);
  return sendMail({
    to: params.to,
    subject: COPY[lang].signupCancelled.subject(params.eventTitle),
    html: await withRestaurantBrand(noticeHtml("signupCancelled", params, lang), params),
    fromName: params.restaurantName,
    replyTo: params.restaurantEmail,
  });
}

/** The restaurant deleted an event that guests had signed up for. */
export async function sendEventCancelledEmail(params: EventNoticeParams): Promise<boolean> {
  const lang = resolveLang(params.lang);
  return sendMail({
    to: params.to,
    subject: COPY[lang].eventCancelled.subject(params.eventTitle),
    html: await withRestaurantBrand(noticeHtml("eventCancelled", params, lang), params),
    fromName: params.restaurantName,
    replyTo: params.restaurantEmail,
  });
}
