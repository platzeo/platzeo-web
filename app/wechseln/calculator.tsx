"use client";

import { useState } from "react";
import { euro } from "@/lib/billing/plan-texts";
import { COST_FIELDS, monthlyCost, type CostField } from "./cost";

/** What a month costs today and here, with the restaurant's own numbers. Nothing is sent anywhere. */
export function Calculator() {
  const [values, setValues] = useState<Record<CostField, string>>({ reservations: "", guests: "", fee: "", base: "" });
  // A number is not wrong while it is being typed.
  const [typing, setTyping] = useState<CostField | null>(null);
  const { problems, todayCents, plan } = monthlyCost(values);

  return (
    <div className="flex flex-col gap-10">
      <div className="grid grid-cols-1 gap-x-8 gap-y-6 sm:grid-cols-2">
        {COST_FIELDS.map(({ id, label, example, decimals }) => {
          const problem = typing === id ? undefined : problems[id];
          return (
            <div key={id} className="flex flex-col text-base text-[var(--color-on-surface)]">
              <label htmlFor={`cost-${id}`} className="font-medium">
                {label}
              </label>
              <input
                id={`cost-${id}`}
                type="text"
                inputMode={decimals > 0 ? "decimal" : "numeric"}
                autoComplete="off"
                value={values[id]}
                placeholder={example}
                aria-invalid={problem ? true : undefined}
                aria-describedby={problem ? `cost-${id}-problem` : undefined}
                onFocus={() => setTyping(id)}
                onBlur={() => setTyping(null)}
                onChange={(e) => setValues({ ...values, [id]: e.target.value })}
                className="input-underline min-h-12 w-full bg-transparent text-lg font-medium placeholder:font-normal placeholder:text-[var(--color-outline)]"
              />
              {problem && (
                <p id={`cost-${id}-problem`} role="alert" className="mt-1 text-[var(--color-error)]">
                  {problem}
                </p>
              )}
            </div>
          );
        })}
      </div>
      <dl aria-live="polite" className="grid grid-cols-1 gap-x-8 gap-y-6 sm:grid-cols-2">
        <Result label="Bisher im Monat" value={todayCents !== null ? euro(todayCents) : null} missing="Dafür fehlen noch Angaben." />
        <Result label={plan ? `platzeo, Tarif ${plan.name}` : "platzeo"} value={plan ? euro(plan.priceCents) : null} missing="Dafür fehlt die Zahl der Reservierungen." />
      </dl>
    </div>
  );
}

/** The room of the number is kept: nothing moves while somebody types. */
function Result({ label, value, missing }: { label: string; value: string | null; missing: string }) {
  return (
    <div>
      <dt className="text-lg">{label}</dt>
      <dd className="min-h-[1.25em] text-[clamp(2.25rem,4vw,3.25rem)] font-extrabold leading-tight tracking-[-0.03em] tabular-nums text-[var(--color-on-surface)]">
        {value ?? <span className="block text-base font-normal leading-normal tracking-normal text-[var(--color-on-surface-variant)]">{missing}</span>}
      </dd>
    </div>
  );
}
