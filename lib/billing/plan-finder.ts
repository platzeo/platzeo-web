/**
 * The plan finder (/tarif-finder): its questions, how the answers become an
 * expected number of online reservations, and which plan that number needs.
 *
 * Every price, quota, restaurant limit and pack size comes from `./plans`,
 * so a change there changes the questions and the advice with it. What lives
 * here are only the assumptions about guests (how many book online, how much
 * busier a busy month is).
 *
 * No imports except `./plans` and `./plan-texts`: the finder is a client
 * component.
 */
import { euro } from "./plan-texts";
import {
  LOYALTY_ADDON,
  PLAN_LIST,
  RESERVATION_PACK,
  VAT_INCLUDED_SHORT,
  type PlanDefinition,
} from "./plans";

// ── Questions ────────────────────────────────────────────────────────

export interface FinderOption {
  /** Value in the address bar; stable, so shared links keep working. */
  id: string;
  label: string;
  /** Short form for the summary on the result screen. */
  short: string;
}

export interface FinderQuestion {
  /** Query parameter name. */
  id: QuestionId;
  title: string;
  hint?: string;
  options: FinderOption[];
}

export type QuestionId = "restaurants" | "woche" | "wege" | "saison" | "treue";

/** The largest number of restaurants any plan allows. */
const MAX_RESTAURANTS = Math.max(...PLAN_LIST.map((p) => p.restaurantLimit));

/** Answer id for "more restaurants than any plan allows". */
export const TOO_MANY_RESTAURANTS = "mehr";

/**
 * Reservations in a normal week, all ways together. `typical` is the number
 * the advice works with: the middle of the band, a little above for the
 * open-ended one.
 */
const WEEK_BANDS = [
  { id: "10", label: "Bis 10", short: "bis 10 Reservierungen pro Woche", typical: 8 },
  { id: "25", label: "10 bis 25", short: "10 bis 25 Reservierungen pro Woche", typical: 18 },
  { id: "50", label: "25 bis 50", short: "25 bis 50 Reservierungen pro Woche", typical: 38 },
  { id: "100", label: "50 bis 100", short: "50 bis 100 Reservierungen pro Woche", typical: 75 },
  { id: "200", label: "100 bis 200", short: "100 bis 200 Reservierungen pro Woche", typical: 150 },
  { id: "mehr", label: "Mehr als 200", short: "mehr als 200 Reservierungen pro Woche", typical: 250 },
] as const;

/**
 * How guests book today, and the share of reservations we expect to come in
 * online once there is a booking page. Phone guests do not all move over.
 */
const CHANNELS = [
  { id: "telefon", label: "Fast nur per Telefon", short: "bisher fast nur Telefon", onlineShare: 0.3 },
  { id: "gemischt", label: "Telefon und online gemischt", short: "Telefon und online gemischt", onlineShare: 0.6 },
  { id: "online", label: "Überwiegend online", short: "überwiegend online", onlineShare: 0.9 },
] as const;

/** Busy months per year and how much busier they are than a normal month. */
const SEASONS = [
  { id: "nein", label: "Nein, recht gleichmäßig", short: "gleichmäßig übers Jahr", busyMonths: 0, factor: 1 },
  { id: "einige", label: "Ja, ein paar Monate im Jahr", short: "ein paar volle Monate", busyMonths: 3, factor: 1.5 },
  { id: "saison", label: "Ja, wir sind ein Saisonbetrieb", short: "Saisonbetrieb", busyMonths: 6, factor: 2 },
] as const;

const restaurantOptions: FinderOption[] = [
  ...Array.from({ length: MAX_RESTAURANTS }, (_, i) => {
    const n = i + 1;
    const label = n === 1 ? "1 Restaurant" : `${n} Restaurants`;
    return { id: String(n), label, short: label };
  }),
  {
    id: TOO_MANY_RESTAURANTS,
    label: `Mehr als ${MAX_RESTAURANTS}`,
    short: `mehr als ${MAX_RESTAURANTS} Restaurants`,
  },
];

export const QUESTIONS: readonly FinderQuestion[] = [
  {
    id: "restaurants",
    title: "Wie viele Restaurants möchten Sie verwalten?",
    options: restaurantOptions,
  },
  {
    id: "woche",
    title: "Wie viele Reservierungen nehmen Sie in einer normalen Woche an?",
    hint: "Alle Wege zusammen, bei mehreren Restaurants die Summe.",
    options: WEEK_BANDS.map(({ id, label, short }) => ({ id, label, short })),
  },
  {
    id: "wege",
    title: "Wie reservieren Ihre Gäste heute?",
    hint: "Zum Kontingent zählen nur Reservierungen, die Gäste selbst online machen. Was Ihr Team am Telefon einträgt, zählt nie.",
    options: CHANNELS.map(({ id, label, short }) => ({ id, label, short })),
  },
  {
    id: "saison",
    title: "Gibt es Monate mit deutlich mehr Betrieb?",
    hint: "Etwa die Terrassensaison oder die Wochen vor Weihnachten.",
    options: SEASONS.map(({ id, label, short }) => ({ id, label, short })),
  },
  {
    id: "treue",
    title: "Möchten Sie Stammgäste mit einer digitalen Stempelkarte belohnen?",
    hint: `Das ${LOYALTY_ADDON.name} mit Apple Wallet und Google Wallet kostet ${euro(LOYALTY_ADDON.priceCents)} im Monat ${VAT_INCLUDED_SHORT} zusätzlich, in jedem Tarif.`,
    options: [
      { id: "ja", label: "Ja", short: `mit ${LOYALTY_ADDON.name}` },
      { id: "nein", label: "Nein, vorerst nicht", short: `ohne ${LOYALTY_ADDON.name}` },
    ],
  },
];

export type FinderAnswers = Partial<Record<QuestionId, string>>;

/** Answers from the address bar; unknown values are dropped. */
export function parseAnswers(get: (key: string) => string | null): FinderAnswers {
  const answers: FinderAnswers = {};
  for (const q of QUESTIONS) {
    const value = get(q.id);
    if (value != null && q.options.some((o) => o.id === value)) answers[q.id] = value;
  }
  return answers;
}

export function isComplete(answers: FinderAnswers): answers is Record<QuestionId, string> {
  return QUESTIONS.every((q) => answers[q.id] != null);
}

// ── From answers to needs ────────────────────────────────────────────

export interface FinderNeeds {
  /** `null`: more than any plan allows. */
  restaurants: number | null;
  /** Online reservations in a normal month, all restaurants together. */
  normalMonth: number;
  /** Online reservations in a busy month (same as normal without busy months). */
  busyMonth: number;
  busyMonths: number;
  loyalty: boolean;
}

/** Weeks per month on average. */
const WEEKS_PER_MONTH = 52 / 12;

export function needsFrom(answers: Record<QuestionId, string>): FinderNeeds {
  const week = WEEK_BANDS.find((b) => b.id === answers.woche) ?? WEEK_BANDS[0];
  const channel = CHANNELS.find((c) => c.id === answers.wege) ?? CHANNELS[0];
  const season = SEASONS.find((s) => s.id === answers.saison) ?? SEASONS[0];
  const normalMonth = Math.round(week.typical * WEEKS_PER_MONTH * channel.onlineShare);
  return {
    restaurants:
      answers.restaurants === TOO_MANY_RESTAURANTS ? null : Number(answers.restaurants),
    normalMonth,
    busyMonth: Math.round(normalMonth * season.factor),
    busyMonths: season.busyMonths,
    loyalty: answers.treue === "ja",
  };
}

// ── From needs to a plan ─────────────────────────────────────────────

export interface PlanOption {
  plan: PlanDefinition;
  /** Packs needed on top of the quota in a normal and in a busy month. */
  packsNormalMonth: number;
  packsBusyMonth: number;
  packsPerYear: number;
  /** Plan, packs and add-on in a normal month. */
  normalMonthCents: number;
  /** Everything over twelve months. */
  yearCents: number;
}

export interface Recommendation {
  needs: FinderNeeds;
  /** `null` when no plan allows that many restaurants. */
  best: PlanOption | null;
  /**
   * The cheapest plan by reservations alone, when the number of restaurants
   * rules it out; the result then says why the advice is a bigger plan.
   */
  ruledOutByRestaurants: PlanDefinition | null;
}

function packsFor(reservations: number, quota: number | null): number {
  if (quota == null) return 0;
  return Math.ceil(Math.max(0, reservations - quota) / RESERVATION_PACK.size);
}

export function priceOption(plan: PlanDefinition, needs: FinderNeeds): PlanOption {
  const packsNormalMonth = packsFor(needs.normalMonth, plan.reservationQuota);
  const packsBusyMonth = packsFor(needs.busyMonth, plan.reservationQuota);
  const packsPerYear =
    packsNormalMonth * (12 - needs.busyMonths) + packsBusyMonth * needs.busyMonths;
  const addon = needs.loyalty ? LOYALTY_ADDON.priceCents : 0;
  return {
    plan,
    packsNormalMonth,
    packsBusyMonth,
    packsPerYear,
    normalMonthCents: plan.priceCents + packsNormalMonth * RESERVATION_PACK.priceCents + addon,
    yearCents: (plan.priceCents + addon) * 12 + packsPerYear * RESERVATION_PACK.priceCents,
  };
}

/**
 * Cheapest over a year wins. On a tie, the plan that needs fewer packs
 * (nothing to buy by hand), then the smaller plan.
 */
function cheapest(options: PlanOption[]): PlanOption | null {
  return (
    [...options].sort(
      (a, b) =>
        a.yearCents - b.yearCents ||
        a.packsPerYear - b.packsPerYear ||
        a.plan.rank - b.plan.rank,
    )[0] ?? null
  );
}

export function recommend(needs: FinderNeeds): Recommendation {
  const all = PLAN_LIST.map((plan) => priceOption(plan, needs));
  const fitting =
    needs.restaurants == null
      ? []
      : all.filter((o) => o.plan.restaurantLimit >= (needs.restaurants as number));
  const best = cheapest(fitting);
  const byVolume = cheapest(all);
  return {
    needs,
    best,
    ruledOutByRestaurants:
      best && byVolume && byVolume.plan.id !== best.plan.id ? byVolume.plan : null,
  };
}

// ── Wording ──────────────────────────────────────────────────────────

/** The sentences under the plan name on the result screen. Short: they share a phone screen with the price and the button. */
export function explain({ needs, best, ruledOutByRestaurants }: Recommendation): string[] {
  if (!best) return [];
  const { plan } = best;
  const lines: string[] = [];

  lines.push(
    needs.busyMonths > 0 && needs.busyMonth > needs.normalMonth
      ? `Rund ${needs.normalMonth} Online-Reservierungen im Monat, in vollen Monaten rund ${needs.busyMonth}.`
      : `Rund ${needs.normalMonth} Online-Reservierungen im Monat.`,
  );

  if (ruledOutByRestaurants) {
    const n = needs.restaurants ?? 0;
    lines.push(`Für ${n === 1 ? "1 Restaurant" : `${n} Restaurants`} brauchen Sie mindestens ${plan.name}.`);
  } else if (plan.reservationQuota == null) {
    lines.push(`${plan.name} hat kein Kontingent.`);
  } else {
    lines.push(`${plan.name} enthält ${plan.reservationQuota} im Monat.`);
  }

  const size = RESERVATION_PACK.size;
  const price = euro(RESERVATION_PACK.priceCents);
  const bigger = PLAN_LIST.some((p) => p.rank > plan.rank);
  if (best.packsNormalMonth > 0) {
    const n = best.packsNormalMonth;
    lines.push(
      (n === 1
        ? `Dazu kaufen Sie jeden Monat 1 Paket mit ${size} Reservierungen für ${price} ${VAT_INCLUDED_SHORT}`
        : `Dazu kaufen Sie jeden Monat ${n} Pakete mit je ${size} Reservierungen für je ${price} ${VAT_INCLUDED_SHORT}`) +
        (bigger ? ", günstiger als der nächste Tarif." : "."),
    );
  } else if (best.packsBusyMonth > 0) {
    const n = best.packsBusyMonth;
    lines.push(
      n === 1
        ? `In vollen Monaten kaufen Sie 1 Paket mit ${size} Reservierungen für ${price} ${VAT_INCLUDED_SHORT} dazu.`
        : `In vollen Monaten kaufen Sie ${n} Pakete mit je ${size} Reservierungen für je ${price} ${VAT_INCLUDED_SHORT} dazu.`,
    );
  }
  return lines;
}
