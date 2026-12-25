/** How a reservation that repeats is worded in the admin. */
import { germanDate, germanDayMonth } from "@/components/admin/reservation-format";
import type { SeriesOutcome } from "@/lib/series";

export const REPEAT_OPTIONS = [
  { value: "", label: "Nie" },
  { value: "1", label: "Jede Woche" },
  { value: "2", label: "Alle 2 Wochen" },
  { value: "4", label: "Alle 4 Wochen" },
];

export function repeatLabel(series: { intervalWeeks: number; until: string | null }): string {
  const every = REPEAT_OPTIONS.find((o) => o.value === String(series.intervalWeeks))?.label ?? "";
  return series.until ? `${every} bis ${germanDate(series.until)}` : every;
}

/** What did not go as asked: closed days, dates without a table or with another one. */
export function outcomeText(outcome: SeriesOutcome): string {
  const days = (dates: string[]) => dates.map(germanDayMonth).join(", ");
  return [
    outcome.closed.length ? `Nicht geöffnet, entfällt: ${days(outcome.closed)}` : "",
    outcome.withoutTable.length ? `Ohne Tisch: ${days(outcome.withoutTable)}` : "",
    outcome.otherTable.length
      ? `Anderer Tisch: ${outcome.otherTable.map((o) => `${germanDayMonth(o.date)} (${o.table})`).join(", ")}`
      : "",
    outcome.kept.length ? `Einzeln geändert, bleibt: ${days(outcome.kept)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
