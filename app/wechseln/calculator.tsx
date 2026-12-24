"use client";

import { useState } from "react";
import { PLAN_LIST, type PlanDefinition } from "@/lib/billing/plans";
import { euro } from "@/lib/billing/plan-texts";

const FIELDS = [
  { id: "reservations", label: "Online-Reservierungen im Monat", example: "120" },
  { id: "guests", label: "Gäste je Reservierung", example: "2,5" },
  { id: "fee", label: "Gebühr je Gast in Euro", example: "0" },
  { id: "base", label: "Grundgebühr im Monat in Euro", example: "0" },
] as const;

type Values = Record<(typeof FIELDS)[number]["id"], string>;

/** "1.250,50" and "2.5" as people type them; null for anything else. */
function amount(text: string): number | null {
  const plain = text.trim().replace(/\s|€/g, "");
  const value = Number(plain.includes(",") ? plain.replace(/\./g, "").replace(",", ".") : plain);
  return plain !== "" && Number.isFinite(value) && value >= 0 ? value : null;
}

/** The first plan whose quota covers the month. */
const planFor = (reservations: number): PlanDefinition =>
  PLAN_LIST.find((plan) => plan.reservationQuota === null || reservations <= plan.reservationQuota) ?? PLAN_LIST[PLAN_LIST.length - 1];

/** What a month costs today and here, with the restaurant's own numbers. Nothing is sent anywhere. */
export function Calculator() {
  const [values, setValues] = useState<Values>({ reservations: "", guests: "", fee: "", base: "" });
  const reservations = amount(values.reservations);
  const guests = amount(values.guests);
  const fee = amount(values.fee) ?? 0;
  const base = amount(values.base) ?? 0;
  const known = reservations !== null && (fee === 0 || guests !== null) && (fee > 0 || base > 0);
  const today = known ? Math.round((base + reservations * (guests ?? 0) * fee) * 100) : null;
  const plan = reservations !== null ? planFor(reservations) : null;

  return (
    <div className="flex flex-col gap-10">
      <div className="grid grid-cols-1 gap-x-8 gap-y-6 sm:grid-cols-2">
        {FIELDS.map(({ id, label, example }) => (
          <label key={id} className="flex flex-col text-base font-medium text-[var(--color-on-surface)]">
            {label}
            <input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={values[id]}
              placeholder={example}
              onChange={(e) => setValues({ ...values, [id]: e.target.value })}
              className="input-underline min-h-12 w-full bg-transparent text-lg font-medium text-[var(--color-on-surface)] placeholder:font-normal placeholder:text-[var(--color-outline)]"
            />
          </label>
        ))}
      </div>
      <dl aria-live="polite" className="grid grid-cols-1 gap-x-8 gap-y-6 sm:grid-cols-2">
        <Result label="Bisher im Monat" value={today !== null ? euro(today) : "–"} />
        <Result label={plan ? `platzeo, Tarif ${plan.name}` : "platzeo"} value={plan ? euro(plan.priceCents) : "–"} />
      </dl>
    </div>
  );
}

function Result({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-lg">{label}</dt>
      <dd className="text-[clamp(2.25rem,4vw,3.25rem)] font-extrabold leading-tight tracking-[-0.03em] tabular-nums text-[var(--color-on-surface)]">
        {value}
      </dd>
    </div>
  );
}
