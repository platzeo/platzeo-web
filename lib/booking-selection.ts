// Whether the day of a slot from the embed's address (date=…, WP-S5) is one
// the booking form may offer at all: not before the restaurant's today and
// not past its booking window. The form checks this before its first
// request, so it never asks /slots for a day it is about to drop (S3CF-02).
//
// No database, no React: the client form and tests import it.

import { addDaysStr, todayStr } from "@/lib/dates";

export function selectionDayInWindow(
  date: string,
  maxAdvanceDays: number | null | undefined,
  today: string = todayStr(),
): boolean {
  if (date < today) return false;
  if (typeof maxAdvanceDays === "number" && maxAdvanceDays > 0 && date > addDaysStr(today, maxAdvanceDays)) {
    return false;
  }
  return true;
}
