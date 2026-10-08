import { eq } from "drizzle-orm";
import { db, type Database } from "@/lib/db";
import { resourceOpeningHours } from "@/lib/db/schema";
import { resourceOpeningHoursUpdateSchema } from "@/lib/validations";
import { validationError } from "@/lib/api-errors";
import { normaliseOpeningHours, openingHoursProblems, storedClock } from "@/lib/resource-slots";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

export type HoursInput = { dayOfWeek: number; startTime: string; endTime: string; isActive: boolean };

/**
 * The opening hours of a request, or the 400 to send. `rowErrors` names the
 * rows that cannot be saved by their index in the request, so the form can
 * put each message at its row; `errors.hours` is the first of them.
 */
export function parseHours(input: unknown): HoursInput[] | Response {
  const parsed = resourceOpeningHoursUpdateSchema.safeParse({ hours: input });
  if (!parsed.success) {
    const rowErrors: Record<number, string> = {};
    for (const issue of parsed.error.issues) {
      const index = issue.path[1];
      if (typeof index === "number" && !rowErrors[index]) {
        rowErrors[index] = /^(Too|Invalid|Expected|Unrecognized)/.test(issue.message)
          ? "Bitte Wochentag und Uhrzeiten prüfen."
          : issue.message;
      }
    }
    const first = Object.values(rowErrors)[0];
    return first
      ? validationError({ hours: first }, { rowErrors })
      : validationError(parsed.error);
  }
  const rowErrors = openingHoursProblems(parsed.data.hours);
  const first = Object.values(rowErrors)[0];
  if (first) return validationError({ hours: first }, { rowErrors });
  return normaliseOpeningHours(parsed.data.hours).map((h) => ({ ...h, isActive: h.isActive ?? true }));
}

/** Replaces the hours of an activity. Call it inside a transaction. */
export async function replaceHours(tx: Tx, resourceId: string, hours: readonly HoursInput[]): Promise<void> {
  await tx.delete(resourceOpeningHours).where(eq(resourceOpeningHours.resourceId, resourceId));
  if (hours.length > 0) {
    await tx.insert(resourceOpeningHours).values(hours.map((h) => ({ resourceId, ...h })));
  }
}

/** The stored hours of an activity, times without seconds ("17:00", "25:00"). */
export async function loadHours(resourceId: string, conn: Database | Tx = db) {
  const rows = await conn
    .select()
    .from(resourceOpeningHours)
    .where(eq(resourceOpeningHours.resourceId, resourceId))
    .orderBy(resourceOpeningHours.dayOfWeek, resourceOpeningHours.startTime);
  return rows.map((r) => ({ ...r, startTime: storedClock(r.startTime), endTime: storedClock(r.endTime) }));
}
