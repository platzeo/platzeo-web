/** What a mail says about the series a visit belongs to. */
import type { SeriesNote } from "@/lib/events/mail/guest-queue";
import type { EmailLang } from "./templates";

const day = (date: string, lang: EmailLang) =>
  new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "de-DE", {
    day: "numeric",
    month: lang === "en" ? "short" : "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));

export function seriesLine(note: SeriesNote, lang: EmailLang): string {
  const en = lang === "en";
  if (note.kind === "changed") return en ? "This also applies to all following dates." : "Das gilt auch für alle folgenden Termine.";
  if (note.kind === "cancelled") {
    return en ? "All following dates are cancelled too." : "Auch alle folgenden Termine sind storniert.";
  }
  const every = en
    ? note.intervalWeeks === 1 ? "every week" : `every ${note.intervalWeeks} weeks`
    : note.intervalWeeks === 1 ? "jede Woche" : `alle ${note.intervalWeeks} Wochen`;
  const until = note.until ? (en ? ` until ${day(note.until, lang)}` : ` bis ${day(note.until, lang)}`) : "";
  const closed = note.closed.map((date) => day(date, lang)).join(", ");
  return en
    ? `Your reservation repeats ${every}${until}.${closed ? ` We are closed on: ${closed}.` : ""}`
    : `Ihre Reservierung wiederholt sich ${every}${until}.${closed ? ` Geschlossen haben wir am: ${closed}.` : ""}`;
}
