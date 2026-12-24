/** The mail that asks for a review: when it goes out and what its address may be. No imports from the server. */
import { addDaysStr, dateStrInTz, zonedDateTime } from "@/lib/dates";

export const REVIEW_SEND_AT = {
  same_day: "Drei Stunden nach dem Besuch",
  next_day: "Am nächsten Tag um 11 Uhr",
  two_days: "Zwei Tage danach um 11 Uhr",
} as const;
export type ReviewSendAt = keyof typeof REVIEW_SEND_AT;
export const isReviewSendAt = (value: unknown): value is ReviewSendAt =>
  typeof value === "string" && Object.hasOwn(REVIEW_SEND_AT, value);

/**
 * The notice about this mail in the booking form (components/booking/
 * privacy-note.tsx). The form sends which one it showed and the booking
 * keeps it; a mail like this needs it in Germany (UWG § 7 Abs. 3). New
 * wording that says something else gets a new name, and stays accepted here.
 */
export const REVIEW_NOTICE = "2026-12";
export const REVIEW_NOTICES: readonly string[] = [REVIEW_NOTICE];

/** A guest is asked once in this many days, however often they come. */
export const REVIEW_EVERY_DAYS = 90;
export const REVIEW_URL_MAX = 500;

export type ReviewSettings = { enabled: boolean; url: string; sendAt: ReviewSendAt };

/** When the mail about a visit is due. Nobody is written to between 21 and 9 o'clock. */
export function reviewDueAt(visit: { startsAt: Date; durationMinutes: number }, sendAt: ReviewSendAt): Date {
  const end = new Date(visit.startsAt.getTime() + visit.durationMinutes * 60_000);
  if (sendAt !== "same_day") {
    // Counted from the start: a dinner that ends after midnight was that evening.
    return zonedDateTime(addDaysStr(dateStrInTz(visit.startsAt), sendAt === "next_day" ? 1 : 2), "11:00");
  }
  const due = new Date(end.getTime() + 3 * 3_600_000);
  const day = dateStrInTz(due);
  const morning = zonedDateTime(day, "09:00");
  if (due < morning) return morning;
  return due >= zonedDateTime(day, "21:00") ? zonedDateTime(addDaysStr(day, 1), "09:00") : due;
}

/** The address as it is stored, or null when it is none a guest can be sent to. */
export function reviewUrl(value: string): string | null {
  const text = value.trim();
  if (text.length > REVIEW_URL_MAX) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
    const usable = url.protocol === "https:" && url.hostname.includes(".") && !url.username && !url.password;
    return usable && url.href.length <= REVIEW_URL_MAX ? url.href : null;
  } catch {
    return null;
  }
}
