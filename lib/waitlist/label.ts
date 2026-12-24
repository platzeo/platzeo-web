import type { waitlistEntries } from "@/lib/db/schema";
import { shortDate } from "@/lib/events/diff";

/**
 * What the activity log says of an entry: day, time and party. Never the
 * name, because the log is kept for a year and the entry goes with its day.
 */
export function entryLabel(entry: Pick<typeof waitlistEntries.$inferSelect, "date" | "timeFrom" | "timeTo" | "partySize">): string {
  const from = entry.timeFrom.slice(0, 5);
  const to = entry.timeTo.slice(0, 5);
  return `${shortDate(entry.date)} ${from === to ? from : `${from} bis ${to}`} Uhr, ${entry.partySize} Pers.`;
}
