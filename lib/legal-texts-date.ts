/**
 * The "Stand" date of Platzeo's own legal texts (/agb, /datenschutz).
 *
 * The owner's rule (BU-005, M-026, 2026-10-12): the date is the day the
 * changed texts go live. Set it to the deploy day in the same commit that
 * ships a change to any of these pages (web/DEPLOY.md says so).
 *
 * No imports: any page may use this file.
 */
export const LEGAL_TEXTS_DATE = "2026-12-25";

const MONTHS = [
  "Januar",
  "Februar",
  "März",
  "April",
  "Mai",
  "Juni",
  "Juli",
  "August",
  "September",
  "Oktober",
  "November",
  "Dezember",
];

/** "12. Oktober 2026" for an ISO date; independent of the server's time zone. */
export function legalDateLabel(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) throw new Error(`Not an ISO date: ${iso}`);
  const [, year, month, day] = match;
  return `${Number(day)}. ${MONTHS[Number(month) - 1]} ${year}`;
}

export const LEGAL_TEXTS_DATE_LABEL = legalDateLabel(LEGAL_TEXTS_DATE);
