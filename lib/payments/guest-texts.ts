/**
 * What guests read about their card or deposit after the booking: on the
 * manage page, before and after they cancel, and in the mails. Pure.
 */
import { formatCents, formatMoment, type PaymentKind, type PaymentLang } from "./guarantee";

type Held = { kind: PaymentKind; cents: number };

/** "Kostenlos stornierbar bis Fr., 8.1., 19:00 Uhr." */
export function freeUntilText(deadline: Date, lang: PaymentLang): string {
  const until = formatMoment(deadline, lang);
  return lang === "en" ? `Free cancellation until ${until}.` : `Kostenlos stornierbar bis ${until}.`;
}

/** What cancelling means, before the guest does it. `late`: the free period is over. */
export function beforeCancelText({ kind, cents }: Held, late: boolean, lang: PaymentLang): string {
  if (!late || kind !== "card") return cancelledText({ kind, cents, back: !late }, lang);
  const amount = formatCents(cents, lang);
  return lang === "en"
    ? `The free cancellation period is over. The restaurant may charge up to ${amount}. Please cancel anyway, so that someone else can have the table.`
    : `Die kostenlose Frist ist abgelaufen. Das Restaurant kann bis zu ${amount} berechnen. Bitte sagen Sie trotzdem ab, damit der Tisch frei wird.`;
}

/** What becomes of it once the reservation is cancelled. `back`: the card goes, the money comes back. */
export function cancelledText({ kind, cents, back }: Held & { back: boolean }, lang: PaymentLang): string {
  const amount = formatCents(cents, lang);
  if (kind === "card") {
    if (back) return lang === "en" ? "Your card is removed, nothing is charged." : "Ihre Karte wird gelöscht, es wird nichts berechnet.";
    return lang === "en"
      ? `The free cancellation period was over. The restaurant may charge up to ${amount}.`
      : `Die kostenlose Frist war abgelaufen. Das Restaurant kann bis zu ${amount} berechnen.`;
  }
  if (back) return lang === "en" ? `You get ${amount} back, usually within 5 to 10 days.` : `Sie erhalten ${amount} zurück, meist in 5 bis 10 Tagen.`;
  if (kind === "ticket") return lang === "en" ? `The ${amount} you paid are not refunded.` : `Die bezahlten ${amount} werden nicht erstattet.`;
  return lang === "en" ? `The ${amount} deposit is not refunded.` : `Die Anzahlung von ${amount} wird nicht erstattet.`;
}

/** The same from the payment of a cancelled reservation; null: there was nothing to begin with. */
export function cancelledPaymentText(
  payment: { kind: PaymentKind; status: string; amount: number; paid: number; refunded: number },
  lang: PaymentLang,
): string | null {
  const { kind, status, amount, paid, refunded } = payment;
  if (kind !== "card") {
    if (paid === 0) return null;
    return cancelledText({ kind, cents: refunded || paid, back: refunded > 0 }, lang);
  }
  // A fee that stays was told in a mail of its own.
  if ((status !== "released" && status !== "secured") || paid > refunded) return null;
  return cancelledText({ kind, cents: amount, back: status === "released" }, lang);
}

/** The mail about a fee that was collected. `byGuest`: they paid it themselves, on the payment page. */
export function collectedTexts(
  fee: { cents: number; visit: Date; cancelled: boolean; byGuest: boolean; restaurant: string; accepted: { text: string; at: Date } },
  lang: PaymentLang,
): string[] {
  const [amount, visit, at] = [formatCents(fee.cents, lang), formatMoment(fee.visit, lang), formatMoment(fee.accepted.at, lang)];
  if (lang === "en") {
    return [
      fee.byGuest ? `You paid ${amount} to ${fee.restaurant}.` : `${fee.restaurant} charged ${amount} to your card.`,
      fee.cancelled
        ? `You cancelled your reservation for ${visit} after the free cancellation period.`
        : `The fee is for your reservation on ${visit}, which you did not come to.`,
      `What you accepted when you booked (${at}): “${fee.accepted.text}”`,
    ];
  }
  return [
    fee.byGuest ? `Sie haben ${amount} an ${fee.restaurant} bezahlt.` : `${fee.restaurant} hat ${amount} von Ihrer Karte abgebucht.`,
    fee.cancelled
      ? `Sie haben Ihre Reservierung für ${visit} nach der kostenlosen Frist abgesagt.`
      : `Die Gebühr betrifft Ihre Reservierung am ${visit}, zu der Sie nicht gekommen sind.`,
    `Dem haben Sie bei der Buchung zugestimmt (${at}): „${fee.accepted.text}“`,
  ];
}

/** The mail about money that goes back. `late`: it came when the table was gone. */
export function refundText(refund: { cents: number; reason: string; visit: Date; title?: string | null }, lang: PaymentLang): string {
  const [amount, visit] = [formatCents(refund.cents, lang), formatMoment(refund.visit, lang)];
  const { title } = refund;
  if (lang === "en") {
    const what = title ? `booking for ${title} on` : "reservation for";
    const why = refund.reason === "late" ? `Your payment arrived when the ${what} ${visit} no longer existed. ` : "";
    return `${why}You get ${amount} back${why ? "" : title ? ` for ${title} on ${visit}` : ` for your reservation on ${visit}`}, usually within 5 to 10 days.`;
  }
  const why = refund.reason === "late" ? `Ihre Zahlung kam an, als es ${title ? `die Buchung für ${title} am` : "die Reservierung für"} ${visit} nicht mehr gab. ` : "";
  return `${why}Sie erhalten ${amount}${why ? "" : title ? ` für ${title} am ${visit}` : ` zu Ihrer Reservierung am ${visit}`} zurück, in der Regel in 5 bis 10 Tagen.`;
}
