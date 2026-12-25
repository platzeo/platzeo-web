/**
 * Everything of legal weight a buyer reads about a voucher that is bought
 * online: above the button that buys, on the page "Widerruf" and in the
 * mails. A lawyer reads this one file. Pure.
 *
 * The notice and the form are the statutory models, filled in and otherwise
 * word for word, as of 25 December 2026:
 *  - German: Anlage 1 and 2 to Art. 246a § 1 Abs. 2 EGBGB
 *    (gesetze-im-internet.de). Filled in: "des Vertragsabschlusses" (a
 *    voucher is not a thing that is delivered), who sells, and the sentence
 *    about the function of § 356a BGB, with the address of the page.
 *  - English: Annex I to Directive 2011/83/EU as amended by 2023/2673.
 *
 * Restaurants answer for these texts, they are the sellers.
 */
import { formatCents, type PaymentLang } from "@/lib/payments/guarantee";
import { vatText } from "@/lib/payments/vat";
import type { SellerParts } from "@/lib/tickets/seller";
import { voucherTerms } from "./rules";

export const WITHDRAWAL_DAYS = 14;

const TEXTS = {
  de: {
    withdrawal: `Sie können den Kauf ${WITHDRAWAL_DAYS} Tage lang widerrufen, solange der Gutschein nicht eingelöst wurde.`,
    buy: (amount: string) => `Zahlungspflichtig kaufen, ${amount}`,
    noticeLink: "Widerrufsbelehrung",
  },
  en: {
    withdrawal: `You can withdraw from the purchase within ${WITHDRAWAL_DAYS} days, as long as the voucher has not been used.`,
    buy: (amount: string) => `Buy with obligation to pay, ${amount}`,
    noticeLink: "Right of withdrawal",
  },
} as const;

/** Above the button that buys, and stored word for word with the payment. */
export const checkoutTerms = (validUntil: string, smallBusiness: boolean, lang: PaymentLang): string =>
  [voucherTerms(validUntil, lang), TEXTS[lang].withdrawal, ...(smallBusiness ? [vatText(true, lang)] : [])].join(" ");

/** The button that buys (§ 312j Abs. 3 BGB). */
export const buyButton = (cents: number, lang: PaymentLang): string => TEXTS[lang].buy(formatCents(cents, lang));

export const noticeLinkText = (lang: PaymentLang): string => TEXTS[lang].noticeLink;

// ── The notice and the form ───────────────────────────────────────

export type LegalSection = { title: string; paragraphs: string[] };
export type WithdrawalNotice = {
  title: string;
  sections: LegalSection[];
  form: { title: string; intro: string; lines: string[]; footnote: string };
};

/** `url`: the page with the function. */
export function withdrawalNotice(seller: SellerParts, url: string, lang: PaymentLang): WithdrawalNotice {
  const to = [seller.name, seller.address, seller.phone, seller.email].filter(Boolean).join(", ");
  const onForm = [seller.name, seller.address, seller.email].filter(Boolean).join(", ");
  if (lang === "en") {
    return {
      title: "Right of withdrawal",
      sections: [
        {
          title: "Right of withdrawal",
          paragraphs: [
            "You have the right to withdraw from this contract within 14 days without giving any reason.",
            "The withdrawal period will expire after 14 days from the day of the conclusion of the contract.",
            `To exercise the right of withdrawal, you must inform us (${to}) of your decision to withdraw from this contract by an unequivocal statement (e.g. a letter sent by post or e-mail). You may use the attached model withdrawal form, but it is not obligatory.`,
            `You can also exercise your right of withdrawal online at ${url}. If you use this online feature, we will send you an acknowledgement of receipt of the withdrawal on a durable medium (e.g. by email), including its content and the date and time of its submission, without undue delay.`,
            "To meet the withdrawal deadline, it is sufficient for you to send your communication concerning your exercise of the right of withdrawal before the withdrawal period has expired.",
          ],
        },
        {
          title: "Effects of withdrawal",
          paragraphs: [
            "If you withdraw from this contract, we shall reimburse to you all payments received from you, including the costs of delivery (with the exception of the supplementary costs resulting from your choice of a type of delivery other than the least expensive type of standard delivery offered by us), without undue delay and in any event not later than 14 days from the day on which we are informed about your decision to withdraw from this contract. We will carry out such reimbursement using the same means of payment as you used for the initial transaction, unless you have expressly agreed otherwise; in any event, you will not incur any fees as a result of such reimbursement.",
          ],
        },
      ],
      form: {
        title: "Model withdrawal form",
        intro: "(complete and return this form only if you wish to withdraw from the contract)",
        lines: [
          `To ${onForm}:`,
          "I/We (*) hereby give notice that I/We (*) withdraw from my/our (*) contract of sale of the following goods (*)/for the provision of the following service (*),",
          "Ordered on (*)/received on (*),",
          "Name of consumer(s),",
          "Address of consumer(s),",
          "Signature of consumer(s) (only if this form is notified on paper),",
          "Date",
        ],
        footnote: "(*) Delete as appropriate.",
      },
    };
  }
  return {
    title: "Widerrufsbelehrung",
    sections: [
      {
        title: "Widerrufsrecht",
        paragraphs: [
          "Sie haben das Recht, binnen vierzehn Tagen ohne Angabe von Gründen diesen Vertrag zu widerrufen.",
          "Die Widerrufsfrist beträgt vierzehn Tage ab dem Tag des Vertragsabschlusses.",
          `Um Ihr Widerrufsrecht auszuüben, müssen Sie uns (${to}) mittels einer eindeutigen Erklärung (z. B. ein mit der Post versandter Brief oder eine E-Mail) über Ihren Entschluss, diesen Vertrag zu widerrufen, informieren. Sie können dafür das beigefügte Muster-Widerrufsformular verwenden, das jedoch nicht vorgeschrieben ist.`,
          `Sie können Ihr Widerrufsrecht auch online unter ${url} ausüben. Wenn Sie diese Online-Funktion nutzen, übermitteln wir Ihnen auf einem dauerhaften Datenträger (z. B. durch eine E-Mail) unverzüglich eine Eingangsbestätigung mit Informationen zum Inhalt der Widerrufserklärung sowie dem Datum und der Uhrzeit ihres Eingangs.`,
          "Zur Wahrung der Widerrufsfrist reicht es aus, dass Sie die Mitteilung über die Ausübung des Widerrufsrechts vor Ablauf der Widerrufsfrist absenden.",
        ],
      },
      {
        title: "Folgen des Widerrufs",
        paragraphs: [
          "Wenn Sie diesen Vertrag widerrufen, haben wir Ihnen alle Zahlungen, die wir von Ihnen erhalten haben, einschließlich der Lieferkosten (mit Ausnahme der zusätzlichen Kosten, die sich daraus ergeben, dass Sie eine andere Art der Lieferung als die von uns angebotene, günstigste Standardlieferung gewählt haben), unverzüglich und spätestens binnen vierzehn Tagen ab dem Tag zurückzuzahlen, an dem die Mitteilung über Ihren Widerruf dieses Vertrags bei uns eingegangen ist. Für diese Rückzahlung verwenden wir dasselbe Zahlungsmittel, das Sie bei der ursprünglichen Transaktion eingesetzt haben, es sei denn, mit Ihnen wurde ausdrücklich etwas anderes vereinbart; in keinem Fall werden Ihnen wegen dieser Rückzahlung Entgelte berechnet.",
        ],
      },
    ],
    form: {
      title: "Muster-Widerrufsformular",
      intro: "(Wenn Sie den Vertrag widerrufen wollen, dann füllen Sie bitte dieses Formular aus und senden Sie es zurück.)",
      lines: [
        `An ${onForm}:`,
        "Hiermit widerrufe(n) ich/wir (*) den von mir/uns (*) abgeschlossenen Vertrag über den Kauf der folgenden Waren (*)/die Erbringung der folgenden Dienstleistung (*)",
        "Bestellt am (*)/erhalten am (*)",
        "Name des/der Verbraucher(s)",
        "Anschrift des/der Verbraucher(s)",
        "Unterschrift des/der Verbraucher(s) (nur bei Mitteilung auf Papier)",
        "Datum",
      ],
      footnote: "(*) Unzutreffendes streichen.",
    },
  };
}

/** The same as plain text, attached to the mail with the voucher. */
export function noticeAsText({ title, sections, form }: WithdrawalNotice): string {
  return [
    title,
    ...sections.flatMap((s) => [s.title, ...s.paragraphs]),
    form.title,
    form.intro,
    ...form.lines.map((line) => `- ${line}`),
    form.footnote,
  ].join("\r\n\r\n");
}

// ── The function of § 356a BGB ────────────────────────────────────

/** The labels of the two buttons are the ones the law names. */
const FUNCTION = {
  de: {
    start: "Vertrag widerrufen",
    name: "Ihr Name",
    contract: "Welcher Kauf",
    contractHint: "Code des Gutscheins oder Kaufdatum und Betrag",
    email: "E-Mail-Adresse für die Eingangsbestätigung",
    confirm: "Widerruf bestätigen",
    declaration: "Hiermit widerrufe ich den Kauf dieses Gutscheins.",
    done: (at: string) => `Ihr Widerruf ist am ${at} eingegangen.`,
    mailComes: "Die Bestätigung kommt per E-Mail.",
    noMail: "An diese Adresse gingen schon mehrere Bestätigungen, deshalb kommt keine weitere. Bitte speichern oder drucken Sie diese Seite. Das Restaurant weiß Bescheid.",
    missing: "Bitte füllen Sie dieses Feld aus.",
    wrongEmail: "Bitte eine gültige E-Mail-Adresse eingeben.",
    failed: "Das hat nicht geklappt. Bitte versuchen Sie es noch einmal oder schreiben Sie dem Restaurant.",
    subject: (restaurant: string) => `Eingang Ihres Widerrufs – ${restaurant}`,
    received: "Ihr Widerruf ist eingegangen",
    labels: { declaration: "Erklärung", name: "Name", contract: "Kauf", email: "E-Mail-Adresse", at: "Eingegangen am" },
  },
  en: {
    start: "Withdraw from contract here",
    name: "Your name",
    contract: "Which purchase",
    contractHint: "Code of the voucher, or date and amount",
    email: "Email address for the acknowledgement of receipt",
    confirm: "Confirm withdrawal",
    declaration: "I hereby withdraw from the purchase of this voucher.",
    done: (at: string) => `Your withdrawal was received on ${at}.`,
    mailComes: "The acknowledgement comes by email.",
    noMail: "Several acknowledgements went to this address already, so no other one comes. Please save or print this page. The restaurant knows about it.",
    missing: "Please fill in this field.",
    wrongEmail: "Please enter a valid email address.",
    failed: "That did not work. Please try again or write to the restaurant.",
    subject: (restaurant: string) => `Your withdrawal was received – ${restaurant}`,
    received: "Your withdrawal was received",
    labels: { declaration: "Statement", name: "Name", contract: "Purchase", email: "Email address", at: "Received on" },
  },
} as const;

export const withdrawalFunction = (lang: PaymentLang) => FUNCTION[lang];
