/**
 * The mails to a guest that are about money:
 *  - hold: the link to a booking whose table is held while the card or
 *    deposit is missing, asked for again from another browser;
 *  - fee: the link to a fee for a missed visit that the bank did not approve;
 *  - charged: a fee was collected;
 *  - refund: money goes back.
 */
import { escapeHtml as h } from "@/lib/security";
import { feeTexts, formatMoment } from "@/lib/payments/guarantee";
import { collectedTexts, refundText } from "@/lib/payments/guest-texts";
import { withRestaurantBrand } from "./brand";
import type { MailMessage } from "./transport";
import { TEXT_PRIMARY, headline, layout, linkFallback, paragraph, primaryButton, restaurantContactLine, type EmailLang } from "./templates";

type Common = {
  restaurantId: string;
  to: string;
  guestName: string;
  restaurantName: string;
  restaurantPhone?: string | null;
  restaurantEmail?: string | null;
  lang: EmailLang;
  visit: Date;
};

export type PaymentLinkMail = Common &
  (
    | { kind: "hold"; url: string; heldUntil: Date; terms: { text: string } }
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
      title: en ? "You get money back" : "Sie erhalten Geld zurück",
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
  const [visit, held] = [formatMoment(data.visit, lang), formatMoment(data.heldUntil, lang)];
  return {
    subject: en ? `Complete your reservation – ${name}` : `Reservierung abschließen – ${name}`,
    title: en ? "Your reservation is not complete yet" : "Ihre Reservierung ist noch nicht abgeschlossen",
    paragraphs: en
      ? [`We are holding your table at ${name} for ${visit} until ${held}. ${data.terms.text}`]
      : [`Ihr Tisch bei ${name} für ${visit} ist bis ${held} für Sie gehalten. ${data.terms.text}`],
    button: en ? "Complete reservation" : "Reservierung abschließen",
    contact: en ? "For questions, please contact" : "Bei Fragen erreichen Sie",
  };
}

export async function paymentLinkMail(data: PaymentLinkMail): Promise<MailMessage> {
  const c = copyOf(data);
  const html = layout(
    `
    ${headline(c.title, TEXT_PRIMARY)}
    ${paragraph(data.lang === "en" ? `Dear ${h(data.guestName)},` : `Guten Tag ${h(data.guestName)},`)}
    ${c.paragraphs.map((p) => paragraph(h(p))).join("\n")}
    ${data.kind === "refund" || data.kind === "charged" ? "" : `${primaryButton(data.url, c.button)}
    ${linkFallback(data.url, data.lang)}`}
    ${restaurantContactLine(data, c.contact)}
  `,
    "reservation",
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
