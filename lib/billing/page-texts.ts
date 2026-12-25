/**
 * What the billing page and the admin notice say, in one place: the shape of
 * `GET /api/billing/status` as the browser sees it, and the German sentences
 * built from it. Pure functions, so the wording can be unit-tested.
 *
 * No imports besides plans.ts: client components use this file.
 */
import {
  FOUNDING_PARTNER_DISCOUNT,
  LOYALTY_ADDON,
  LOYALTY_REDEEM_GRACE_DAYS,
  PAST_DUE_GRACE_DAYS,
  PLANS,
  QUOTA_WARNING_SHARE,
  TRIAL_REMINDER_DAYS,
  VAT_INCLUDED_SHORT,
  formatEur,
  foundingPartnerPriceCents,
  nextPlanUp,
  type CreditUnit,
  type PlanId,
} from "./plans";

// ── Payloads ─────────────────────────────────────────────────────────

export type BillingStatusName = "trialing" | "active" | "past_due" | "paused" | "cancelled";
export type QuotaPhaseName = "unmetered" | "plan" | "pack" | "over" | "grace" | "stopped";

/** What every member of a restaurant gets from `GET /api/billing/status`. */
export interface BillingSummaryPayload {
  status: BillingStatusName;
  exempt: boolean;
  /** Online booking is closed for the whole organisation. */
  bookingPaused: boolean;
  pausedReason: "trial_expired" | "payment_failed" | "subscription_ended" | "stripe_paused" | null;
  trialEndsAt: string | null;
  /** While past due: when online booking pauses. */
  pausesAt: string | null;
  access: { level: "full" | "paused"; staffCreate: boolean; staffCreateUntil: string | null };
  usage: {
    metered: boolean;
    phase: QuotaPhaseName;
    /** With those above the quota, without those from packs. */
    used: number;
    quota: number | null;
    /** Months in a row above the limit right before this one, at most 2. */
    monthsOver: number;
    resetAt: string | null;
  };
  loyalty: { access: "full" | "redeem_only" | "frozen" };
  canManage: boolean;
}

export interface LedgerRowPayload {
  id: string;
  delta: number;
  reason: string;
  balanceAfter: number;
  reservationId: string | null;
  note: string | null;
  createdAt: string;
}

export interface BillingPlanPayload {
  id: PlanId;
  name: string;
  priceCents: number;
  reservationQuota: number | null;
  restaurantLimit: number;
}

/** What holders of `billing.read` get from the same route. */
export interface BillingOverviewPayload extends BillingSummaryPayload {
  organisation: { id: string; name: string; billingEmail: string };
  foundingPartner: boolean;
  plan: BillingPlanPayload;
  pendingPlan: { id: PlanId; from: string | null } | null;
  subscription: {
    exists: boolean;
    hasCustomer: boolean;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
    pastDueSince: string | null;
    pausedAt: string | null;
  };
  usage: BillingSummaryPayload["usage"] & {
    period: string;
    planLeft: number;
    packCredits: number;
    /** Pack credits used this month. */
    packUsed: number;
    /** Left before online booking closes, in the third month in a row. */
    graceLeft: number;
    countedThisMonth: number;
  };
  loyalty: BillingSummaryPayload["loyalty"] & {
    booked: boolean;
    endsAt: string | null;
    endedAt: string | null;
    priceCents: number;
  };
  restaurants: Array<{
    id: string;
    name: string;
    slug: string;
    overPlanLimit: boolean;
    keepOnDowngrade: boolean;
    /** Locked by the platform. It still takes a place in the plan. */
    platformLocked?: boolean;
  }>;
  credits: { balance: number; ledger: LedgerRowPayload[] };
  sms: { balance: number; ledger: LedgerRowPayload[]; pack: { size: number; priceCents: number; maxQuantity: number } } | null;
  catalogue: {
    plans: BillingPlanPayload[];
    pack: { size: number; priceCents: number; maxQuantity: number };
  };
  /** False: checkout, plan change and portal answer 503. */
  paymentsAvailable: boolean;
}

export function isOverview(
  payload: BillingSummaryPayload | BillingOverviewPayload,
): payload is BillingOverviewPayload {
  return "plan" in payload && "subscription" in payload;
}

export interface InvoicePayload {
  id: string;
  number: string | null;
  createdAt: string;
  status: "open" | "paid" | "void" | "uncollectible";
  totalCents: number;
  amountDueCents: number;
  currency: string;
  hostedUrl: string | null;
  pdfUrl: string | null;
}

export interface InvoicesPayload {
  /** False: Stripe is not configured, nothing could be asked. */
  available: boolean;
  /** The organisation has never paid anything: there is no customer at Stripe. */
  hasCustomer: boolean;
  invoices: InvoicePayload[];
  hasMore: boolean;
}

// ── Formatting ───────────────────────────────────────────────────────

const BERLIN = "Europe/Berlin";
const DAY_MS = 86_400_000;

/** "09.10.2026", Berlin time. */
export function formatDate(iso: string | Date | null | undefined): string {
  if (!iso) return "";
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("de-DE", {
    timeZone: BERLIN,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(d);
}

/** "09.10.2026, 14:05 Uhr", Berlin time. */
export function formatDateTime(iso: string | Date | null | undefined): string {
  if (!iso) return "";
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return "";
  const time = new Intl.DateTimeFormat("de-DE", {
    timeZone: BERLIN,
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
  return `${formatDate(d)}, ${time} Uhr`;
}

const MONTHS = [
  "Januar", "Februar", "März", "April", "Mai", "Juni",
  "Juli", "August", "September", "Oktober", "November", "Dezember",
];

/** "Oktober 2026" for a period string (YYYY-MM-01). */
export function formatPeriod(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return MONTHS[m - 1] ? `${MONTHS[m - 1]} ${y}` : period;
}

/** "Oktober" for a period string. */
export function monthName(period: string): string {
  return MONTHS[Number(period.split("-")[1]) - 1] ?? "";
}

/** Berlin calendar days from now until `iso` (0 = today, 1 = tomorrow). */
export function berlinDaysUntil(iso: string, now: Date = new Date()): number {
  const day = (d: Date) => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: BERLIN,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(d);
    const [y, m, dd] = parts.split("-").map(Number);
    return Date.UTC(y, m - 1, dd);
  };
  return Math.round((day(new Date(iso)) - day(now)) / DAY_MS);
}

function inDaysPhrase(days: number): string {
  if (days <= 0) return "heute";
  if (days === 1) return "morgen";
  return `in ${days} Tagen`;
}

/** "28 € pro Monat inkl. USt.": every price is gross (decision M-024). */
export function perMonth(cents: number): string {
  return `${formatEur(cents)} pro Monat ${VAT_INCLUDED_SHORT}`;
}

/** "10 € inkl. USt." for a one-time amount. */
export function grossAmount(cents: number): string {
  return `${formatEur(cents)} ${VAT_INCLUDED_SHORT}`;
}

export function reservationsPhrase(quota: number | null): string {
  return quota == null ? "unbegrenzt viele Online-Reservierungen" : `${quota} Online-Reservierungen pro Monat`;
}

export function restaurantsPhrase(limit: number): string {
  return limit === 1 ? "1 Restaurant" : `${limit} Restaurants`;
}

// ── The state in plain words ─────────────────────────────────────────

export type Tone = "neutral" | "warning" | "critical";

export interface StateText {
  /** Short state, e.g. "Testphase bis 09.10.2026". */
  headline: string;
  /** What that means, one or two sentences. */
  detail: string;
  tone: Tone;
}

const PAUSE_CONSEQUENCE =
  "Gäste können online nicht reservieren und sehen stattdessen Ihre Telefonnummer. Bestehende Reservierungen und alle Daten bleiben erhalten.";

function staffEntrySentence(o: BillingSummaryPayload): string {
  if (o.access.staffCreate && o.access.staffCreateUntil) {
    return ` Ihr Team kann noch bis ${formatDate(o.access.staffCreateUntil)} Reservierungen von Hand eintragen.`;
  }
  if (!o.access.staffCreate) {
    return " Neue Reservierungen können derzeit auch von Hand nicht eingetragen werden.";
  }
  return "";
}

/** Nobody can pay yet, so the trial has no end (lib/billing/trial.ts). */
export function trialRunsOn(o: BillingOverviewPayload): boolean {
  return !o.exempt && !o.paymentsAvailable && o.status === "trialing" && !o.trialEndsAt;
}

/** The billing state as the page says it. */
export function stateText(o: BillingOverviewPayload): StateText {
  if (o.exempt) {
    return {
      headline: "Kostenlos freigeschaltet",
      detail:
        "Für Ihr Konto fallen keine Kosten an. Es gibt kein Reservierungslimit, das Treueprogramm ist enthalten und die Online-Reservierung wird nicht pausiert.",
      tone: "neutral",
    };
  }
  const sub = o.subscription;
  switch (o.status) {
    case "trialing":
      if (!o.trialEndsAt) {
        return {
          headline: trialRunsOn(o) ? "Bezahlen können Sie bald." : "Testphase",
          detail: trialRunsOn(o)
            ? "Bis dahin läuft Ihr Test weiter."
            : "Es gibt kein Reservierungslimit, und das Treueprogramm ist enthalten. Es wird nichts automatisch abgebucht.",
          tone: "neutral",
        };
      }
      return {
        headline: `Testphase bis ${formatDate(o.trialEndsAt)}`,
        detail:
          "Bis dahin gibt es kein Reservierungslimit, und das Treueprogramm ist enthalten. Es wird nichts automatisch abgebucht. Wenn Sie bis zum Ende der Testphase keinen Tarif buchen, wird die Online-Reservierung pausiert; Ihre Daten bleiben erhalten.",
        tone: "neutral",
      };
    case "active":
      if (sub.cancelAtPeriodEnd) {
        return {
          headline: `Gekündigt zum ${formatDate(sub.currentPeriodEnd)}`,
          detail:
            "Bis dahin läuft alles wie gewohnt. Danach wird die Online-Reservierung pausiert; Ihre Daten und Ihr Paket-Guthaben bleiben erhalten. Sie können die Kündigung bis dahin zurücknehmen.",
          tone: "warning",
        };
      }
      if (o.pendingPlan) {
        // Stripe already carries the lower price for a downgrade that waits
        // for the end of the paid period, so its customer portal names the
        // new plan while this page names the one in force (S2SP-008).
        const next = PLANS[o.pendingPlan.id];
        const from = o.pendingPlan.from ?? sub.currentPeriodEnd;
        return {
          headline: `Aktiv: ${o.plan.name} bis ${formatDate(from)}, danach ${next.name}`,
          detail: `Bis zum ${formatDate(from)} gilt ${o.plan.name}; diesen Zeitraum haben Sie bereits bezahlt. Die nächste Abbuchung am ${formatDate(from)} ist die für ${next.name} (${perMonth(next.priceCents)}). Im Kundenportal und auf der nächsten Rechnung steht deshalb schon ${next.name}.`,
          tone: "neutral",
        };
      }
      return {
        headline: "Aktiv",
        detail: sub.currentPeriodEnd
          ? `Die nächste Abbuchung ist am ${formatDate(sub.currentPeriodEnd)}.`
          : "Ihr Abonnement läuft.",
        tone: "neutral",
      };
    case "past_due":
      return {
        headline: "Zahlung fehlgeschlagen",
        detail: `Die letzte Abbuchung${
          sub.pastDueSince ? ` vom ${formatDate(sub.pastDueSince)}` : ""
        } konnte nicht eingezogen werden. Bis zum ${formatDate(
          o.pausesAt,
        )} läuft alles weiter. Ist die Zahlung dann noch offen, wird die Online-Reservierung pausiert.`,
        tone: "critical",
      };
    case "paused": {
      const since = sub.pausedAt ? ` seit ${formatDate(sub.pausedAt)}` : "";
      const why =
        o.pausedReason === "trial_expired"
          ? "Die Testphase ist abgelaufen, und es wurde kein Tarif gebucht."
          : o.pausedReason === "payment_failed"
            ? `Die Zahlung ist seit ${PAST_DUE_GRACE_DAYS} Tagen offen.`
            : o.pausedReason === "subscription_ended"
              ? "Das Abonnement ist beendet."
              : "Das Abonnement ruht.";
      return {
        headline: `Pausiert${since}`,
        detail: `${why} ${PAUSE_CONSEQUENCE}${staffEntrySentence(o)}`,
        tone: "critical",
      };
    }
    case "cancelled": {
      const since = sub.pausedAt ? ` am ${formatDate(sub.pausedAt)}` : "";
      return {
        headline: "Abonnement beendet",
        detail: `Ihr Abonnement ist${since} ausgelaufen. ${PAUSE_CONSEQUENCE}${staffEntrySentence(
          o,
        )} Mit einem neuen Tarif ist die Online-Reservierung sofort wieder offen.`,
        tone: "critical",
      };
    }
  }
}

/**
 * What is charged each month: the plan plus the loyalty add-on. A founding
 * partner's plan is 30 % cheaper; the add-on is not (S3PR-03).
 */
export function monthlyTotalCents(o: BillingOverviewPayload): number {
  const addon = o.loyalty.booked && !o.loyalty.endsAt ? o.loyalty.priceCents : 0;
  const plan = o.foundingPartner ? foundingPartnerPriceCents(o.plan.priceCents) : o.plan.priceCents;
  return plan + addon;
}

/**
 * The founding-partner discount as the owner reads it on the billing page,
 * or null for everyone else (and for an exempt organisation, which pays
 * nothing anyway).
 */
export function foundingPartnerText(o: BillingOverviewPayload): string | null {
  if (!o.foundingPartner || o.exempt) return null;
  const excluded = "Das Treueprogramm und Reservierungspakete sind davon ausgenommen.";
  if (o.subscription.exists) {
    return (
      `Als Gründungspartner zahlen Sie ${FOUNDING_PARTNER_DISCOUNT} weniger für Ihren Tarif, solange Ihr Abonnement läuft: ` +
      `${formatEur(foundingPartnerPriceCents(o.plan.priceCents))} statt ${formatEur(o.plan.priceCents)} pro Monat ${VAT_INCLUDED_SHORT} ` +
      excluded
    );
  }
  return (
    `Als Gründungspartner erhalten Sie ${FOUNDING_PARTNER_DISCOUNT} Rabatt auf Ihren Tarif, solange Ihr Abonnement läuft. ` +
    `Er wird bei der Buchung abgezogen. ${excluded}`
  );
}

/**
 * What a used-up quota means now, in one sentence: the notice and the billing
 * page say the same. Null while plan or packs still cover the next booking.
 */
export function quotaUsedUpText(o: BillingOverviewPayload): string | null {
  const u = o.usage;
  const reset = formatDate(u.resetAt);
  switch (u.phase) {
    case "over": {
      if (u.monthsOver === 0 || u.used <= (u.quota ?? 0)) {
        return "Das Monatskontingent ist aufgebraucht, Ihre Gäste können trotzdem weiter online reservieren.";
      }
      const next = MONTHS[Number(u.period.split("-")[1]) % 12];
      return `Das Monatskontingent reicht den zweiten Monat in Folge nicht: Ihre Gäste können weiter online reservieren, aber im ${next} schließt die Online-Reservierung am Limit.`;
    }
    case "grace":
      return `Das Monatskontingent reicht seit mehr als zwei Monaten nicht: Noch ${u.graceLeft} ${
        u.graceLeft === 1 ? "Online-Reservierung" : "Online-Reservierungen"
      }, dann ist die Online-Reservierung bis zum ${reset} geschlossen.`;
    case "stopped":
      return `Das Monatskontingent reicht seit mehr als zwei Monaten nicht: Die Online-Reservierung ist bis zum ${reset} geschlossen.`;
    default:
      return null;
  }
}

/** The usage of the month in one sentence. */
export function usageText(o: BillingOverviewPayload): { headline: string; detail: string; tone: Tone } {
  const u = o.usage;
  const month = monthName(u.period);
  const reset = formatDate(u.resetAt);
  if (!u.metered || u.quota == null) {
    const why = o.exempt
      ? "Ihr Konto hat kein Reservierungslimit."
      : o.status === "trialing"
        ? "In der Testphase gibt es kein Limit."
        : !o.subscription.exists
          ? "Ohne laufendes Abonnement wird nichts gezählt."
          : o.bookingPaused
            ? // Paused with a subscription (14 days without payment): the plan
              // has its limit, there is just nothing to count against it.
              "Solange die Online-Reservierung pausiert ist, wird nichts gezählt."
            : `Der Tarif ${o.plan.name} hat kein Limit.`;
    return {
      headline: `${u.countedThisMonth} Online-Reservierungen im ${month}`,
      detail: why,
      tone: "neutral",
    };
  }
  const headline = `${u.used} von ${u.quota} Online-Reservierungen im ${month}`;
  const usedUp = quotaUsedUpText(o);
  if (usedUp) return { headline, detail: usedUp, tone: u.phase === "stopped" ? "critical" : "warning" };
  switch (u.phase) {
    case "pack":
      return {
        headline,
        detail: `Das Kontingent ist aufgebraucht. Weitere Online-Reservierungen gehen von Ihrem Paket-Guthaben ab (${u.packCredits} übrig). Am ${reset} beginnt ein neues Kontingent.`,
        tone: "neutral",
      };
    default:
      return {
        headline,
        detail: `Noch ${u.planLeft} frei. Am ${reset} beginnt ein neues Kontingent.`,
        tone: u.quota > 0 && u.used / u.quota >= QUOTA_WARNING_SHARE ? "warning" : "neutral",
      };
  }
}

export const QUOTA_RULES_TEXT =
  "Gezählt werden Reservierungen, die Gäste selbst online vornehmen. Reservierungen, die Ihr Team einträgt (Telefon, Walk-in), zählen nicht. Wird eine Reservierung vor dem Termin storniert, zählt sie nicht mehr.";

/** State of the loyalty add-on in plain words. */
export function loyaltyText(o: BillingOverviewPayload, now: Date = new Date()): { headline: string; detail: string } {
  const price = perMonth(LOYALTY_ADDON.priceCents);
  if (o.exempt) {
    return { headline: "Enthalten", detail: "Das Treueprogramm gehört zu Ihrem Konto. Es fallen keine Kosten an." };
  }
  if (o.status === "trialing") {
    return {
      headline: "In der Testphase enthalten",
      detail: `Danach kostet das Treueprogramm ${price} zusätzlich zum Tarif. Sie buchen es zusammen mit dem Tarif oder später hier.`,
    };
  }
  if (o.loyalty.booked && o.loyalty.endsAt) {
    return {
      headline: `Läuft bis ${formatDate(o.loyalty.endsAt)}`,
      detail: `Danach werden keine neuen Karten, Stempel oder Punkte mehr vergeben. Bestehende Karten bleiben sichtbar, und verdiente Belohnungen können noch ${LOYALTY_REDEEM_GRACE_DAYS} Tage eingelöst werden. Es wird nichts gelöscht.`,
    };
  }
  if (o.loyalty.booked) {
    return { headline: "Gebucht", detail: `${price}, zusammen mit dem Tarif abgerechnet.` };
  }
  if (o.loyalty.endedAt) {
    const until = new Date(new Date(o.loyalty.endedAt).getTime() + LOYALTY_REDEEM_GRACE_DAYS * DAY_MS);
    const redeem =
      until.getTime() > now.getTime()
        ? `Verdiente Belohnungen können noch bis ${formatDate(until)} eingelöst werden.`
        : "Die Frist zum Einlösen verdienter Belohnungen ist abgelaufen.";
    return {
      headline: `Beendet am ${formatDate(o.loyalty.endedAt)}`,
      detail: `Bestehende Karten bleiben sichtbar, neue Stempel oder Punkte werden nicht vergeben. ${redeem} Wenn Sie das Treueprogramm wieder buchen, ist alles wie zuvor.`,
    };
  }
  return {
    headline: "Nicht gebucht",
    detail: `Stempel- und Punktekarten für Ihre Gäste, ${price} zusätzlich zum Tarif.`,
  };
}

const LEDGER_REASONS: Record<string, string> = {
  purchase: "Paket gekauft",
  consume: "Online-Reservierung",
  release: "Gutschrift nach Stornierung",
  refund: "Erstattung",
  dispute: "Rückbuchung",
  refund_failed: "Die Erstattung wurde nicht ausgeführt, die Reservierungen sind wieder gutgeschrieben.",
  dispute_ended: "Die Anfechtung der Zahlung ist beendet, die Reservierungen sind wieder gutgeschrieben.",
  admin: "Anpassung durch Platzeo",
};

/** The same for text messages, where it reads differently. */
const SMS_LEDGER_REASONS: Record<string, string> = {
  consume: "SMS",
  release: "Gutschrift, SMS nicht zugestellt",
  refund_failed: "Die Erstattung wurde nicht ausgeführt, die SMS sind wieder gutgeschrieben.",
  dispute_ended: "Die Anfechtung der Zahlung ist beendet, die SMS sind wieder gutgeschrieben.",
};

/**
 * A refund or dispute that meets an empty balance still writes a row with 0:
 * the row is what makes a replay of the same Stripe event harmless. It says
 * why nothing was taken back (S2LV-2).
 */
const SPENT_ALREADY: Record<string, string> = {
  refund: "Erstattung, Guthaben war bereits verbraucht",
  dispute: "Rückbuchung, Guthaben war bereits verbraucht",
};

export function ledgerReasonLabel(reason: string, delta?: number, unit: CreditUnit = "reservation"): string {
  if (delta === 0 && SPENT_ALREADY[reason]) return SPENT_ALREADY[reason];
  return (unit === "sms" ? SMS_LEDGER_REASONS[reason] : undefined) ?? LEDGER_REASONS[reason] ?? reason;
}

/** "+5", "−3", or "0" for a row that changed nothing. */
export function ledgerDeltaText(delta: number): string {
  if (delta === 0) return "0";
  return delta > 0 ? `+${delta}` : `−${Math.abs(delta)}`;
}

const INVOICE_STATUS: Record<InvoicePayload["status"], string> = {
  paid: "Bezahlt",
  open: "Offen",
  void: "Storniert",
  uncollectible: "Nicht einziehbar",
};

export function invoiceStatusLabel(status: InvoicePayload["status"]): string {
  return INVOICE_STATUS[status] ?? status;
}

/** "12,90 €" for an invoice amount; other currencies keep their code. */
export function formatAmount(cents: number, currency: string): string {
  if (currency.toLowerCase() === "eur") {
    return `${(cents / 100).toFixed(2).replace(".", ",")} €`;
  }
  return `${(cents / 100).toFixed(2).replace(".", ",")} ${currency.toUpperCase()}`;
}

// ── The notice in the admin shell ────────────────────────────────────

export interface BillingNotice {
  /** Stable id of the case, for tests. */
  kind:
    | "paused"
    | "over_plan_limit"
    | "past_due"
    | "quota_stopped"
    | "quota_grace"
    | "quota_over"
    | "quota_100"
    | "quota_80"
    | "trial_ending";
  text: string;
  tone: Exclude<Tone, "neutral">;
  /** Show the link to the billing page (holders of `billing.read` only). */
  link: boolean;
  /** The next higher plan, where that is the way out: the link opens it. */
  upgradeTo?: PlanId;
}

/**
 * The one line the admin shows about billing, most urgent case first, or
 * null. People without `billing.read` get the summary payload and learn at
 * most that online booking is closed.
 */
export function billingNotice(
  payload: BillingSummaryPayload | BillingOverviewPayload,
  opts: { now?: Date; restaurantId?: string | null } = {},
): BillingNotice | null {
  const now = opts.now ?? new Date();
  if (payload.exempt) return null;
  const u = payload.usage;

  if (!isOverview(payload)) {
    if (payload.bookingPaused || (u.metered && u.phase === "stopped")) {
      const entry = payload.bookingPaused && !payload.access.staffCreate
        ? " Neue Reservierungen können derzeit nicht eingetragen werden."
        : "";
      return {
        kind: payload.bookingPaused ? "paused" : "quota_stopped",
        text: `Die Online-Reservierung ist derzeit pausiert. Gäste sehen die Telefonnummer des Restaurants.${entry}`,
        tone: "critical",
        link: false,
      };
    }
    return null;
  }

  const o = payload;
  if (o.bookingPaused) {
    const why =
      o.status === "cancelled" || o.pausedReason === "subscription_ended"
        ? "Das Abonnement ist beendet"
        : o.pausedReason === "payment_failed"
          ? "Die Zahlung ist offen"
          : o.pausedReason === "trial_expired"
            ? "Die Testphase ist abgelaufen"
            : "Das Abonnement ruht";
    const entry =
      o.access.staffCreate && o.access.staffCreateUntil
        ? ` Reservierungen von Hand sind noch bis ${formatDate(o.access.staffCreateUntil)} möglich.`
        : !o.access.staffCreate
          ? " Auch von Hand können keine neuen Reservierungen eingetragen werden."
          : "";
    return {
      kind: "paused",
      text: `${why}: Die Online-Reservierung ist pausiert.${entry}`,
      tone: "critical",
      link: true,
    };
  }
  const self = opts.restaurantId ? o.restaurants.find((r) => r.id === opts.restaurantId) : null;
  if (self?.overPlanLimit) {
    return {
      kind: "over_plan_limit",
      text: `Die Online-Reservierung dieses Restaurants ist pausiert: Der Tarif ${o.plan.name} umfasst ${restaurantsPhrase(o.plan.restaurantLimit)}.`,
      tone: "critical",
      link: true,
    };
  }
  if (o.status === "past_due") {
    return {
      kind: "past_due",
      text: `Die letzte Zahlung ist fehlgeschlagen. Bleibt sie offen, wird die Online-Reservierung am ${formatDate(o.pausesAt)} pausiert.`,
      tone: "critical",
      link: true,
    };
  }
  if (u.metered && u.quota != null) {
    const usedUp = quotaUsedUpText(o);
    if (usedUp) {
      const stopped = u.phase === "stopped";
      // Nothing is closed yet, and a reader could not do anything about it.
      if (!stopped && !o.canManage) return null;
      return {
        kind: stopped ? "quota_stopped" : u.phase === "grace" ? "quota_grace" : "quota_over",
        text: usedUp,
        tone: stopped ? "critical" : "warning",
        link: true,
        upgradeTo: o.canManage ? nextPlanUp(PLANS[o.plan.id])?.id : undefined,
      };
    }
    if (u.phase === "pack") {
      return {
        kind: "quota_100",
        text: `Das Monatskontingent ist aufgebraucht. Weitere Online-Reservierungen gehen von Ihrem Paket-Guthaben ab (${o.usage.packCredits} übrig).`,
        tone: "warning",
        link: true,
      };
    }
    if (u.quota > 0 && u.used / u.quota >= QUOTA_WARNING_SHARE) {
      return {
        kind: "quota_80",
        text: `${u.used} von ${u.quota} Online-Reservierungen in diesem Monat sind verbraucht.`,
        tone: "warning",
        link: true,
      };
    }
  }
  if (o.status === "trialing" && o.trialEndsAt) {
    const days = berlinDaysUntil(o.trialEndsAt, now);
    if (days <= Math.max(...TRIAL_REMINDER_DAYS)) {
      return {
        kind: "trial_ending",
        text: `Ihre Testphase endet ${inDaysPhrase(days)} (${formatDate(o.trialEndsAt)}). Ohne Tarif wird die Online-Reservierung danach pausiert.`,
        tone: "warning",
        link: true,
      };
    }
  }
  return null;
}

// ── Answers of the billing routes ────────────────────────────────────

const MESSAGES_BY_CODE: Record<string, string> = {
  subscription_exists:
    "Es besteht bereits ein Abonnement. Den Tarif können Sie hier auf der Seite wechseln.",
  billing_exempt: "Ihr Konto ist kostenlos freigeschaltet. Ein Abonnement ist nicht nötig.",
  no_subscription: "Es besteht kein aktives Abonnement. Bitte wählen Sie zuerst einen Tarif.",
  no_customer: "Es gibt noch kein Zahlungskonto. Bitte wählen Sie zuerst einen Tarif.",
  no_organisation: "Diesem Restaurant ist keine Organisation zugeordnet. Bitte wenden Sie sich an den Support.",
  plan_unlimited: "Ihr Tarif enthält bereits unbegrenzt viele Reservierungen.",
  subscription_cancelling: "Das Abonnement ist gekündigt. Nehmen Sie zuerst die Kündigung zurück.",
  stripe_not_configured:
    "Die Zahlungsabwicklung ist derzeit nicht verfügbar. Bitte versuchen Sie es später erneut.",
  payment_declined:
    "Die Zahlung wurde abgelehnt. Bitte prüfen Sie Ihr Zahlungsmittel. Am Tarif hat sich nichts geändert.",
  stripe_error:
    "Die Zahlungsabwicklung hat die Anfrage nicht angenommen. Bitte versuchen Sie es erneut.",
  invalid_plan: "Dieser Tarif ist unbekannt. Bitte laden Sie die Seite neu.",
  invalid_quantity: "Bitte wählen Sie 1 bis 10 Pakete.",
  invalid_input: "Die Anfrage war unvollständig. Bitte laden Sie die Seite neu.",
  TENANT_LOCKED: "Dieses Restaurant ist gesperrt. Bitte wenden Sie sich an den Platzeo-Support.",
  NO_RESTAURANT: "Es ist kein Restaurant ausgewählt. Bitte öffnen Sie zuerst ein Restaurant.",
  FORBIDDEN:
    "Dafür fehlt Ihnen die Berechtigung. Tarif und Zahlung kann nur die Inhaberin oder der Inhaber ändern.",
  UNAUTHENTICATED: "Sie sind nicht mehr angemeldet. Bitte melden Sie sich erneut an.",
};

/**
 * The German message for a refused billing request. The server's own message
 * is used when it sent one in German; the status covers everything else.
 */
export function billingErrorMessage(status: number, body: unknown): string {
  const b = (body && typeof body === "object" ? body : {}) as { error?: unknown; code?: unknown };
  const code = typeof b.code === "string" ? b.code : "";
  if (code && MESSAGES_BY_CODE[code]) return MESSAGES_BY_CODE[code];
  if (status === 401) return MESSAGES_BY_CODE.UNAUTHENTICATED;
  if (status === 403) return MESSAGES_BY_CODE.FORBIDDEN;
  if (status === 503) return MESSAGES_BY_CODE.stripe_not_configured;
  if (status === 402) return MESSAGES_BY_CODE.payment_declined;
  if (status === 409 && typeof b.error === "string" && b.error) return b.error;
  if (status === 400 && typeof b.error === "string" && b.error && code) return b.error;
  if (status === 429) return "Zu viele Anfragen. Bitte warten Sie einen Moment.";
  return "Die Anfrage konnte nicht verarbeitet werden. Bitte versuchen Sie es erneut.";
}

export const NETWORK_ERROR_MESSAGE =
  "Die Verbindung ist fehlgeschlagen. Bitte prüfen Sie Ihre Internetverbindung und versuchen Sie es erneut.";

export const STRIPE_UNAVAILABLE_NOTE =
  "Die Zahlungsabwicklung ist in dieser Umgebung nicht eingerichtet. Tarifwechsel, Käufe, Kündigung und Rechnungen stehen deshalb gerade nicht zur Verfügung. Bitte wenden Sie sich an den Support.";
