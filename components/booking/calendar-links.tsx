import type { BookingLang } from "@/lib/booking-errors";
import { guestTexts } from "./guest-texts";

/** "In den Kalender: Google, Outlook, Apple". The last one opens the file. */
export function CalendarLinks({ links, file, lang }: { links: { google: string; outlook: string }; file: string; lang: BookingLang }) {
  const link = "inline-flex items-center pointer-coarse:min-h-11 font-medium text-[var(--color-primary-text)] hover:underline";
  return (
    <p className="flex flex-wrap items-center justify-center gap-x-4 text-sm text-[var(--color-on-surface-variant)]">
      <span>{guestTexts(lang).calendar}</span>
      <a href={links.google} target="_blank" rel="noopener noreferrer" className={link}>Google</a>
      <a href={links.outlook} target="_blank" rel="noopener noreferrer" className={link}>Outlook</a>
      <a href={file} className={link}>Apple</a>
    </p>
  );
}
