/**
 * What a restaurant still needs before guests can book online: opening
 * hours, at least one table, and the booking page switched on. The same
 * three things for a restaurant that was just added to an organisation
 * (it starts in status "setup" with the booking page off, decision B19) and
 * for one that just signed up.
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurants, shifts, tables } from "@/lib/db/schema";

export type SetupState = {
  /** Lifecycle status of the restaurant row. */
  status: string;
  slug: string;
  /** At least one active shift on some day of the week. */
  hasHours: boolean;
  /** At least one table. */
  hasTables: boolean;
  bookingPageActive: boolean;
  /** Nothing left to do: the guide is not shown. */
  complete: boolean;
  /** What the first-steps guide lists; null when it is not shown. */
  steps: Array<{ id: SetupStep; done: boolean }> | null;
};

export type SetupStep = "hours" | "tables" | "bookingPage";

/** The steps still open, in the order they are worked through. Pure. */
export function openSetupSteps(
  state: Pick<SetupState, "hasHours" | "hasTables" | "bookingPageActive">,
): SetupStep[] {
  const open: SetupStep[] = [];
  if (!state.hasHours) open.push("hours");
  if (!state.hasTables) open.push("tables");
  if (!state.bookingPageActive) open.push("bookingPage");
  return open;
}

/**
 * The steps the first-steps guide lists, or null when there is nothing to
 * show. A restaurant in setup has three steps. Any other restaurant is only
 * reminded of hours and tables: its booking page may be off on purpose
 * (a seasonal break), and that is not something to nag about. Pure.
 */
export function guideSteps(
  state: Pick<SetupState, "status" | "hasHours" | "hasTables" | "bookingPageActive">,
): Array<{ id: SetupStep; done: boolean }> | null {
  const steps: Array<{ id: SetupStep; done: boolean }> = [
    { id: "hours", done: state.hasHours },
    { id: "tables", done: state.hasTables },
  ];
  if (state.status === "setup") steps.push({ id: "bookingPage", done: state.bookingPageActive });
  return steps.some((step) => !step.done) ? steps : null;
}

/** null when the restaurant does not exist. */
export async function loadSetupState(restaurantId: string): Promise<SetupState | null> {
  const [row] = await db
    .select({
      status: restaurants.status,
      slug: restaurants.slug,
      bookingPageActive: restaurants.bookingPageActive,
      // The outer table is written out: in a select from one table Drizzle
      // drops the table name of every column in such a fragment, and
      // "restaurant_id = id" would then compare two columns of the inner table.
      hasHours: sql<boolean>`exists (
        select 1 from ${shifts}
        where ${shifts.restaurantId} = "restaurants"."id" and ${shifts.isActive}
      )`,
      hasTables: sql<boolean>`exists (
        select 1 from ${tables} where ${tables.restaurantId} = "restaurants"."id"
      )`,
    })
    .from(restaurants)
    .where(and(eq(restaurants.id, restaurantId)))
    .limit(1);
  if (!row) return null;
  const steps = guideSteps(row);
  return { ...row, complete: steps === null, steps };
}
