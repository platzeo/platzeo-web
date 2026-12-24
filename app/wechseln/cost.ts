/** What a month costs, from what somebody types into the calculator. Pure. */
import { PLAN_LIST, type PlanDefinition } from "@/lib/billing/plans";
import { parseNumberInput } from "@/lib/number-input";

/** `decimals`: digits after the comma; none for a whole number. */
export const COST_FIELDS = [
  { id: "reservations", label: "Online-Reservierungen im Monat", example: "120", decimals: 0 },
  { id: "guests", label: "Gäste je Reservierung", example: "2,5", decimals: 2 },
  { id: "fee", label: "Gebühr je Gast in Euro", example: "0", decimals: 2 },
  { id: "base", label: "Grundgebühr im Monat in Euro", example: "0", decimals: 2 },
] as const;

export type CostField = (typeof COST_FIELDS)[number]["id"];

/** The first plan whose quota covers the month. */
const planFor = (reservations: number): PlanDefinition =>
  PLAN_LIST.find((plan) => plan.reservationQuota === null || reservations <= plan.reservationQuota) ??
  PLAN_LIST[PLAN_LIST.length - 1];

/**
 * `today` and `plan` are null as long as something is missing for them. A
 * field that cannot be read is no zero: it has a sentence in `problems`.
 */
export function monthlyCost(typed: Record<CostField, string>): {
  problems: Partial<Record<CostField, string>>;
  todayCents: number | null;
  plan: PlanDefinition | null;
} {
  const problems: Partial<Record<CostField, string>> = {};
  const values: Partial<Record<CostField, number>> = {};
  for (const { id, decimals } of COST_FIELDS) {
    const parsed = parseNumberInput(typed[id], { decimals, max: 1_000_000 });
    if (!parsed.ok) problems[id] = parsed.message;
    else if (parsed.value !== null) values[id] = parsed.value;
  }
  const { reservations, guests, fee = 0, base = 0 } = values;
  const readable = !problems.guests && !problems.fee && !problems.base;
  const complete = reservations !== undefined && (fee === 0 || guests !== undefined) && (fee > 0 || base > 0);
  return {
    problems,
    todayCents: readable && complete ? Math.round((base + reservations * (guests ?? 0) * fee) * 100) : null,
    plan: reservations !== undefined ? planFor(reservations) : null,
  };
}
