import { escapeHtml, escapeUrl } from "@/lib/security";
import { VISIT_DAY, type VisitDay } from "@/lib/reminder-time";
import { getLoyaltyStrings } from "@/lib/loyalty/guest-i18n";
import { checkoutTexts } from "@/lib/tickets/terms";
import { ownTextParts, type OwnTexts } from "@/lib/events/mail/guest-texts/rules";

export type EmailLang = "de" | "en";

export interface ReservationEmailData {
  lang: EmailLang;
  guestName: string;
  restaurantName: string;
  restaurantAddress: string;
  restaurantPhone: string;
  /** The restaurant's contact address: with one, an answer to the mail reaches it. */
  restaurantEmail?: string | null;
  date: string; // formatted, e.g. "Mittwoch, 15. April 2026"
  time: string; // e.g. "19:00"
  partySize: number;
  manageUrl?: string;
  occasion?: string | null;
  notes?: string | null;
  customFields?: { label: string; value: string }[] | null;
  /** What became of a card or a deposit, or its terms. */
  payment?: string | null;
  /** How far away the visit is: a reminder that got through late must not say "tomorrow". */
  day?: VisitDay;
  /** Pages that take the visit over into a calendar. */
  calendarLinks?: { google: string; outlook: string; file: string };
  /** The reminder: the page where one tap says "we are coming". */
  comingUrl?: string;
  /** The guest made the change (or asked for it), not the restaurant. */
  byGuest?: boolean;
  /** The restaurant's own words above and below the facts, as it wrote them. */
  own?: OwnTexts;
  /** One sentence about the series the visit belongs to. */
  series?: string | null;
}

const BRAND_GREEN = "#14422b";
const TEXT_PRIMARY = "#1a1a1a";
const TEXT_SECONDARY = "#4a4a4a";
const TEXT_MUTED = "#6b6b6b";
const BORDER_COLOR = "#e5e7eb";

// Short aliases for readability in templates.
const h = escapeHtml;
const u = escapeUrl;

// ─── Copy ───────────────────────────────────────────────────────────

const COPY = {
  de: {
    paid: "Bezahlt",
    greeting: (name: string) => `Guten Tag ${h(name)},`,
    hello: (name: string) => `Hallo ${h(name)},`,
    labels: {
      restaurant: "Restaurant",
      dateTime: "Datum &amp; Uhrzeit",
      persons: "Personen",
      address: "Adresse",
      occasion: "Anlass",
      notes: "Besondere W&uuml;nsche",
      customFields: "Weitere Angaben",
      activity: "Aktivit&auml;t",
      event: "Veranstaltung",
      price: "Preis (vor Ort zahlbar)",
    },
    footerReservation:
      "Sie erhalten diese E-Mail, weil eine Reservierung in Ihrem Namen erstellt wurde. Bei Fragen zu Ihrer Reservierung wenden Sie sich bitte direkt an das Restaurant.",
    footerEvent:
      "Sie erhalten diese E-Mail, weil eine Anmeldung zu einer Veranstaltung in Ihrem Namen erstellt wurde. Bei Fragen zu Ihrer Anmeldung wenden Sie sich bitte direkt an das Restaurant.",
    footerActivity:
      "Sie erhalten diese E-Mail, weil eine Buchung in Ihrem Namen erstellt wurde. Bei Fragen zu Ihrer Buchung wenden Sie sich bitte direkt an das Restaurant.",
    footerPlatform: "Sie erhalten diese E-Mail als registrierter Nutzer von platzeo.",
    footerService: "ein Service der Rath &amp; Blume GbR",
    footerCountry: "Deutschland",
    footerBranch: "Zweigstelle",
    footerPhone: "Telefon",
    manageButton: "Reservierung verwalten",
    manageHint: "Hier k&ouml;nnen Sie Ihre Reservierung einsehen, &auml;ndern oder stornieren.",
    calendar: "In den Kalender",
    linkFallback: "Falls der Button nicht funktioniert, kopieren Sie diesen Link in Ihren Browser:",
    contactAt: "unter",
    contactByReply: "mit einer Antwort auf diese E-Mail",
    noReply: "Auf diese E-Mail k&ouml;nnen Sie nicht antworten.",
    noReplyManage: "Ansehen und stornieren k&ouml;nnen Sie &uuml;ber den Link oben.",
    noReplyAsk: (r: string) => `Bei Fragen wenden Sie sich bitte direkt an <strong>${h(r)}</strong>.`,
    confirmed: {
      kicker: "Best&auml;tigung",
      title: "Ihre Reservierung ist best&auml;tigt",
      intro: (r: string) =>
        `wir freuen uns, Ihre Reservierung bei <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> best&auml;tigen zu d&uuml;rfen. Wir freuen uns auf Ihren Besuch.`,
      contact: "Bei Fragen oder &Auml;nderungsw&uuml;nschen erreichen Sie",
    },
    pending: {
      kicker: "Anfrage eingegangen",
      title: "Ihre Reservierungsanfrage liegt vor",
      intro: (r: string) =>
        `vielen Dank f&uuml;r Ihre Reservierungsanfrage bei <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong>. Sobald das Restaurant Ihre Anfrage gepr&uuml;ft hat, erhalten Sie eine gesonderte Best&auml;tigung per E-Mail.`,
      contact: "Bei Fragen zu Ihrer Anfrage erreichen Sie",
    },
    cancelled: {
      kicker: "Stornierung",
      title: "Ihre Reservierung wurde storniert",
      intro: (r: string) =>
        `Ihre Reservierung bei <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> wurde storniert. Schade, dass es dieses Mal nicht geklappt hat.`,
      contact: "F&uuml;r einen neuen Termin wenden Sie sich gerne direkt an",
    },
    declined: {
      kicker: "Anfrage",
      title: "Ihre Anfrage konnte nicht best&auml;tigt werden",
      intro: (r: string) =>
        `leider kann <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> Ihre Reservierungsanfrage f&uuml;r den folgenden Termin nicht annehmen. Es wurde keine Reservierung f&uuml;r Sie eingetragen.`,
      contact: "F&uuml;r einen anderen Termin wenden Sie sich gerne direkt an",
    },
    changed: {
      kicker: "&Auml;nderung",
      title: "Ihre Reservierung wurde ge&auml;ndert",
      intro: (r: string) =>
        `<strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> hat Ihre Reservierung ge&auml;ndert. Es gilt der folgende Termin.`,
      introByGuest: (r: string) =>
        `die &Auml;nderung Ihrer Reservierung bei <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> ist eingetragen.`,
      previous: "Bisher",
      persons: (n: number) => (n === 1 ? "1 Person" : `${n} Personen`),
      contact: "Wenn der neue Termin f&uuml;r Sie nicht passt, erreichen Sie",
    },
    reminder: {
      kicker: "Erinnerung",
      title: (day: VisitDay = "tomorrow") => `Wir freuen uns auf ${h(VISIT_DAY.de[day])}`,
      intro: (r: string, day: VisitDay = "tomorrow") =>
        `eine kurze Erinnerung an Ihre Reservierung <strong>${h(VISIT_DAY.de[day])}</strong> bei <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong>. Das Team freut sich auf Ihren Besuch.`,
      contact: "Bei Fragen erreichen Sie",
      coming: "Wir kommen",
      other: "Ändern oder absagen",
    },
    changeDeclined: {
      title: "Ihre &Auml;nderung ist leider nicht m&ouml;glich",
      intro: (r: string) =>
        `<strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> kann Ihre gew&uuml;nschte &Auml;nderung nicht annehmen. Ihre Reservierung bleibt, wie sie ist.`,
      contact: "F&uuml;r eine andere L&ouml;sung erreichen Sie",
    },
    unanswered: {
      kicker: "Anfrage noch offen",
      title: (day: VisitDay = "tomorrow") => `Ihre Anfrage f&uuml;r ${h(VISIT_DAY.de[day])} ist noch nicht best&auml;tigt`,
      intro: (r: string, day: VisitDay = "tomorrow") =>
        `<strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> hat Ihre Reservierungsanfrage f&uuml;r <strong>${h(VISIT_DAY.de[day])}</strong> noch nicht beantwortet. Sie ist deshalb noch <strong>keine best&auml;tigte Reservierung</strong>. Wir haben das Restaurant gerade noch einmal an Ihre Anfrage erinnert. Sobald es antwortet, erhalten Sie eine E-Mail.`,
      contact: "Wenn Sie vorher Gewissheit brauchen, erreichen Sie",
    },
    expired: {
      kicker: "Nicht best&auml;tigt",
      title: "Ihre Reservierung ist verfallen",
      intro: (r: string) =>
        `Ihre Reservierung bei <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> wurde nicht abgeschlossen: Sie wurde nicht rechtzeitig &uuml;ber den Link in unserer E-Mail best&auml;tigt. F&uuml;r den folgenden Termin ist deshalb <strong>kein Tisch f&uuml;r Sie reserviert</strong>.`,
      again: "Wenn Sie weiterhin kommen m&ouml;chten, reservieren Sie bitte neu.",
      button: "Neu reservieren",
      contact: "Oder wenden Sie sich direkt an",
    },
    verification: {
      kicker: "Best&auml;tigung erforderlich",
      title: "Bitte best&auml;tigen Sie Ihre Reservierung",
      intro: (r: string) =>
        `um Ihre Reservierung bei <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> abzuschlie&szlig;en, &ouml;ffnen Sie bitte die folgende Seite und best&auml;tigen Sie die Reservierung dort mit einem Klick. Damit ist auch Ihre E-Mail-Adresse best&auml;tigt.`,
      button: "Zur Bestätigung",
      validity:
        "Dieser Link ist <strong>30 Minuten</strong> g&uuml;ltig. Ohne Best&auml;tigung wird Ihre Reservierung automatisch storniert.",
    },
    magicLink: {
      kicker: "Anmeldung",
      title: "Anmelden bei platzeo",
      intro: "klicken Sie auf den folgenden Button, um sich in Ihrem platzeo-Konto anzumelden.",
      button: "Jetzt anmelden",
      validity:
        "Dieser Link ist <strong>15 Minuten</strong> g&uuml;ltig und kann nur einmal verwendet werden. Wenn Sie diese Anmeldung nicht angefordert haben, k&ouml;nnen Sie diese E-Mail ignorieren.",
    },
    event: {
      kicker: "Veranstaltung",
      title: "Anmeldung best&auml;tigt",
      intro: (title: string, r: string) =>
        `Ihre Anmeldung f&uuml;r <strong style="color:${TEXT_PRIMARY};">${h(title)}</strong> bei <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> ist best&auml;tigt.`,
      // The same address signed up again: nothing was changed.
      repeatedTitle: "Sie sind bereits angemeldet",
      repeatedIntro: (title: string, r: string) =>
        `f&uuml;r <strong style="color:${TEXT_PRIMARY};">${h(title)}</strong> bei <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> liegt mit dieser E-Mail-Adresse bereits eine Anmeldung vor. Sie gilt unver&auml;ndert weiter; eine zweite wurde nicht angelegt.`,
      repeatedChange:
        "Wenn Sie die Personenzahl &auml;ndern m&ouml;chten, stornieren Sie die Anmeldung &uuml;ber den Link und melden Sie sich neu an.",
      contact: "Bei Fragen erreichen Sie",
      button: "Anmeldung verwalten",
      manageHint: "Hier k&ouml;nnen Sie Ihre Anmeldung einsehen oder stornieren.",
      cancelledTitle: "Ihre Anmeldung wurde storniert",
      cancelledIntro: (title: string, r: string) =>
        `Ihre Anmeldung f&uuml;r <strong style="color:${TEXT_PRIMARY};">${h(title)}</strong> bei <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> wurde storniert.`,
      priceLabel: "Preis pro Person (vor Ort zahlbar)",
      code: "Zeigen Sie diesen Code am Eingang:",
      codeAlt: "Code f&uuml;r den Eingang",
    },
    resource: {
      kickerPending: "Anfrage",
      kickerConfirmed: "Best&auml;tigung",
      titlePending: "Ihre Anfrage liegt vor",
      titleConfirmed: "Ihre Buchung ist best&auml;tigt",
      introPending: (res: string, r: string) =>
        `vielen Dank f&uuml;r Ihre Anfrage f&uuml;r <strong style="color:${TEXT_PRIMARY};">${h(res)}</strong> bei <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong>. Sobald das Restaurant Ihre Anfrage gepr&uuml;ft hat, erhalten Sie eine Best&auml;tigung.`,
      introConfirmed: (res: string, r: string) =>
        `Ihre Buchung von <strong style="color:${TEXT_PRIMARY};">${h(res)}</strong> bei <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> ist best&auml;tigt.`,
      button: "Buchung verwalten",
      contact: "Bei Fragen erreichen Sie",
      manageHint: "Hier k&ouml;nnen Sie Ihre Buchung einsehen oder stornieren.",
      cancelledTitle: "Ihre Buchung wurde storniert",
      cancelledIntro: (res: string, r: string) =>
        `Ihre Buchung von <strong style="color:${TEXT_PRIMARY};">${h(res)}</strong> bei <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> wurde storniert.`,
    },
  },
  en: {
    paid: "Paid",
    greeting: (name: string) => `Dear ${h(name)},`,
    hello: (name: string) => `Hi ${h(name)},`,
    labels: {
      restaurant: "Restaurant",
      dateTime: "Date &amp; time",
      persons: "Guests",
      address: "Address",
      occasion: "Occasion",
      notes: "Special requests",
      customFields: "Additional details",
      activity: "Activity",
      event: "Event",
      price: "Price (payable on site)",
    },
    footerReservation:
      "You are receiving this email because a reservation was made in your name. If you have questions about your reservation, please contact the restaurant directly.",
    footerEvent:
      "You are receiving this email because a sign-up for an event was made in your name. If you have questions about your sign-up, please contact the restaurant directly.",
    footerActivity:
      "You are receiving this email because a booking was made in your name. If you have questions about your booking, please contact the restaurant directly.",
    footerPlatform: "You are receiving this email as a registered platzeo user.",
    footerService: "a service of Rath &amp; Blume GbR",
    footerCountry: "Germany",
    footerBranch: "Branch office",
    footerPhone: "Phone",
    manageButton: "Manage reservation",
    manageHint: "View, change or cancel your reservation here.",
    calendar: "Add to calendar",
    linkFallback: "If the button does not work, copy this link into your browser:",
    contactAt: "at",
    contactByReply: "by replying to this email",
    noReply: "You cannot reply to this email.",
    noReplyManage: "Use the link above to view or cancel.",
    noReplyAsk: (r: string) => `If you have questions, please contact <strong>${h(r)}</strong> directly.`,
    confirmed: {
      kicker: "Confirmation",
      title: "Your reservation is confirmed",
      intro: (r: string) =>
        `we are pleased to confirm your reservation at <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong>. We look forward to welcoming you.`,
      contact: "For questions or changes, please contact",
    },
    pending: {
      kicker: "Request received",
      title: "We have received your reservation request",
      intro: (r: string) =>
        `thank you for your reservation request at <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong>. Once the restaurant has reviewed it, you will receive a separate confirmation by email.`,
      contact: "For questions about your request, please contact",
    },
    cancelled: {
      kicker: "Cancellation",
      title: "Your reservation has been cancelled",
      intro: (r: string) =>
        `your reservation at <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> has been cancelled. We are sorry it did not work out this time.`,
      contact: "To book a new date, please contact",
    },
    declined: {
      kicker: "Request",
      title: "Your request could not be confirmed",
      intro: (r: string) =>
        `unfortunately <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> cannot accept your reservation request for the date below. No reservation has been made for you.`,
      contact: "To ask for another date, please contact",
    },
    changed: {
      kicker: "Change",
      title: "Your reservation has been changed",
      intro: (r: string) =>
        `<strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> has changed your reservation. The details below now apply.`,
      introByGuest: (r: string) =>
        `your change to the reservation at <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> has been made.`,
      previous: "Previously",
      persons: (n: number) => (n === 1 ? "1 guest" : `${n} guests`),
      contact: "If the new time does not suit you, please contact",
    },
    reminder: {
      kicker: "Reminder",
      title: (day: VisitDay = "tomorrow") => `See you ${VISIT_DAY.en[day]}`,
      intro: (r: string, day: VisitDay = "tomorrow") =>
        `a quick reminder of your reservation <strong>${VISIT_DAY.en[day]}</strong> at <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong>. The team looks forward to your visit.`,
      contact: "For questions, please contact",
      coming: "We are coming",
      other: "Change or cancel",
    },
    changeDeclined: {
      title: "Unfortunately your change is not possible",
      intro: (r: string) =>
        `<strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> cannot accept the change you asked for. Your reservation stays as it is.`,
      contact: "To find another solution, please contact",
    },
    unanswered: {
      kicker: "Request still open",
      title: (day: VisitDay = "tomorrow") => `Your request for ${VISIT_DAY.en[day]} is not confirmed yet`,
      intro: (r: string, day: VisitDay = "tomorrow") =>
        `<strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> has not answered your reservation request for <strong>${VISIT_DAY.en[day]}</strong> yet. It is therefore <strong>not a confirmed reservation</strong>. We have just reminded the restaurant of your request. You will receive an e-mail as soon as it answers.`,
      contact: "If you need to be sure before that, please contact",
    },
    expired: {
      kicker: "Not confirmed",
      title: "Your reservation has expired",
      intro: (r: string) =>
        `your reservation at <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> was not completed: it was not confirmed in time through the link in our e-mail. <strong>No table is reserved for you</strong> for the date below.`,
      again: "If you would still like to come, please book again.",
      button: "Book again",
      contact: "Or contact",
    },
    verification: {
      kicker: "Confirmation required",
      title: "Please confirm your reservation",
      intro: (r: string) =>
        `to complete your reservation at <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong>, please open the page below and confirm the reservation there with one click. This also confirms your email address.`,
      button: "Go to confirmation",
      validity:
        "This link is valid for <strong>30 minutes</strong>. Without confirmation your reservation will be cancelled automatically.",
    },
    magicLink: {
      kicker: "Sign in",
      title: "Sign in to platzeo",
      intro: "click the button below to sign in to your platzeo account.",
      button: "Sign in now",
      validity:
        "This link is valid for <strong>15 minutes</strong> and can only be used once. If you did not request this sign-in, you can ignore this email.",
    },
    event: {
      kicker: "Event",
      title: "Sign-up confirmed",
      intro: (title: string, r: string) =>
        `your sign-up for <strong style="color:${TEXT_PRIMARY};">${h(title)}</strong> at <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> is confirmed.`,
      repeatedTitle: "You are already signed up",
      repeatedIntro: (title: string, r: string) =>
        `there already is a sign-up for <strong style="color:${TEXT_PRIMARY};">${h(title)}</strong> at <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> with this email address. It stands as it is; no second one was made.`,
      repeatedChange:
        "To change the number of guests, cancel the sign-up via the link and sign up again.",
      contact: "For questions, please contact",
      button: "Manage sign-up",
      manageHint: "View or cancel your sign-up here.",
      cancelledTitle: "Your sign-up has been cancelled",
      cancelledIntro: (title: string, r: string) =>
        `your sign-up for <strong style="color:${TEXT_PRIMARY};">${h(title)}</strong> at <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> has been cancelled.`,
      priceLabel: "Price per person (payable on site)",
      code: "Show this code at the door:",
      codeAlt: "Code for the door",
    },
    resource: {
      kickerPending: "Request",
      kickerConfirmed: "Confirmation",
      titlePending: "We have received your request",
      titleConfirmed: "Your booking is confirmed",
      introPending: (res: string, r: string) =>
        `thank you for your request for <strong style="color:${TEXT_PRIMARY};">${h(res)}</strong> at <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong>. Once the restaurant has reviewed it, you will receive a confirmation.`,
      introConfirmed: (res: string, r: string) =>
        `your booking of <strong style="color:${TEXT_PRIMARY};">${h(res)}</strong> at <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> is confirmed.`,
      button: "Manage booking",
      contact: "For questions, please contact",
      manageHint: "View or cancel your booking here.",
      cancelledTitle: "Your booking has been cancelled",
      cancelledIntro: (res: string, r: string) =>
        `your booking of <strong style="color:${TEXT_PRIMARY};">${h(res)}</strong> at <strong style="color:${TEXT_PRIMARY};">${h(r)}</strong> has been cancelled.`,
    },
  },
} as const;

function copy(lang: EmailLang | undefined) {
  return COPY[lang === "en" ? "en" : "de"];
}

// ─── Formatting ─────────────────────────────────────────────────────

/** "YYYY-MM-DD" → "Mittwoch, 15. April 2026" / "Wednesday, 15 April 2026". */
export function formatEmailDate(dateStr: string, lang: EmailLang = "de"): string {
  const [year, month, day] = dateStr.split("-").map(Number);
  if (!year || !month || !day) return dateStr;
  return new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "de-DE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

/** Legacy German date ("15. April 2026"); kept for callers that still use it. */
function formatDateDE(dateStr: string): string {
  const months = [
    "Januar", "Februar", "März", "April", "Mai", "Juni",
    "Juli", "August", "September", "Oktober", "November", "Dezember",
  ];
  const [year, month, day] = dateStr.split("-").map(Number);
  return `${day}. ${months[month - 1]} ${year}`;
}

/** "19:00" → "19:00 Uhr" (de) / "19:00" (en). Accepts "HH:MM" or "HH:MM–HH:MM". */
function timeLabel(time: string, lang: EmailLang): string {
  return lang === "en" ? h(time) : `${h(time)} Uhr`;
}

function formatPrice(cents: number, lang: EmailLang): string {
  return new Intl.NumberFormat(lang === "en" ? "en-GB" : "de-DE", {
    style: "currency",
    currency: "EUR",
  }).format(cents / 100);
}

// ─── Layout ─────────────────────────────────────────────────────────

function baseUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL || "https://platzeo.de";
}

function header(): string {
  // A PNG, not the SVG: Gmail, Outlook and most webmailers do not show SVG
  // images. Rendered at twice the size it is shown at. While images are
  // blocked the alt text stands in, set like the word mark.
  const logoUrl = `${baseUrl()}/logos/platzeo-header.png`;
  return `<tr><td class="pz-pad" style="padding:0 24px 28px;">
  <a href="${u(baseUrl())}" style="text-decoration:none;display:inline-block;">
    <img src="${u(logoUrl)}" alt="platzeo" width="131" height="34" style="display:block;border:0;outline:none;width:131px;height:34px;font-size:22px;font-weight:600;color:${BRAND_GREEN};" />
  </a>
</td></tr>`;
}

/**
 * What a mail is about; it decides the first sentence of the footer ("Sie
 * erhalten diese E-Mail, weil …").
 */
export type MailContext = "reservation" | "event" | "activity" | "platform";

function footer(context: MailContext, lang: EmailLang, note?: string): string {
  const c = copy(lang);
  const byContext: Record<MailContext, string> = {
    reservation: c.footerReservation,
    event: c.footerEvent,
    activity: c.footerActivity,
    platform: c.footerPlatform,
  };
  const contextNote = note ?? byContext[context];
  // Guest mails usually carry the restaurant's logo on top
  // (lib/email/brand.ts), so the badge in the footer is where platzeo shows.
  // Mails of the platform itself start with the platzeo logo and get none.
  // A PNG at four times the size, for the same reason as the header.
  const badge =
    context === "platform"
      ? ""
      : `<a href="${u(baseUrl())}" style="text-decoration:none;display:inline-block;margin:0 0 14px;">
    <img src="${u(`${baseUrl()}/logos/badge/powered-by-compact-color.png`)}" alt="Powered by platzeo" width="102" height="31" style="display:block;border:0;outline:none;width:102px;height:31px;font-size:12px;color:${TEXT_MUTED};" />
  </a>`;

  return `<tr><td class="pz-pad" style="padding:40px 24px 0;">
  ${badge}
  <p style="margin:0 0 12px;font-size:12px;color:${TEXT_MUTED};line-height:1.6;">
    ${contextNote}
  </p>
  <p style="margin:0;font-size:12px;color:${TEXT_MUTED};line-height:1.6;">
    <strong>platzeo.de</strong>, ${c.footerService}<br>
    Weing&auml;rten 22, 31134 Hildesheim, ${c.footerCountry}<br>
    ${c.footerBranch}: Am Dornbusch 23, 23730 Altenkrempe<br>
    ${c.footerPhone}: <a href="tel:+4951219570705" style="color:${TEXT_MUTED};text-decoration:none;">+49 5121 9570705</a>
  </p>
</td></tr>`;
}

function layout(
  body: string,
  context: MailContext = "reservation",
  lang: EmailLang = "de",
  /** Replaces the first footer sentence, for mails that are neither (already escaped HTML). */
  footerNote?: string,
): string {
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<style>
  @media only screen and (max-width: 620px) {
    .pz-outer { padding: 24px 0 !important; }
    .pz-pad { padding-left: 16px !important; padding-right: 16px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<table class="pz-outer" width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background-color:#ffffff;padding:32px 0;">
<tr><td align="center">
<!--[if mso]><table width="576" cellpadding="0" cellspacing="0" role="presentation"><tr><td><![endif]-->
<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="width:100%;max-width:576px;">
${header()}
<tr><td class="pz-pad" style="padding:0 24px;overflow-wrap:anywhere;">
  ${body}
</td></tr>
${footer(context, lang, footerNote)}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
}

// ─── Building blocks ────────────────────────────────────────────────

function detailRow(label: string, value: string, last = false): string {
  return `<p style="margin:0 0 6px;font-size:13px;color:${TEXT_MUTED};">${label}</p>
  <p style="margin:0 0 ${last ? 0 : 18}px;font-size:16px;font-weight:600;color:${TEXT_PRIMARY};">${value}</p>`;
}

/**
 * The details of a mail (restaurant, date, persons …): label and value
 * stacked, set off from the text by space.
 */
function detailTable(rows: string): string {
  return `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:28px 0;">
<tr><td style="overflow-wrap:anywhere;">
  ${rows}
</td></tr>
</table>`;
}

/** Occasion / notes / custom-field rows, only for values that are present. */
function extraDetailRows(data: Pick<ReservationEmailData, "lang" | "occasion" | "notes" | "customFields">): string {
  const L = copy(data.lang).labels;
  const rows: string[] = [];
  const occasion = data.occasion?.trim();
  if (occasion) rows.push(detailRow(L.occasion, h(occasion)));
  const notes = data.notes?.trim();
  if (notes) {
    rows.push(
      `<p style="margin:0 0 6px;font-size:13px;color:${TEXT_MUTED};">${L.notes}</p>
  <p style="margin:0 0 18px;font-size:15px;color:${TEXT_SECONDARY};line-height:1.5;white-space:pre-line;">${h(notes)}</p>`,
    );
  }
  for (const field of data.customFields ?? []) {
    const label = field?.label?.trim();
    const value = field?.value?.trim();
    if (!label || !value) continue;
    rows.push(detailRow(h(label), h(value)));
  }
  return rows.join("\n  ");
}

function detailsBlock(data: ReservationEmailData): string {
  const L = copy(data.lang).labels;
  const rows = [
    detailRow(L.restaurant, h(data.restaurantName)),
    detailRow(L.dateTime, `${h(data.date)}, ${timeLabel(data.time, data.lang)}`),
    detailRow(L.persons, h(data.partySize)),
    extraDetailRows(data),
    `<p style="margin:0 0 6px;font-size:13px;color:${TEXT_MUTED};">${L.address}</p>
  <p style="margin:0;font-size:15px;color:${TEXT_SECONDARY};line-height:1.5;">${h(data.restaurantAddress)}</p>`,
  ].filter(Boolean);
  return detailTable(rows.join("\n  "));
}

function primaryButton(href: string, label: string): string {
  return `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:28px 0 8px;">
<tr><td align="center" bgcolor="${BRAND_GREEN}" style="background-color:${BRAND_GREEN};border-radius:6px;">
  <a href="${u(href)}" style="display:block;padding:14px 20px;color:#ffffff;text-decoration:none;font-size:16px;font-weight:600;line-height:20px;">
    ${h(label)}
  </a>
</td></tr>
</table>`;
}

/** The other answer next to a primary button: same size, only outlined. */
function secondaryButton(href: string, label: string): string {
  return `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:12px 0 8px;">
<tr><td align="center" style="border:1px solid ${BRAND_GREEN};border-radius:6px;">
  <a href="${u(href)}" style="display:block;padding:13px 20px;color:${BRAND_GREEN};text-decoration:none;font-size:16px;font-weight:600;line-height:20px;">
    ${h(label)}
  </a>
</td></tr>
</table>`;
}

function manageBlock(manageUrl: string | undefined, lang: EmailLang): string {
  if (!manageUrl) return "";
  const c = copy(lang);
  return `${primaryButton(manageUrl, c.manageButton)}
<p style="margin:0;font-size:13px;color:${TEXT_MUTED};line-height:1.5;">
  ${c.manageHint}
</p>`;
}

/** "In den Kalender: Google, Outlook, Apple". */
function calendarBlock(links: ReservationEmailData["calendarLinks"], lang: EmailLang): string {
  if (!links) return "";
  const link = (href: string, label: string) =>
    `<a href="${u(href)}" style="color:${BRAND_GREEN};font-weight:600;white-space:nowrap;">${label}</a>`;
  return `<p style="margin:20px 0 0;font-size:14px;color:${TEXT_SECONDARY};line-height:1.6;">
  ${copy(lang).calendar}: ${[link(links.google, "Google"), link(links.outlook, "Outlook"), link(links.file, "Apple")].join(", ")}
</p>`;
}

function linkFallback(url: string, lang: EmailLang): string {
  return `<p style="margin:16px 0 0;padding-top:16px;border-top:1px solid ${BORDER_COLOR};font-size:12px;color:${TEXT_MUTED};line-height:1.6;">
      ${copy(lang).linkFallback}<br>
      <span style="color:${TEXT_SECONDARY};word-break:break-all;">${h(url)}</span>
    </p>`;
}

/** `tel:` link for a number as people write it ("+49 69 1234560"). */
function telHref(phone: string): string {
  const digits = phone.replace(/[^0-9+]/g, "").replace(/(?!^)\+/g, "");
  return digits ? `tel:${digits}` : "#";
}

/** Whether an answer to the mail reaches the restaurant (as transport.ts decides on Reply-To). */
function canReplyTo(address: string | null | undefined): boolean {
  return !!address && /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(address.trim());
}

/**
 * How the guest reaches the restaurant, as the last line of a mail.
 *
 * The sender is a no-reply mailbox. With a phone number the line names it;
 * with only a contact address it says that an answer to the mail arrives;
 * with neither it says plainly that the mail cannot be answered and points
 * to the manage link, where the mail has one. It used to end "erreichen Sie
 * <name>." with no way to do so, and an answer went nowhere (S2GU-03, FG-01).
 */
function restaurantContactLine(
  data: Pick<ReservationEmailData, "lang" | "restaurantName"> & {
    restaurantPhone?: string | null;
    restaurantEmail?: string | null;
    manageUrl?: string | null;
    /** No rule above the line (the block before it ends with one). */
    plain?: boolean;
  },
  intro: string,
): string {
  const c = copy(data.lang);
  const phone = (data.restaurantPhone ?? "").trim();
  const canReply = canReplyTo(data.restaurantEmail);
  const name = `<strong>${h(data.restaurantName)}</strong>`;
  let text: string;
  if (phone) {
    text = `${intro} ${name} ${c.contactAt} <a href="${telHref(phone)}" style="color:${BRAND_GREEN};text-decoration:none;font-weight:600;white-space:nowrap;">${h(phone)}</a>.${canReply ? "" : ` ${c.noReply}`}`;
  } else if (canReply) {
    text = `${intro} ${name} ${c.contactByReply}.`;
  } else {
    text = `${c.noReply} ${data.manageUrl ? c.noReplyManage : c.noReplyAsk(data.restaurantName)}`;
  }
  const frame = data.plain ? "margin:0;" : `margin:24px 0 0;padding-top:20px;border-top:1px solid ${BORDER_COLOR};`;
  return `<p style="${frame}font-size:14px;color:${TEXT_SECONDARY};line-height:1.6;">
  ${text}
</p>`;
}

/**
 * Used to print a small line in capitals above the headline ("BESTÄTIGUNG").
 * The headline says the same thing, so nothing is printed any more; the
 * calls stay where they are.
 */
function kicker(text: string, color: string = TEXT_MUTED): string {
  void text;
  void color;
  return "";
}

function headline(text: string): string {
  return `<h1 style="margin:0 0 16px;font-size:24px;font-weight:600;color:${TEXT_PRIMARY};line-height:1.3;">${text}</h1>`;
}

function paragraph(html: string): string {
  return `<p style="margin:0 0 8px;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">${html}</p>`;
}

/** The restaurant's own words, "above" or "below" the facts of the mail. */
function ownText(data: Pick<ReservationEmailData, "own" | "guestName" | "date" | "time" | "partySize">, where: keyof OwnTexts): string {
  const text = data.own?.[where];
  if (!text) return "";
  const facts = { name: data.guestName, date: data.date, time: data.time, guests: data.partySize };
  const html = ownTextParts(text, facts)
    .map((part) =>
      part.link
        ? `<a href="${u(part.text)}" style="color:${BRAND_GREEN};">${h(part.text)}</a>`
        : h(part.text).replaceAll("\n", "<br>"),
    )
    .join("");
  return `<p style="margin:${where === "above" ? "16px 0 0" : "24px 0 0"};font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">${html}</p>`;
}
const seriesNote = (data: ReservationEmailData) =>
  data.series ? `<p style="margin:16px 0 0;font-size:15px;color:${TEXT_SECONDARY};line-height:1.6;">${h(data.series)}</p>` : "";

// ─── Reservation mails ──────────────────────────────────────────────

export function bookingConfirmedHtml(data: ReservationEmailData): string {
  const c = copy(data.lang);
  return layout(`
    ${kicker(c.confirmed.kicker)}
    ${headline(c.confirmed.title)}
    ${paragraph(c.greeting(data.guestName))}
    ${paragraph(c.confirmed.intro(data.restaurantName))}
    ${ownText(data, "above")}
    ${detailsBlock(data)}
    ${seriesNote(data)}
    ${data.payment ? paragraph(h(data.payment)) : ""}
    ${manageBlock(data.manageUrl, data.lang)}
    ${calendarBlock(data.calendarLinks, data.lang)}
    ${ownText(data, "below")}
    ${restaurantContactLine(data, c.confirmed.contact)}
  `, "reservation", data.lang);
}

export function bookingPendingHtml(data: ReservationEmailData): string {
  const c = copy(data.lang);
  return layout(`
    ${kicker(c.pending.kicker, "#b8860b")}
    ${headline(c.pending.title)}
    ${paragraph(c.greeting(data.guestName))}
    ${paragraph(c.pending.intro(data.restaurantName))}
    ${detailsBlock(data)}
    ${data.payment ? paragraph(h(data.payment)) : ""}
    ${manageBlock(data.manageUrl, data.lang)}
    ${restaurantContactLine(data, c.pending.contact)}
  `, "reservation", data.lang);
}

export function bookingCancelledHtml(data: ReservationEmailData): string {
  const c = copy(data.lang);
  return layout(`
    ${kicker(c.cancelled.kicker, "#c0392b")}
    ${headline(c.cancelled.title)}
    ${paragraph(c.greeting(data.guestName))}
    ${paragraph(c.cancelled.intro(data.restaurantName))}
    ${ownText(data, "above")}
    ${detailsBlock(data)}
    ${seriesNote(data)}
    ${data.payment ? paragraph(h(data.payment)) : ""}
    ${ownText(data, "below")}
    ${restaurantContactLine(data, c.cancelled.contact)}
  `, "reservation", data.lang);
}

/** A request the restaurant declined: it never was a reservation. */
export function bookingDeclinedHtml(data: ReservationEmailData): string {
  const c = copy(data.lang);
  return layout(`
    ${kicker(c.declined.kicker, "#c0392b")}
    ${headline(c.declined.title)}
    ${paragraph(c.greeting(data.guestName))}
    ${paragraph(c.declined.intro(data.restaurantName))}
    ${detailsBlock(data)}
    ${data.payment ? paragraph(h(data.payment)) : ""}
    ${restaurantContactLine(data, c.declined.contact)}
  `, "reservation", data.lang);
}

/** Staff moved the reservation to another date or time. */
export function bookingChangedHtml(
  data: ReservationEmailData & { previousDate: string; previousTime: string; previousPartySize?: number },
): string {
  const c = copy(data.lang);
  return layout(`
    ${kicker(c.changed.kicker, "#b8860b")}
    ${headline(c.changed.title)}
    ${paragraph(c.greeting(data.guestName))}
    ${paragraph((data.byGuest ? c.changed.introByGuest : c.changed.intro)(data.restaurantName))}
    ${detailsBlock(data)}
    <p style="margin:16px 0 0;font-size:14px;color:${TEXT_MUTED};line-height:1.5;">${c.changed.previous}: ${h(data.previousDate)}, ${timeLabel(data.previousTime, data.lang)}${data.previousPartySize ? `, ${c.changed.persons(data.previousPartySize)}` : ""}</p>
    ${seriesNote(data)}
    ${manageBlock(data.manageUrl, data.lang)}
    ${calendarBlock(data.calendarLinks, data.lang)}
    ${restaurantContactLine(data, data.byGuest ? c.confirmed.contact : c.changed.contact)}
  `, "reservation", data.lang);
}

/**
 * The evening before: a request the restaurant has not answered. The guest
 * is told the truth (not confirmed) instead of "see you tomorrow".
 */
export function bookingUnansweredHtml(data: ReservationEmailData): string {
  const c = copy(data.lang);
  return layout(`
    ${kicker(c.unanswered.kicker, "#b8860b")}
    ${headline(c.unanswered.title(data.day))}
    ${paragraph(c.greeting(data.guestName))}
    ${paragraph(c.unanswered.intro(data.restaurantName, data.day))}
    ${detailsBlock(data)}
    ${manageBlock(data.manageUrl, data.lang)}
    ${restaurantContactLine(data, c.unanswered.contact)}
  `, "reservation", data.lang);
}

/**
 * The booking was cancelled because its e-mail address was never confirmed.
 * `bookingUrl` is the restaurant's booking page, for a new attempt.
 */
export function bookingExpiredHtml(data: ReservationEmailData & { bookingUrl?: string }): string {
  const c = copy(data.lang);
  return layout(`
    ${kicker(c.expired.kicker, "#c0392b")}
    ${headline(c.expired.title)}
    ${paragraph(c.greeting(data.guestName))}
    ${paragraph(c.expired.intro(data.restaurantName))}
    ${detailsBlock(data)}
    ${paragraph(c.expired.again)}
    ${data.bookingUrl ? primaryButton(data.bookingUrl, c.expired.button) : ""}
    ${restaurantContactLine(data, c.expired.contact)}
  `, "reservation", data.lang);
}

export function bookingReminderHtml(data: ReservationEmailData): string {
  const c = copy(data.lang);
  return layout(`
    ${kicker(c.reminder.kicker)}
    ${headline(c.reminder.title(data.day))}
    ${paragraph(c.greeting(data.guestName))}
    ${paragraph(c.reminder.intro(data.restaurantName, data.day))}
    ${ownText(data, "above")}
    ${detailsBlock(data)}
    ${data.comingUrl ? primaryButton(data.comingUrl, c.reminder.coming) : ""}
    ${data.manageUrl ? secondaryButton(data.manageUrl, c.reminder.other) : ""}
    ${ownText(data, "below")}
    ${restaurantContactLine(data, c.reminder.contact)}
  `, "reservation", data.lang);
}

/** The guest asked for a change that the restaurant cannot take. */
export function changeDeclinedHtml(data: ReservationEmailData): string {
  const c = copy(data.lang);
  return layout(`
    ${headline(c.changeDeclined.title)}
    ${paragraph(c.greeting(data.guestName))}
    ${paragraph(c.changeDeclined.intro(data.restaurantName))}
    ${detailsBlock(data)}
    ${manageBlock(data.manageUrl, data.lang)}
    ${restaurantContactLine(data, c.changeDeclined.contact)}
  `, "reservation", data.lang);
}

export function bookingVerificationHtml(data: {
  lang?: EmailLang;
  guestName: string;
  restaurantName: string;
  verifyUrl: string;
  date: string;
  time: string;
  partySize: number;
  restaurantAddress?: string;
  restaurantPhone?: string;
  restaurantEmail?: string | null;
}): string {
  const lang: EmailLang = data.lang === "en" ? "en" : "de";
  const c = copy(lang);
  const address = data.restaurantAddress?.trim();
  const contact = restaurantContactLine(
    { lang, restaurantName: data.restaurantName, restaurantPhone: data.restaurantPhone, restaurantEmail: data.restaurantEmail },
    c.confirmed.contact,
  );
  return layout(`
    ${kicker(c.verification.kicker)}
    ${headline(c.verification.title)}
    ${paragraph(c.greeting(data.guestName))}
    ${paragraph(c.verification.intro(data.restaurantName))}
    ${detailTable(`${detailRow(c.labels.dateTime, `${h(data.date)}, ${timeLabel(data.time, lang)}`)}
      ${detailRow(c.labels.persons, h(data.partySize), !address)}
      ${address ? detailRow(c.labels.address, h(address), true) : ""}`)}
    ${primaryButton(data.verifyUrl, c.verification.button)}
    <p style="margin:16px 0 0;font-size:14px;color:${TEXT_MUTED};line-height:1.6;">
      ${c.verification.validity}
    </p>
    ${linkFallback(data.verifyUrl, lang)}
    ${contact}
  `, "reservation", lang);
}

// ─── Platform mails (staff; German only) ────────────────────────────

/**
 * Why the activation mail goes out (S2AC-3): somebody created the account
 * (`invitation`, the default), its owner signed up (`signup`), or a new link
 * was asked for (`resend`).
 */
export type InviteOccasion = "invitation" | "signup" | "resend";

export const USER_INVITE_SUBJECTS: Record<InviteOccasion, string> = {
  invitation: "Einladung zu platzeo – Konto aktivieren",
  signup: "Ihre Registrierung bei platzeo – Konto aktivieren",
  resend: "Ihr neuer Aktivierungslink für platzeo",
};

export function userInviteHtml(data: {
  firstName: string;
  inviteUrl: string;
  /** The restaurant the account was created for (the platform's wizard). */
  restaurantName?: string | null;
  /** The person of the platzeo team who created the account. */
  inviterName?: string | null;
  occasion?: InviteOccasion;
}): string {
  const inviter = data.inviterName?.trim() || null;
  const restaurant = data.restaurantName?.trim() || null;
  if (data.occasion === "signup" || data.occasion === "resend") {
    const signup = data.occasion === "signup";
    const forPlace = restaurant ? ` f&uuml;r das Restaurant <strong>${h(restaurant)}</strong>` : "";
    const text = signup
      ? `vielen Dank f&uuml;r Ihre Registrierung bei platzeo. Ihr Konto${forPlace} ist angelegt. Bitte aktivieren Sie es und legen Sie ein Passwort fest.`
      : `hier ist ein neuer Link, mit dem Sie Ihr platzeo-Konto${forPlace} aktivieren und ein Passwort festlegen. Links aus fr&uuml;heren E-Mails gelten nicht mehr.`;
    return layout(`
    ${kicker(signup ? "Registrierung" : "Aktivierung")}
    ${headline(signup ? "Willkommen bei platzeo" : "Ihr neuer Aktivierungslink")}
    ${paragraph(`Guten Tag ${h(data.firstName)},`)}
    ${paragraph(text)}
    ${primaryButton(data.inviteUrl, "Konto aktivieren")}
    <p style="margin:16px 0 0;font-size:14px;color:${TEXT_MUTED};line-height:1.6;">
      Dieser Link ist <strong>72 Stunden</strong> g&uuml;ltig.${signup ? "" : " Wenn Sie keinen neuen Link angefordert haben, hat ihn jemand aus Ihrem Team oder von platzeo f&uuml;r Sie ausgel&ouml;st."}
    </p>
    ${linkFallback(data.inviteUrl, "de")}
  `, "platform");
  }
  // PF-02: say what the account is for and who created it, where that is known.
  const who = inviter ? `${h(inviter)} vom platzeo-Team hat` : null;
  const place = restaurant ? `das Restaurant <strong>${h(restaurant)}</strong>` : null;
  const reason = place
    ? who
      ? `${who} ${place} f&uuml;r Sie angelegt und Sie als Inhaberin bzw. Inhaber eingetragen.`
      : `F&uuml;r Sie wurde bei platzeo ${place} angelegt. Sie sind als Inhaberin bzw. Inhaber eingetragen.`
    : who
      ? `${who} ein platzeo-Konto f&uuml;r Sie angelegt.`
      : // Also sent after a sign-up and on every re-send: true for all of them.
        "Ihr Konto bei platzeo ist angelegt.";
  return layout(`
    ${kicker("Einladung")}
    ${headline("Willkommen bei platzeo")}
    ${paragraph(`Guten Tag ${h(data.firstName)},`)}
    ${paragraph(`${reason} Bitte aktivieren Sie Ihr Konto und legen Sie ein Passwort fest.`)}
    ${primaryButton(data.inviteUrl, "Konto aktivieren")}
    <p style="margin:16px 0 0;font-size:14px;color:${TEXT_MUTED};line-height:1.6;">
      Dieser Link ist <strong>72 Stunden</strong> g&uuml;ltig. Bei Fragen wenden Sie sich an Ihren Administrator.
    </p>
    ${linkFallback(data.inviteUrl, "de")}
  `, "platform");
}

export function passwordResetHtml(data: { firstName: string; resetUrl: string }): string {
  return layout(`
    ${kicker("Passwort")}
    ${headline("Passwort zur&uuml;cksetzen")}
    ${paragraph(`Guten Tag ${h(data.firstName)},`)}
    ${paragraph("Sie haben angefordert, Ihr Passwort zur&uuml;ckzusetzen. Klicken Sie auf den folgenden Button, um ein neues Passwort festzulegen.")}
    ${primaryButton(data.resetUrl, "Neues Passwort festlegen")}
    <p style="margin:16px 0 0;font-size:14px;color:${TEXT_MUTED};line-height:1.6;">
      Dieser Link ist <strong>1 Stunde</strong> g&uuml;ltig. Wenn Sie diese Anfrage nicht gestellt haben, k&ouml;nnen Sie diese E-Mail ignorieren.
    </p>
    ${linkFallback(data.resetUrl, "de")}
  `, "platform");
}

/**
 * Confirms the address of an account that signed in before confirming it
 * (signup). Until then the booking page cannot be switched on, and a signup
 * that is never confirmed is removed after seven days.
 */
export function verifyEmailHtml(data: { firstName: string; verifyUrl: string; restaurantName?: string | null }): string {
  const restaurant = data.restaurantName?.trim() || null;
  const forPlace = restaurant ? ` f&uuml;r <strong>${h(restaurant)}</strong>` : "";
  return layout(`
    ${headline("Bitte best&auml;tigen Sie Ihre E-Mail-Adresse")}
    ${paragraph(`Guten Tag ${h(data.firstName)},`)}
    ${paragraph(`vielen Dank f&uuml;r Ihre Registrierung bei platzeo. Ihr Konto${forPlace} ist angelegt, und Sie k&ouml;nnen es schon einrichten. Bitte best&auml;tigen Sie noch Ihre E-Mail-Adresse. Erst danach l&auml;sst sich die Buchungsseite f&uuml;r Ihre G&auml;ste einschalten.`)}
    ${primaryButton(data.verifyUrl, "E-Mail-Adresse best&auml;tigen")}
    <p style="margin:16px 0 0;font-size:14px;color:${TEXT_MUTED};line-height:1.6;">
      Dieser Link ist <strong>72 Stunden</strong> g&uuml;ltig. Eine Registrierung, die nicht innerhalb von sieben Tagen best&auml;tigt wird, l&ouml;schen wir wieder. Wenn Sie sich nicht registriert haben, k&ouml;nnen Sie diese E-Mail ignorieren.
    </p>
    ${linkFallback(data.verifyUrl, "de")}
  `, "platform");
}

/** The six digits of "Code per E-Mail" on the login page. */
export function loginCodeHtml(data: { firstName: string; code: string; minutes: number }): string {
  return layout(`
    ${headline("Ihr Anmeldecode")}
    ${paragraph(`Guten Tag ${h(data.firstName)},`)}
    ${paragraph("geben Sie diesen Code auf der Anmeldeseite von platzeo ein:")}
    <p style="margin:24px 0;font-size:32px;font-weight:700;letter-spacing:6px;color:${BRAND_GREEN};font-family:monospace;">${h(data.code)}</p>
    <p style="margin:16px 0 0;font-size:14px;color:${TEXT_MUTED};line-height:1.6;">
      Der Code ist <strong>${data.minutes} Minuten</strong> g&uuml;ltig und funktioniert einmal. Wenn Sie keinen Code angefordert haben, k&ouml;nnen Sie diese E-Mail ignorieren. Ohne den Code kommt niemand in Ihr Konto.
    </p>
  `, "platform");
}

// ─── Guest account mails ────────────────────────────────────────────

/** Guest account: the link for setting a new password (/my/forgot-password). */
export function guestPasswordResetHtml(data: { lang?: EmailLang; firstName: string; resetUrl: string }): string {
  const resetLang: EmailLang = data.lang === "en" ? "en" : "de";
  const t =
    resetLang === "en"
      ? {
          kicker: "Password",
          title: "Set a new password",
          intro: "you asked to reset the password of your platzeo account. Use the button below to set a new one.",
          button: "Set a new password",
          validity:
            "This link is valid for <strong>1 hour</strong> and can only be used once. If you did not ask for this, you can ignore this email: your password stays as it is.",
        }
      : {
          kicker: "Passwort",
          title: "Neues Passwort festlegen",
          intro:
            "Sie haben angefordert, das Passwort Ihres platzeo-Kontos zur&uuml;ckzusetzen. Mit dem folgenden Button legen Sie ein neues fest.",
          button: "Neues Passwort festlegen",
          validity:
            "Dieser Link ist <strong>1 Stunde</strong> g&uuml;ltig und kann nur einmal verwendet werden. Wenn Sie das nicht angefordert haben, k&ouml;nnen Sie diese E-Mail ignorieren: Ihr Passwort bleibt, wie es ist.",
        };
  return layout(`
    ${kicker(t.kicker)}
    ${headline(t.title)}
    ${paragraph(guestAccountHello(resetLang, data.firstName))}
    ${paragraph(t.intro)}
    ${primaryButton(data.resetUrl, t.button)}
    <p style="margin:16px 0 0;font-size:14px;color:${TEXT_MUTED};line-height:1.6;">${t.validity}</p>
    ${linkFallback(data.resetUrl, resetLang)}
  `, "platform", resetLang);
}

/** Guest account mails greet like the account pages and the card mail do. */
function guestAccountHello(lang: EmailLang, firstName: string): string {
  return lang === "en" ? `Hello ${h(firstName)},` : `Guten Tag ${h(firstName)},`;
}

// The link that confirms the address of a new guest account. It signs the
// guest in as well, but that is not what the page asked them to do.
const GUEST_CONFIRM_COPY: Record<EmailLang, { kicker: string; title: string; intro: string; button: string; validity: string }> = {
  de: {
    kicker: "Konto",
    title: "E-Mail-Adresse best&auml;tigen",
    intro:
      "mit dem folgenden Button best&auml;tigen Sie, dass diese E-Mail-Adresse Ihnen geh&ouml;rt. Danach sind Sie in Ihrem platzeo-Konto angemeldet.",
    button: "E-Mail-Adresse bestätigen",
    validity:
      "Dieser Link ist <strong>15 Minuten</strong> g&uuml;ltig und kann nur einmal verwendet werden. Wenn Sie kein Konto angelegt haben, k&ouml;nnen Sie diese E-Mail ignorieren.",
  },
  en: {
    kicker: "Account",
    title: "Confirm your email address",
    intro:
      "use the button below to confirm that this email address is yours. After that you are signed in to your platzeo account.",
    button: "Confirm email address",
    validity:
      "This link is valid for <strong>15 minutes</strong> and can only be used once. If you did not create an account, you can ignore this email.",
  },
};

export function guestMagicLinkHtml(data: {
  lang?: EmailLang;
  firstName: string;
  loginUrl: string;
  /** The link confirms the address of an account (sign-up), it is not a plain login link. */
  confirm?: boolean;
}): string {
  const lang: EmailLang = data.lang === "en" ? "en" : "de";
  const c = copy(lang);
  const text = data.confirm ? GUEST_CONFIRM_COPY[lang] : c.magicLink;
  return layout(`
    ${kicker(text.kicker)}
    ${headline(text.title)}
    ${paragraph(guestAccountHello(lang, data.firstName))}
    ${paragraph(text.intro)}
    ${primaryButton(data.loginUrl, text.button)}
    <p style="margin:16px 0 0;font-size:14px;color:${TEXT_MUTED};line-height:1.6;">
      ${text.validity}
    </p>
    ${linkFallback(data.loginUrl, lang)}
  `, "platform", lang);
}

export function guestLoyaltyCardIssuedHtml(data: {
  lang?: EmailLang;
  firstName: string;
  restaurantName: string;
  cardNumber: string;
  cardUrl: string;
  /** Only when this server can produce the pass; a button without one leads nowhere. */
  appleWalletUrl?: string;
  googleWalletUrl?: string;
  rewardTitle: string;
  /** "17 Seemeilen", already in the guest's language. */
  balance?: string;
  /** The card's last day, formatted. */
  validUntil?: string;
  /** The guest signed up on the public page (otherwise staff issued the card). */
  selfSignup?: boolean;
  /** The card is blocked right now. */
  blocked?: boolean;
  createAccountUrl?: string;
}): string {
  const lang: EmailLang = data.lang === "en" ? "en" : "de";
  const t = getLoyaltyStrings(lang);
  // PNG copies of the badges (twice the size they are shown at): Gmail,
  // Outlook and most webmailers do not show SVG images.
  const walletButtons: string[] = [];
  if (data.appleWalletUrl) {
    walletButtons.push(
      `<a href="${u(data.appleWalletUrl)}" style="display:inline-block;margin:6px;text-decoration:none;vertical-align:middle;">
        <img src="${u(baseUrl() + "/logos/wallet-badges/add-to-apple-wallet.png")}" alt="${h(t.appleAlt)}" width="173" height="54" style="display:block;border:0;outline:none;width:173px;height:54px;" />
      </a>`,
    );
  }
  if (data.googleWalletUrl) {
    walletButtons.push(
      `<a href="${u(data.googleWalletUrl)}" style="display:inline-block;margin:6px;text-decoration:none;vertical-align:middle;">
        <img src="${u(baseUrl() + "/logos/wallet-badges/add-to-google-wallet.png")}" alt="${h(t.googleAlt)}" width="195" height="54" style="display:block;border:0;outline:none;width:195px;height:54px;" />
      </a>`,
    );
  }

  const accountCta = data.createAccountUrl
    ? `<p style="margin:24px 0 0;padding-top:20px;border-top:1px solid ${BORDER_COLOR};font-size:14px;color:${TEXT_SECONDARY};line-height:1.6;">
      ${h(t.accountPrompt)} <a href="${u(data.createAccountUrl)}" style="color:${BRAND_GREEN};font-weight:600;">${h(t.accountLink)}</a> ${h(t.accountPromptRest)}
    </p>`
    : "";

  const row = (label: string, value: string, mono = false) =>
    `<p style="margin:0 0 4px;font-size:13px;color:${TEXT_MUTED};">${h(label)}</p>
      <p style="margin:0 0 16px;font-size:16px;font-weight:600;color:${TEXT_PRIMARY};${mono ? "font-family:'SF Mono',Menlo,Monaco,Consolas,monospace;" : ""}">${h(value)}</p>`;
  const rows = [
    row(t.cardNumber, data.cardNumber, true),
    data.rewardTitle ? row(t.mailReward, data.rewardTitle) : "",
    data.balance ? row(t.mailBalance, data.balance) : "",
    data.validUntil ? row(t.mailValidUntil, data.validUntil) : "",
  ].join("");

  const intro = data.selfSignup ? t.mailIntroSignup(data.restaurantName) : t.mailIntroStaff(data.restaurantName);

  return layout(`
    ${headline(h(t.mailTitle(data.restaurantName)))}
    ${paragraph(h(t.mailHello(data.firstName)))}
    ${paragraph(h(intro))}
    ${data.blocked ? paragraph(`<strong style="color:${TEXT_PRIMARY};">${h(t.mailBlocked)}</strong>`) : ""}
    <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:20px 0;">
    <tr><td style="padding:20px 0 4px;border-top:1px solid ${BORDER_COLOR};border-bottom:1px solid ${BORDER_COLOR};overflow-wrap:anywhere;">
      ${rows}
    </td></tr>
    </table>
    ${primaryButton(data.cardUrl, t.mailOpenCard)}
    <p style="margin:0;font-size:13px;color:${TEXT_MUTED};line-height:1.5;">${h(t.mailOpenCardHint)}</p>
    ${
      walletButtons.length
        ? `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:20px 0 0;">
    <tr><td align="center" style="padding-bottom:4px;">
      <p style="margin:0;font-size:13px;color:${TEXT_MUTED};line-height:1.5;">${h(t.mailWalletHint)}</p>
    </td></tr>
    <tr><td align="center">
      ${walletButtons.join("")}
    </td></tr>
    </table>`
        : ""
    }
    ${linkFallback(data.cardUrl, lang)}
    ${accountCta}
  `, "reservation", lang, h(t.mailFooter(data.restaurantName)));
}

// ─── Events / activities ────────────────────────────────────────────

export function eventSignupConfirmedHtml(data: {
  lang?: EmailLang;
  guestName: string;
  restaurantName: string;
  restaurantPhone: string;
  restaurantEmail?: string | null;
  eventTitle: string;
  date: string;
  time: string;
  partySize: number;
  /** Price per person in cents, when the event has one. */
  priceCents?: number | null;
  /** Paid with the sign-up: the amount, in place of the price. */
  paid?: string | null;
  /** What became of a payment, or what holds for it. */
  note?: string | null;
  /** The picture of the code for the door. */
  codeUrl?: string | null;
  /** Who the guest paid, by the name in the Impressum. */
  seller?: string | null;
  restaurantAddress?: string;
  /** Link to look at the sign-up and cancel it. */
  manageUrl?: string | null;
  /** The address was signed up already: the mail shows what stands (S2GU-02). */
  repeated?: boolean;
}): string {
  const lang: EmailLang = data.lang === "en" ? "en" : "de";
  const c = copy(lang);
  const phoneLine = restaurantContactLine(
    { lang, restaurantName: data.restaurantName, restaurantPhone: data.restaurantPhone, restaurantEmail: data.restaurantEmail, manageUrl: data.manageUrl },
    c.event.contact,
  );
  const rows = [
    [c.labels.event, h(data.eventTitle)],
    [c.labels.dateTime, `${h(data.date)}, ${timeLabel(data.time, lang)}`],
    [c.labels.persons, h(data.partySize)],
    ...(data.paid ? [[c.paid, h(data.paid)]] : data.priceCents && data.priceCents > 0 ? [[c.event.priceLabel, h(formatPrice(data.priceCents, lang))]] : []),
    ...(data.seller ? [[checkoutTexts(lang).seller, h(data.seller)]] : []),
    ...(data.restaurantAddress?.trim() ? [[c.labels.address, h(data.restaurantAddress.trim())]] : []),
  ];
  const manage = data.manageUrl
    ? `${primaryButton(data.manageUrl, c.event.button)}
<p style="margin:0;font-size:13px;color:${TEXT_MUTED};line-height:1.5;">
  ${c.event.manageHint}
</p>`
    : "";
  return layout(`
    ${kicker(c.event.kicker)}
    ${headline(data.repeated ? c.event.repeatedTitle : c.event.title)}
    ${paragraph(c.greeting(data.guestName))}
    ${paragraph(data.repeated ? c.event.repeatedIntro(data.eventTitle, data.restaurantName) : c.event.intro(data.eventTitle, data.restaurantName))}
    ${data.repeated && data.manageUrl ? paragraph(c.event.repeatedChange) : ""}
    ${detailTable(rows.map(([label, value], i) => detailRow(label, value, i === rows.length - 1)).join("\n      "))}
    ${data.note ? paragraph(h(data.note)) : ""}
    ${data.codeUrl ? `${paragraph(c.event.code)}
    <img src="${u(data.codeUrl)}" alt="${c.event.codeAlt}" width="220" height="220" style="display:block;border:0;width:220px;height:220px;margin:0 auto 24px;" />` : ""}
    ${manage}
    ${phoneLine}
  `, "event", lang);
}

/** The language field every guest mail takes. */
type GuestMailLang = { lang?: EmailLang };

/** The guest cancelled an event sign-up through the manage link. */
export function eventSignupCancelledHtml(data: GuestMailLang & {
  guestName: string;
  restaurantName: string;
  restaurantPhone: string;
  restaurantEmail?: string | null;
  eventTitle: string;
  date: string;
  time: string;
  partySize: number;
  /** What became of a payment, or what holds for it. */
  note?: string | null;
}): string {
  const lang: EmailLang = data.lang === "en" ? "en" : "de";
  const c = copy(lang);
  const phoneLine = restaurantContactLine(
    { lang, restaurantName: data.restaurantName, restaurantPhone: data.restaurantPhone, restaurantEmail: data.restaurantEmail },
    c.event.contact,
  );
  return layout(`
    ${headline(c.event.cancelledTitle)}
    ${paragraph(c.greeting(data.guestName))}
    ${paragraph(c.event.cancelledIntro(data.eventTitle, data.restaurantName))}
    ${detailTable(`${detailRow(c.labels.event, h(data.eventTitle))}
      ${detailRow(c.labels.dateTime, `${h(data.date)}, ${timeLabel(data.time, lang)}`)}
      ${detailRow(c.labels.persons, h(data.partySize), true)}`)}
    ${data.note ? paragraph(h(data.note)) : ""}
    ${phoneLine}
  `, "event", lang);
}

/** The guest cancelled an activity booking through the manage link. */
export function resourceBookingCancelledHtml(data: GuestMailLang & {
  guestName: string;
  restaurantName: string;
  restaurantPhone: string;
  restaurantEmail?: string | null;
  resourceName: string;
  date: string;
  time: string;
  endTime: string;
  partySize: number;
  /** What became of a payment, or what holds for it. */
  note?: string | null;
}): string {
  const lang: EmailLang = data.lang === "en" ? "en" : "de";
  const c = copy(lang);
  const phoneLine = restaurantContactLine(
    { lang, restaurantName: data.restaurantName, restaurantPhone: data.restaurantPhone, restaurantEmail: data.restaurantEmail },
    c.resource.contact,
  );
  return layout(`
    ${headline(c.resource.cancelledTitle)}
    ${paragraph(c.greeting(data.guestName))}
    ${paragraph(c.resource.cancelledIntro(data.resourceName, data.restaurantName))}
    ${detailTable(`${detailRow(c.labels.activity, h(data.resourceName))}
      ${detailRow(c.labels.dateTime, `${h(data.date)}, ${timeLabel(`${data.time}–${data.endTime}`, lang)}`)}
      ${detailRow(c.labels.persons, h(data.partySize), true)}`)}
    ${data.note ? paragraph(h(data.note)) : ""}
    ${phoneLine}
  `, "activity", lang);
}

export function resourceBookingConfirmedHtml(data: {
  lang?: EmailLang;
  guestName: string;
  restaurantName: string;
  restaurantPhone: string;
  restaurantEmail?: string | null;
  resourceName: string;
  date: string;
  time: string;
  endTime: string;
  partySize: number;
  priceCents: number;
  /** Paid with the booking: the amount, in place of the price. */
  paid?: string | null;
  /** What became of a payment, or what holds for it. */
  note?: string | null;
  /** Who the guest paid, by the name in the Impressum. */
  seller?: string | null;
  manageUrl: string;
  pending: boolean;
}): string {
  const lang: EmailLang = data.lang === "en" ? "en" : "de";
  const c = copy(lang);
  const phoneLine = restaurantContactLine(
    { lang, restaurantName: data.restaurantName, restaurantPhone: data.restaurantPhone, restaurantEmail: data.restaurantEmail, manageUrl: data.manageUrl },
    c.resource.contact,
  );
  const priceRow = data.paid ? `${detailRow(c.paid, h(data.paid), !data.seller)}${data.seller ? detailRow(checkoutTexts(lang).seller, h(data.seller), true) : ""}` : data.priceCents > 0 ? detailRow(c.labels.price, h(formatPrice(data.priceCents, lang)), true) : "";
  const timeRange = timeLabel(`${data.time}–${data.endTime}`, lang);
  return layout(`
    ${kicker(data.pending ? c.resource.kickerPending : c.resource.kickerConfirmed, data.pending ? "#b8860b" : TEXT_MUTED)}
    ${headline(data.pending ? c.resource.titlePending : c.resource.titleConfirmed)}
    ${paragraph(c.greeting(data.guestName))}
    ${paragraph(data.pending ? c.resource.introPending(data.resourceName, data.restaurantName) : c.resource.introConfirmed(data.resourceName, data.restaurantName))}
    ${detailTable(`${detailRow(c.labels.activity, h(data.resourceName))}
      ${detailRow(c.labels.dateTime, `${h(data.date)}, ${timeRange}`)}
      ${detailRow(c.labels.persons, h(data.partySize), !priceRow)}
      ${priceRow}`)}
    ${data.note ? paragraph(h(data.note)) : ""}
    ${primaryButton(data.manageUrl, c.resource.button)}
    <p style="margin:0;font-size:13px;color:${TEXT_MUTED};line-height:1.5;">
      ${c.resource.manageHint}
    </p>
    ${phoneLine}
  `, "activity", lang);
}

export { formatDateDE, layout, ownText };

// Building blocks shared with the billing mails (lib/email/billing-templates.ts).
export {
  headline,
  paragraph,
  primaryButton,
  linkFallback,
  detailRow,
  detailTable,
  telHref,
  restaurantContactLine,
  BRAND_GREEN,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
  TEXT_MUTED,
  BORDER_COLOR,
};
