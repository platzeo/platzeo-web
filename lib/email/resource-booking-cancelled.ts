/**
 * The mail a guest gets when the restaurant cancels an activity booking
 * (staff set it to "Storniert", deleted it, or deleted the activity).
 * A request that was still open was never a booking: with `declined` the
 * mail says that the request could not be accepted.
 *
 * In a file of its own next to the other templates; it uses their layout and
 * building blocks. German or English by the restaurant's booking language,
 * like the booking confirmation.
 */
import { dateStrInTz, timeStrInTz } from "@/lib/dates";
import { escapeHtml as h } from "@/lib/security";
import { sendMail } from "./transport";
import { withRestaurantBrand } from "./brand";
import {
  BORDER_COLOR,
  BRAND_GREEN,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
  formatEmailDate,
  headline,
  layout,
  paragraph,
  type EmailLang,
} from "./templates";

const COPY = {
  de: {
    subject: (activity: string) => `Ihre Buchung wurde storniert – ${activity}`,
    title: "Ihre Buchung wurde storniert",
    greeting: (name: string) => `Guten Tag ${h(name)},`,
    intro: (activity: string, restaurant: string) =>
      `<strong style="color:${TEXT_PRIMARY};">${h(restaurant)}</strong> hat Ihre Buchung von <strong style="color:${TEXT_PRIMARY};">${h(activity)}</strong> storniert. Der Termin findet nicht statt.`,
    declinedSubject: (activity: string) => `Ihre Anfrage konnte nicht bestätigt werden – ${activity}`,
    declinedTitle: "Ihre Anfrage konnte nicht bestätigt werden",
    declinedIntro: (activity: string, restaurant: string) =>
      `leider kann <strong style="color:${TEXT_PRIMARY};">${h(restaurant)}</strong> Ihre Anfrage für <strong style="color:${TEXT_PRIMARY};">${h(activity)}</strong> zum folgenden Termin nicht annehmen. Es wurde keine Buchung für Sie eingetragen.`,
    // The small print under a declined request: there never was a booking.
    declinedFooter:
      "Sie erhalten diese E-Mail, weil in Ihrem Namen eine Buchung angefragt wurde. Bei Fragen zu Ihrer Anfrage wenden Sie sich bitte direkt an das Restaurant.",
    activity: "Aktivität",
    dateTime: "Datum &amp; Uhrzeit",
    persons: "Personen",
    time: (range: string) => `${h(range)} Uhr`,
    contact: (restaurant: string) => `Bei Fragen erreichen Sie <strong>${h(restaurant)}</strong>`,
    contactAt: "unter",
  },
  en: {
    subject: (activity: string) => `Your booking has been cancelled – ${activity}`,
    title: "Your booking has been cancelled",
    greeting: (name: string) => `Dear ${h(name)},`,
    intro: (activity: string, restaurant: string) =>
      `<strong style="color:${TEXT_PRIMARY};">${h(restaurant)}</strong> has cancelled your booking of <strong style="color:${TEXT_PRIMARY};">${h(activity)}</strong>. The booking will not take place.`,
    declinedSubject: (activity: string) => `Your request could not be confirmed – ${activity}`,
    declinedTitle: "Your request could not be confirmed",
    declinedIntro: (activity: string, restaurant: string) =>
      `unfortunately <strong style="color:${TEXT_PRIMARY};">${h(restaurant)}</strong> cannot accept your request for <strong style="color:${TEXT_PRIMARY};">${h(activity)}</strong> at the time below. No booking has been made for you.`,
    declinedFooter:
      "You are receiving this email because a booking was requested in your name. If you have questions about your request, please contact the restaurant directly.",
    activity: "Activity",
    dateTime: "Date &amp; time",
    persons: "Guests",
    time: (range: string) => h(range),
    contact: (restaurant: string) => `For questions, please contact <strong>${h(restaurant)}</strong>`,
    contactAt: "at",
  },
} as const;

export interface ResourceBookingCancelledMail {
  /** The restaurant the mail is sent for: its colour and logo are looked up by this. */
  restaurantId: string;
  to: string;
  guestName: string;
  restaurantName: string;
  /** Shown as the way to ask back; left out when the restaurant has none. */
  restaurantPhone?: string | null;
  /** The restaurant's own address: an answer to the mail goes there. */
  restaurantEmail?: string | null;
  resourceName: string;
  startsAt: Date;
  endsAt: Date;
  partySize: number;
  /** The booking's language, else `restaurants.bookingLanguage`. */
  lang?: string | null;
  /**
   * The restaurant turned down a request that was still open. The guest
   * never had a booking, so the mail does not speak of a cancellation.
   */
  declined?: boolean;
}

function detail(label: string, value: string): string {
  return `<p style="margin:0 0 4px;font-size:13px;color:${TEXT_MUTED};">${label}</p>
  <p style="margin:0 0 16px;font-size:16px;font-weight:600;color:${TEXT_PRIMARY};">${value}</p>`;
}

export function resourceBookingCancelledByRestaurantHtml(data: ResourceBookingCancelledMail): string {
  const lang: EmailLang = data.lang === "en" ? "en" : "de";
  const c = COPY[lang];
  const date = formatEmailDate(dateStrInTz(data.startsAt), lang);
  const range = `${timeStrInTz(data.startsAt)}–${timeStrInTz(data.endsAt)}`;
  const phone = (data.restaurantPhone ?? "").trim();
  const contact = phone
    ? `<p style="margin:8px 0 0;padding-top:20px;border-top:1px solid ${BORDER_COLOR};font-size:14px;color:${TEXT_SECONDARY};line-height:1.6;">
  ${c.contact(data.restaurantName)} ${c.contactAt} <a href="tel:${h(phone.replace(/[^0-9+]/g, ""))}" style="color:${BRAND_GREEN};text-decoration:none;font-weight:600;">${h(phone)}</a>.
</p>`
    : "";
  return layout(
    `
    ${headline(data.declined ? c.declinedTitle : c.title, TEXT_PRIMARY)}
    ${paragraph(c.greeting(data.guestName))}
    ${paragraph((data.declined ? c.declinedIntro : c.intro)(data.resourceName, data.restaurantName))}
    <div style="margin:24px 0 8px;">
      ${detail(c.activity, h(data.resourceName))}
      ${detail(c.dateTime, `${h(date)}, ${c.time(range)}`)}
      ${detail(c.persons, h(data.partySize))}
    </div>
    ${contact}
  `,
    "activity",
    lang,
    data.declined ? c.declinedFooter : undefined,
  );
}

/** Resolves to whether the mail went out. Never throws. */
export async function sendResourceBookingCancelledByRestaurantEmail(
  params: ResourceBookingCancelledMail,
): Promise<boolean> {
  const lang: EmailLang = params.lang === "en" ? "en" : "de";
  try {
    return await sendMail({
      to: params.to,
      subject: (params.declined ? COPY[lang].declinedSubject : COPY[lang].subject)(params.resourceName),
      html: await withRestaurantBrand(resourceBookingCancelledByRestaurantHtml(params), params),
      fromName: params.restaurantName,
      replyTo: params.restaurantEmail,
    });
  } catch (err) {
    console.error("resource booking cancellation mail failed", err);
    return false;
  }
}
