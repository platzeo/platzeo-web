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
import { hasImprint } from "@/lib/legal/impressum";

export type SetupState = {
  /** Lifecycle status of the restaurant row. */
  status: string;
  slug: string;
  /** At least one active shift on some day of the week. */
  hasHours: boolean;
  /** At least one table. */
  hasTables: boolean;
  /**
   * A phone number or an e-mail address of the restaurant is entered in the
   * profile. Not a step and never a condition for going live: the guide only
   * mentions it, because a new restaurant starts without either (the address
   * typed at sign-up is a login, not the restaurant's contact address).
   */
  hasContact: boolean;
  /**
   * The links to the restaurant's own Impressum and Datenschutzerklärung,
   * shown on its booking page. Like `hasContact` not a step and never a
   * condition for going live (decision of 2026-10-08: no booking is blocked
   * over a missing link); the guide asks for them once.
   */
  hasImprintLink: boolean;
  hasPrivacyLink: boolean;
  /**
   * Guests can open an Impressum: the restaurant's own link, or the one
   * Platzeo generates once its facts are complete (M-015). Going live needs
   * it (owner's decision of 2026-10-12); a restaurant that is live without
   * one stays live and the admin asks for it.
   */
  hasImprint: boolean;
  bookingPageActive: boolean;
  /** Nothing left to do: the guide is not shown. */
  complete: boolean;
  /** What the first-steps guide lists; null when it is not shown. */
  steps: Array<{ id: SetupStep; done: boolean }> | null;
};

export type SetupStep = "hours" | "tables" | "imprint" | "bookingPage";

/**
 * How every restaurant starts, whichever way it comes into being (signup,
 * added by an organisation owner, created by the platform): in setup with
 * the booking page off. It goes live through one step only, `goLiveColumns`
 * after `goLiveProblem` said nothing is missing.
 */
export const NEW_RESTAURANT = { status: "setup", bookingPageActive: false, phoneRequired: true } as const;

/**
 * Is the booking page switched on, as guests experience it? A restaurant in
 * setup is never online, whatever the column says: older rows the platform
 * created carry `booking_page_active = true` from the column default. Every
 * screen that shows the switch reads it through here, so the admin never
 * says "on" while guests see the closed panel. Pure.
 */
export function bookingPageOn(restaurant: {
  status: string;
  bookingPageActive: boolean | null;
}): boolean {
  return restaurant.status !== "setup" && restaurant.bookingPageActive !== false;
}

/**
 * The columns that change when a restaurant goes live: the page is on, and
 * a restaurant that was being set up is in operation. Used by the last step
 * of the first-steps guide and by the switch in the booking-page editor.
 * Call it only after `goLiveProblem` returned null. Pure.
 */
export function goLiveColumns(status: string): { bookingPageActive: true; status?: "active" } {
  return status === "setup" ? { bookingPageActive: true, status: "active" } : { bookingPageActive: true };
}

/**
 * The status a restaurant gets back when a platform lock is lifted: the one
 * it had before the lock. A restaurant that was still being set up returns
 * to setup, so it goes live through the guide like any other. Without a
 * known earlier status the facts decide: without opening hours or a table
 * it cannot have been in operation. Pure.
 */
export function statusAfterUnlock(
  before: string | null | undefined,
  state: Pick<SetupState, "hasHours" | "hasTables">,
): "active" | "trial" | "setup" {
  if (before === "active" || before === "trial" || before === "setup") return before;
  // Hours and tables only: a lifted lock never waits for an Impressum.
  return goLiveProblem({ hasHours: state.hasHours, hasTables: state.hasTables }) ? "setup" : "active";
}

/** The steps still open, in the order they are worked through. Pure. */
export function openSetupSteps(
  state: Pick<SetupState, "hasHours" | "hasTables" | "bookingPageActive"> & { hasImprint?: boolean },
): SetupStep[] {
  const open: SetupStep[] = [];
  if (!state.hasHours) open.push("hours");
  if (!state.hasTables) open.push("tables");
  if (state.hasImprint === false) open.push("imprint");
  if (!state.bookingPageActive) open.push("bookingPage");
  return open;
}

/**
 * The steps the first-steps guide lists, or null when there is nothing to
 * show. A restaurant in setup has four steps (the Impressum is one, M-015).
 * Any other restaurant is only reminded of hours and tables: its booking
 * page may be off on purpose (a seasonal break), and that is not something
 * to nag about; a missing Impressum is asked for by a notice of its own.
 * Pure.
 */
export function guideSteps(
  state: Pick<SetupState, "status" | "hasHours" | "hasTables" | "bookingPageActive"> & { hasImprint?: boolean },
): Array<{ id: SetupStep; done: boolean }> | null {
  const steps: Array<{ id: SetupStep; done: boolean }> = [
    { id: "hours", done: state.hasHours },
    { id: "tables", done: state.hasTables },
  ];
  if (state.status === "setup") {
    if (state.hasImprint !== undefined) steps.push({ id: "imprint", done: state.hasImprint });
    steps.push({ id: "bookingPage", done: state.bookingPageActive });
  }
  return steps.some((step) => !step.done) ? steps : null;
}

const STEP_NAMES: Record<Exclude<SetupStep, "bookingPage">, string> = {
  hours: "Öffnungszeiten",
  tables: "mindestens ein Tisch",
  imprint: "ein Impressum (ein eigener Link oder die vollständigen Angaben für das Impressum von Platzeo)",
};

/**
 * Why the booking page cannot be switched on yet, or null when it can. One
 * rule for the last step of the first-steps guide and for the switch in the
 * booking-page editor: without opening hours or without a table the page
 * would show guests a calendar with no free time at all (decisions B19, B21),
 * and without an Impressum it would be a business offer without the
 * provider's name (M-015, owner's decision of 2026-10-12). `hasImprint` is
 * left out where only hours and tables count (lifting a lock). Pure.
 */
export function goLiveProblem(
  state: Pick<SetupState, "hasHours" | "hasTables"> & { hasImprint?: boolean },
): { missing: Array<Exclude<SetupStep, "bookingPage">>; message: string } | null {
  const missing: Array<Exclude<SetupStep, "bookingPage">> = [];
  if (!state.hasHours) missing.push("hours");
  if (!state.hasTables) missing.push("tables");
  if (state.hasImprint === false) missing.push("imprint");
  if (missing.length === 0) return null;
  const parts = missing.map((step) => STEP_NAMES[step]);
  const names = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} und ${parts[parts.length - 1]}` : parts[0];
  return {
    missing,
    message: `Vor dem Einschalten ${missing.length === 1 ? "fehlt" : "fehlen"} noch: ${names}.`,
  };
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
      hasContact: sql<boolean>`(btrim(coalesce(${restaurants.phone}, '')) <> '' or btrim(coalesce(${restaurants.email}, '')) <> '')`,
      hasImprintLink: sql<boolean>`(btrim(coalesce(${restaurants.impressumUrl}, '')) <> '')`,
      hasPrivacyLink: sql<boolean>`(btrim(coalesce(${restaurants.privacyUrl}, '')) <> '')`,
      impressumUrl: restaurants.impressumUrl,
      impressum: restaurants.impressum,
    })
    .from(restaurants)
    .where(and(eq(restaurants.id, restaurantId)))
    .limit(1);
  if (!row) return null;
  const { impressumUrl, impressum, ...facts } = row;
  // The switch as it applies (see `bookingPageOn`).
  const state = { ...facts, hasImprint: hasImprint({ impressumUrl, impressum }), bookingPageActive: bookingPageOn(row) };
  const steps = guideSteps(state);
  return { ...state, complete: steps === null, steps };
}
