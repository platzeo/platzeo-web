/**
 * The mails to a guest that are about money:
 *  - hold: the link to a booking whose place is held while the payment is
 *    missing, asked for again from another browser;
 *  - invited: the restaurant said yes to a request that has to be paid;
 *  - unpaid: that was not paid in time;
 *  - fee: the link to a fee for a missed visit that the bank did not approve;
 *  - charged: a fee was collected;
 *  - refund: money goes back.
 */
import { escapeHtml as h } from "@/lib/security";
import { feeTexts, formatCents, formatMoment, type PaymentKind } from "@/lib/payments/guarantee";
import { collectedTexts, refundText } from "@/lib/payments/guest-texts";
import { checkoutTexts } from "@/lib/tickets/terms";
import { withRestaurantBrand } from "./brand";
import type { MailMessage } from "./transport";
import { headline, layout, linkFallback, paragraph, primaryButton, restaurantContactLine, type EmailLang } from "./templates";

export type PaymentMailCommon = {
  restaurantId: string;
  to: string;
  guestName: string;
  restaurantName: string;
  restaurantPhone?: string | null;
  restaurantEmail?: string | null;
  lang: EmailLang;
  visit: Date;
  /** The event or the activity; a reservation has none. */
  title?: string | null;
  /** The yes was to a change of the reservation: to so many guests. */
  changedTo?: number | null;
};

type Terms = { kind: PaymentKind; amount: number; text: string; button: string };

export type PaymentLinkMail = PaymentMailCommon &
  (
    | { kind: "hold" | "invited"; url: string; until: Date; terms: Terms }
    /** `refused`: the restaurant's account took no payment, the guest was not late. */
    | { kind: "unpaid"; refused?: boolean }
    | { kind: "fee"; url: string; cents: number; cancelled: boolean; until: Date }
    | {
        kind: "charged";
        cents: number;
        cancelled: boolean;
        byGuest: boolean;
        accepted: { text: string; at: Date };
        restaurantAddress: string;
      }
    | { kind: "refund"; cents: number; reason: string }
  );

function copyOf(data: PaymentLinkMail) {
  const { lang, restaurantName: name } = data;
  const en = lang === "en";
  if (data.kind === "refund") {
    return {
      subject: en ? `Refund from ${name}` : `Erstattung von ${name}`,
      title: en ? "Your refund is on its way" : "Sie erhalten Geld zurück",
      paragraphs: [refundText(data, lang)],
      button: "",
      contact: en ? "For questions, please contact" : "Bei Fragen erreichen Sie",
    };
  }
  if (data.kind === "charged") {
    return {
      subject: en ? `Fee for your reservation – ${name}` : `Gebühr zu Ihrer Reservierung – ${name}`,
      title: en ? "A fee was charged" : "Eine Gebühr wurde berechnet",
      paragraphs: [
        ...collectedTexts({ ...data, restaurant: name }, lang),
        ...(data.restaurantAddress ? [`${name}, ${data.restaurantAddress}`] : []),
      ],
      button: "",
      contact: en ? "If you see it differently, please contact" : "Wenn Sie das anders sehen, wenden Sie sich bitte an",
    };
  }
  if (data.kind === "fee") {
    const { text, button } = feeTexts({ cents: data.cents, visit: data.visit, cancelled: data.cancelled, until: data.until }, lang);
    return {
      subject: en ? `Payment to ${name}` : `Zahlung an ${name}`,
      title: en ? "Your bank did not approve a payment" : "Ihre Bank hat eine Zahlung nicht freigegeben",
      paragraphs: [text],
      button,
      contact: en ? "If you see it differently, please contact" : "Wenn Sie das anders sehen, wenden Sie sich bitte an",
    };
  }
  const visit = formatMoment(data.visit, lang);
  const contact = en ? "For questions, please contact" : "Bei Fragen erreichen Sie";
  const { title } = data;
  if (data.kind === "unpaid" && data.refused) {
    return {
      subject: en ? `Payment could not be completed – ${title ?? name}` : `Bezahlen war nicht möglich – ${title ?? name}`,
      title: en ? "Your payment could not be completed" : "Bezahlen war nicht möglich",
      paragraphs: [
        en
          ? `${name} cannot take payments right now, so your booking${title ? ` for ${title}` : ""} on ${visit} could not be completed. Nothing was charged. The restaurant knows about it, please contact them if you still want to come.`
          : `${name} kann gerade keine Zahlungen annehmen, deshalb kam Ihre Buchung${title ? ` für ${title}` : ""} am ${visit} nicht zustande. Es wurde nichts abgebucht. Das Restaurant weiß Bescheid. Wenn Sie noch kommen möchten, melden Sie sich bitte dort.`,
      ],
      button: "",
      contact,
    };
  }
  if (data.kind === "unpaid") {
    return {
      subject: en ? `No longer reserved for you – ${title ?? name}` : `Nicht mehr für Sie reserviert – ${title ?? name}`,
      title: title ? (en ? "Your booking has lapsed" : "Ihre Buchung ist verfallen") : en ? "Your reservation has lapsed" : "Ihre Reservierung ist verfallen",
      paragraphs: title
        ? [
            en
              ? `No payment for ${title} on ${visit} arrived in time, so the slot has been released. If you still want to come, please send a new request.`
              : `Für ${title} am ${visit} ist nicht rechtzeitig bezahlt worden, deshalb ist die Zeit wieder frei. Wenn Sie noch kommen möchten, fragen Sie bitte neu an.`,
          ]
        : [
            en
              ? `We did not receive a card or deposit for your table on ${visit} in time, so the table has been released. If you still want to come, please send a new request.`
              : `Für Ihren Tisch am ${visit} fehlte bis zuletzt die Karte oder die Anzahlung, deshalb ist er wieder frei. Wenn Sie noch kommen möchten, fragen Sie bitte neu an.`,
          ],
      button: "",
      contact,
    };
  }
  const { terms } = data;
  const until = formatMoment(data.until, lang);
  // The button that buys stands on the page this one leads to.
  const button = title ? checkoutTexts(lang).toPayment(formatCents(terms.amount, lang)) : terms.button;
  if (data.kind === "invited") {
    const amount = formatCents(terms.amount, lang);
    const what = data.changedTo
      ? en
        ? `${name} has agreed to your change: ${visit}, ${data.changedTo === 1 ? "1 guest" : `${data.changedTo} guests`}. ${terms.kind === "card" ? "We still need a card for it" : `We still need a deposit of ${amount} for it`} by ${until}, otherwise your reservation lapses.`
        : `${name} hat Ihrer Änderung zugestimmt: ${visit}, ${data.changedTo === 1 ? "1 Person" : `${data.changedTo} Personen`}. Dafür fehlt noch ${terms.kind === "card" ? "eine Karte" : `eine Anzahlung von ${amount}`}, bis ${until}. Sonst verfällt Ihre Reservierung.`
      : title
      ? en
        ? `${name} has accepted your request for ${title} on ${visit}. Please pay ${amount} by ${until}, after that the slot will be released.`
        : `${name} hat Ihre Anfrage für ${title} am ${visit} angenommen. Bitte bezahlen Sie ${amount} bis ${until}, danach wird die Zeit wieder frei.`
      : en
        ? `${name} has accepted your request for ${visit}. ${terms.kind === "card" ? "To hold the table we still need a card" : `To hold the table we still need a deposit of ${amount}`} by ${until}, after that it will be released.`
        : `${name} hat Ihre Anfrage für ${visit} angenommen. Damit der Tisch Ihnen gehört, fehlt noch ${terms.kind === "card" ? "eine Karte" : `eine Anzahlung von ${amount}`}, bis ${until}. Danach wird er wieder frei.`;
    return {
      subject: en ? `Accepted, one step left – ${title ?? name}` : `Zugesagt, ein Schritt fehlt noch – ${title ?? name}`,
      title: en ? "Your request has been accepted" : "Das Restaurant hat zugesagt",
      paragraphs: [what, terms.text],
      button,
      contact,
    };
  }
  if (title) {
    return {
      subject: en ? `Complete your sign-up – ${title}` : `Anmeldung abschließen – ${title}`,
      title: en ? "Your sign-up is not complete yet" : "Ihre Anmeldung ist noch nicht abgeschlossen",
      paragraphs: [
        en
          ? `We are holding your places for ${title} on ${visit} until ${until}. ${terms.text}`
          : `Ihre Plätze für ${title} am ${visit} sind bis ${until} für Sie gehalten. ${terms.text}`,
      ],
      button,
      contact,
    };
  }
  return {
    subject: en ? `Complete your reservation – ${name}` : `Reservierung abschließen – ${name}`,
    title: en ? "Your reservation is not complete yet" : "Ihre Reservierung ist noch nicht abgeschlossen",
    paragraphs: en
      ? [`We are holding your table at ${name} for ${visit} until ${until}. ${terms.text}`]
      : [`Ihr Tisch bei ${name} für ${visit} ist bis ${until} für Sie gehalten. ${terms.text}`],
    button: en ? "Complete reservation" : "Reservierung abschließen",
    contact,
  };
}

export async function paymentLinkMail(data: PaymentLinkMail): Promise<MailMessage> {
  const c = copyOf(data);
  const html = layout(
    `
    ${headline(c.title)}
    ${paragraph(data.lang === "en" ? `Dear ${h(data.guestName)},` : `Guten Tag ${h(data.guestName)},`)}
    ${c.paragraphs.map((p) => paragraph(h(p))).join("\n")}
    ${data.kind === "refund" || data.kind === "charged" || data.kind === "unpaid" ? "" : `${primaryButton(data.url, c.button)}
    ${linkFallback(data.url, data.lang)}`}
    ${restaurantContactLine(data, c.contact)}
  `,
    data.title ? "event" : "reservation",
    data.lang,
  );
  return {
    to: data.to,
    subject: c.subject,
    html: await withRestaurantBrand(html, data),
    fromName: data.restaurantName,
    replyTo: data.restaurantEmail,
  };
}
