/** What a mail says about the series a visit belongs to, and which dates it does not hold for. */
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
  const days = (dates: string[]) => dates.map((date) => day(date, lang)).join(", ");
  const without =
    note.closed.length === 0
      ? ""
      : en
        ? ` There is no reservation on these days, because we are closed then: ${days(note.closed)}.`
        : ` An diesen Tagen findet sie nicht statt, weil wir dann geschlossen haben: ${days(note.closed)}.`;

  if (note.kind === "created") {
    const every = en
      ? note.intervalWeeks === 1 ? "every week" : `every ${note.intervalWeeks} weeks`
      : note.intervalWeeks === 1 ? "jede Woche" : `alle ${note.intervalWeeks} Wochen`;
    const until = note.until ? (en ? ` until ${day(note.until, lang)}` : ` bis ${day(note.until, lang)}`) : "";
    return `${en ? "Your reservation repeats" : "Ihre Reservierung wiederholt sich"} ${every}${until}.${without}`;
  }

  const kept = note.kept.length > 0;
  if (note.kind === "cancelled") {
    const all = en ? "All following dates are cancelled too" : "Auch die folgenden Termine sind storniert";
    return kept ? `${all}, ${en ? "except" : "außer"}: ${days(note.kept)}.` : `${all}.`;
  }
  const all = en ? "This also applies to the following dates" : "Das gilt auch für die folgenden Termine";
  const unchanged = en ? `. These stay as agreed: ${days(note.kept)}.` : `. Diese bleiben wie vereinbart: ${days(note.kept)}.`;
  return `${all}${kept ? unchanged : "."}${without}`;
}
