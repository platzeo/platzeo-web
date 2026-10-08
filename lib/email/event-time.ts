/**
 * The time of an event as every mail about it shows it: "19:00" or, with an
 * end, "19:00–22:00" (AC-224, S2CB-02). In the restaurant's zone.
 */
import { timeStrInTz } from "@/lib/dates";

export function eventTimeRange(startsAt: Date, endsAt?: Date | null): string {
  const start = timeStrInTz(startsAt);
  // The end only as a time of day: an event that ends more than a day
  // later would read as shorter than it is.
  const withEnd =
    !!endsAt && endsAt > startsAt && endsAt.getTime() - startsAt.getTime() < 24 * 3_600_000;
  return withEnd ? `${start}–${timeStrInTz(endsAt)}` : start;
}
