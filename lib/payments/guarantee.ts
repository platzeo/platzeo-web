/**
 * The rule for no-show protection and what the guest reads before accepting
 * it. The amount and the deadline are computed here, on the server; the
 * browser shows the sentences and sends back which terms it showed (`id`).
 *
 * Pure, no imports besides the calendar.
 */
import { dateStrInTz, timeStrInTz, zonedDateTime } from "@/lib/dates";

export type PaymentLang = "de" | "en";

/** "ticket": an event, an activity or a voucher, paid in full. */
export type PaymentKind = "card" | "deposit" | "ticket";
export type PaymentSubject = "reservation" | "signup" | "activity" | "voucher";
/** How an event or an activity is paid. */
export type PaymentMode = "on_site" | "online";

/** Our share of money that was collected: 1.5 %. */
export const FEE_PER_MILLE = 15;

export const feeOf = (cents: number) => Math.round((cents * FEE_PER_MILLE) / 1000);

/** The table is held for the guest that long. */
export const HOLD_MINUTES = 15;
/** Without an answer from Stripe the table goes after this long. */
export const GIVE_UP_MINUTES = 60;
/** A fee can be collected until this long after the visit. */
export const CHARGE_HOURS_AFTER_VISIT = 24;

/** What a guest agrees to. Stored word for word (payment_terms). */
export type AcceptedTerms = {
  kind: PaymentKind;
  /** The event or the activity; a reservation has none. */
  title?: string;
  /** Start of the visit and the moment until which cancelling is free, as ISO strings. */
  visit: string;
  deadline: string;
  partySize: number;
  centsPerPerson: number;
  /** The most that can be charged, in cents. */
  amount: number;
  /** The restaurant still has to accept the reservation. The text says so unless it is about this one guest (lib/no-shows.ts). */
  request: boolean;
  lang: PaymentLang;
  /** Of something that is sold: the seller charged no VAT (§ 19 UStG), and `text` says so. */
  smallBusiness?: boolean;
  text: string;
  button: string;
};

type Rule = {
  guaranteeMode: "off" | "card" | "deposit";
  guaranteeCentsPerPerson: number;
  guaranteeFromPartySize: number;
  guaranteeDeadlineHours: number;
};

/** "160 €" with a space that does not break, "12,50 €", "€160". */
export function formatCents(cents: number, lang: PaymentLang): string {
  const amount = new Intl.NumberFormat(lang === "en" ? "en-GB" : "de-DE", {
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);
  return lang === "en" ? `€${amount}` : `${amount}\u00a0€`;
}

const WEEKDAYS = { de: ["So.", "Mo.", "Di.", "Mi.", "Do.", "Fr.", "Sa."], en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] };
const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Mo., 11.1." */
export function formatDay(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  return `${WEEKDAYS.de[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]}, ${day}.${month}.`;
}

/** "Fr., 8.1., 19:00 Uhr", "Fri 8 Jan, 7 pm". */
export function formatMoment(at: Date, lang: PaymentLang): string {
  const [year, month, day] = dateStrInTz(at).split("-").map(Number);
  const weekday = WEEKDAYS[lang][new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  const time = timeStrInTz(at);
  if (lang === "de") return `${weekday}, ${day}.${month}., ${time} Uhr`;
  const [hour, minute] = time.split(":").map(Number);
  const clock = `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, "0")}` : ""} ${hour < 12 ? "am" : "pm"}`;
  return `${weekday} ${day} ${MONTHS_EN[month - 1]}, ${clock}`;
}

/** The guest may show that the damage was smaller (§ 309 Nr. 5 BGB). Part of every agreement. */
export const SMALLER_DAMAGE = {
  de: "Sie können nachweisen, dass dem Restaurant kein oder ein geringerer Schaden entstanden ist.",
  en: "You may show that the restaurant had no damage or a smaller one.",
};

function sentence(t: Omit<AcceptedTerms, "text" | "button">, now: Date): string {
  return `${conditions(t, now)} ${SMALLER_DAMAGE[t.lang]}`;
}

function conditions(t: Omit<AcceptedTerms, "text" | "button">, now: Date): string {
  const amount = formatCents(t.amount, t.lang);
  const until = formatMoment(new Date(t.deadline), t.lang);
  // Booked so shortly before the visit that the deadline has passed.
  const free = new Date(t.deadline) > now;
  if (t.lang === "en") {
    if (t.kind === "card") {
      const text = free
        ? `Nothing is charged today. If you don't come or cancel after ${until}, the restaurant may charge up to ${amount}.`
        : `Nothing is charged today. If you don't come or if you cancel, the restaurant may charge up to ${amount}.`;
      return t.request ? `${text} If the restaurant declines, your card is removed.` : text;
    }
    const text = free
      ? `${amount} deposit, taken off your bill. Cancel by ${until} and you get it all back. If you don't come or cancel later, the restaurant keeps the deposit.`
      : `${amount} deposit, taken off your bill. This close to the visit the restaurant keeps it if you don't come or cancel.`;
    return t.request ? `${text} If the restaurant declines, you get it all back.` : text;
  }
  if (t.kind === "card") {
    const text = free
      ? `Heute wird nichts abgebucht. Kommen Sie nicht oder sagen nach ${until} ab, kann das Restaurant bis zu ${amount} berechnen.`
      : `Heute wird nichts abgebucht. Kommen Sie nicht oder sagen Sie ab, kann das Restaurant bis zu ${amount} berechnen.`;
    return t.request ? `${text} Lehnt das Restaurant ab, wird Ihre Karte gelöscht.` : text;
  }
  const text = free
    ? `${amount} Anzahlung, wird mit Ihrer Rechnung verrechnet. Bei Absage bis ${until} erhalten Sie alles zurück. Kommen Sie nicht oder sagen Sie später ab, behält das Restaurant die Anzahlung.`
    : `${amount} Anzahlung, wird mit Ihrer Rechnung verrechnet. Kommen Sie nicht oder sagen Sie so kurz vor dem Besuch ab, behält das Restaurant die Anzahlung.`;
  return t.request ? `${text} Lehnt das Restaurant ab, erhalten Sie alles zurück.` : text;
}

function buttonText(t: Pick<AcceptedTerms, "kind" | "amount" | "request" | "lang">): string {
  const amount = formatCents(t.amount, t.lang);
  if (t.lang === "en") {
    if (t.kind === "card") return t.request ? "Save card and send request" : "Save card and reserve";
    return t.request ? `Pay ${amount} and send request` : `Pay ${amount} and reserve`;
  }
  if (t.kind === "card") return t.request ? "Karte hinterlegen und anfragen" : "Karte hinterlegen und reservieren";
  return t.request ? `${amount} anzahlen und anfragen` : `${amount} anzahlen und reservieren`;
}

/** The sentence under the party size, before the guest picks a time. */
export function guaranteeHint(rule: { kind: "card" | "deposit"; fromPartySize: number; centsPerPerson: number }, lang: PaymentLang): string {
  const { kind, fromPartySize: from } = rule;
  const each = formatCents(rule.centsPerPerson, lang);
  if (lang === "en") {
    const who = from === 1 ? "" : ` for ${from} or more guests`;
    return kind === "card"
      ? `${who ? `For ${from} or more guests we` : "We"} hold the table with a card. It is only charged if you don't come or cancel too late.`
      : `${who ? `For ${from} or more guests: ` : ""}${each} deposit per person, taken off your bill.`;
  }
  if (kind === "card") {
    return `${from === 1 ? "Wir sichern" : `Ab ${from} Personen sichern wir`} den Tisch mit einer Karte. Abgebucht wird nur, wenn Sie nicht kommen oder zu spät absagen.`;
  }
  return `${from === 1 ? "" : `Ab ${from} Personen: `}${each} Anzahlung pro Person, wird mit Ihrer Rechnung verrechnet.`;
}

/** The terms for this booking, or null when the restaurant asks for none. */
export function guaranteeFor(
  rule: Rule,
  booking: { date: string; time: string; partySize: number; request: boolean; lang: PaymentLang },
  now: Date = new Date(),
): AcceptedTerms | null {
  if (rule.guaranteeMode === "off" || booking.partySize < rule.guaranteeFromPartySize) return null;
  const visit = zonedDateTime(booking.date, booking.time.slice(0, 5));
  const terms = {
    kind: rule.guaranteeMode,
    visit: visit.toISOString(),
    deadline: new Date(visit.getTime() - rule.guaranteeDeadlineHours * 3_600_000).toISOString(),
    partySize: booking.partySize,
    centsPerPerson: rule.guaranteeCentsPerPerson,
    amount: rule.guaranteeCentsPerPerson * booking.partySize,
    request: booking.request,
    lang: booking.lang,
  };
  return { ...terms, text: sentence(terms, now), button: buttonText(terms) };
}

/** What a guest reads whose bank declined the fee for a visit that did not happen. */
export function feeTexts(
  fee: { cents: number; visit: Date; cancelled: boolean; until: Date | null },
  lang: PaymentLang,
): { text: string; button: string } {
  const [amount, visit] = [formatCents(fee.cents, lang), formatMoment(fee.visit, lang)];
  const until = fee.until && formatMoment(fee.until, lang);
  if (lang === "en") {
    const why = fee.cancelled ? `You cancelled your reservation for ${visit} after the free cancellation period.` : `You did not come to your reservation on ${visit}.`;
    return {
      text: `${why} The restaurant charges ${amount} for it, as agreed when you booked. Your bank did not approve the charge.${until ? ` You can pay here until ${until}, also with another card.` : ""}`,
      button: `Pay ${amount}`,
    };
  }
  const why = fee.cancelled ? `Sie haben Ihre Reservierung für ${visit} nach der kostenlosen Frist abgesagt.` : `Sie sind zu Ihrer Reservierung am ${visit} nicht gekommen.`;
  return {
    text: `${why} Das Restaurant berechnet dafür ${amount}, wie bei der Buchung vereinbart. Ihre Bank hat die Abbuchung nicht freigegeben.${until ? ` Bis ${until} können Sie hier zahlen, auch mit einer anderen Karte.` : ""}`,
    button: `${amount} bezahlen`,
  };
}

/** Names the terms the guest had on the screen: another sentence is another id. */
export function termsId(terms: AcceptedTerms): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < terms.text.length; i++) hash = Math.imul(hash ^ terms.text.charCodeAt(i), 0x01000193);
  return `${terms.kind}-${terms.amount}-${Date.parse(terms.deadline) / 1000}-${(hash >>> 0).toString(36)}`;
}

export const chargeableUntil = (visit: Date) => new Date(visit.getTime() + CHARGE_HOURS_AFTER_VISIT * 3_600_000);
