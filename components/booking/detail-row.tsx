import type { ReactNode } from "react";

/**
 * One line of a `<dl>`: what it is on the left, the value on the right. Both
 * sides wrap, also inside a word. The label keeps its own width up to 45 %:
 * next to a long address "E-Mail" broke into single letters (S2FP-1).
 */
export function DetailRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 text-sm">
      <dt className="flex-shrink-0 max-w-[45%] text-[var(--color-on-surface-variant)] [overflow-wrap:anywhere]">{label}</dt>
      <dd className="min-w-0 text-right font-medium text-[var(--color-on-surface)] whitespace-pre-line [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
}
