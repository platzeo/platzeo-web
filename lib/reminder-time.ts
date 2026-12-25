/** When guests are reminded of their visit. No imports from the server. */
import { addDaysStr, dateStrInTz, zonedDateTime } from "@/lib/dates";

export const REMINDER_SEND_AT = {
  day_before: "Einen Tag vorher",
  two_days: "Zwei Tage vorher",
  morning: "Am Morgen des Besuchs, um 9 Uhr",
} as const;
export type ReminderSendAt = keyof typeof REMINDER_SEND_AT;
export const REMINDER_SEND_AT_KEYS = Object.keys(REMINDER_SEND_AT) as [ReminderSendAt, ...ReminderSendAt[]];

type Visit = { date: string; time: string };

/**
 * At the time of the visit one or two days before, or at 9 on its day. A
 * visit before 11 is too early for that: its guest hears the day before.
 */
export function reminderDueAt({ date, time }: Visit, sendAt: ReminderSendAt): Date {
  const clock = time.slice(0, 5);
  if (sendAt === "morning" && clock >= "11:00") return zonedDateTime(date, "09:00");
  return zonedDateTime(addDaysStr(date, sendAt === "two_days" ? -2 : -1), clock);
}

/** How a mail or a text names the day of the visit. */
export type VisitDay = "today" | "tomorrow" | "in_two_days";

export function visitDay(date: string, now: Date): VisitDay {
  const today = dateStrInTz(now);
  return date <= today ? "today" : date === addDaysStr(today, 2) ? "in_two_days" : "tomorrow";
}

export const VISIT_DAY: Record<"de" | "en", Record<VisitDay, string>> = {
  de: { today: "heute", tomorrow: "morgen", in_two_days: "übermorgen" },
  en: { today: "today", tomorrow: "tomorrow", in_two_days: "in two days" },
};
