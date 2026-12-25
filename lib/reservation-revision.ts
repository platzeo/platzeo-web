/**
 * Did somebody else change what this change is about?
 *
 * Every reservation counts its changes (`revision`) and keeps, per kind of
 * data, the revision that changed it last (`fieldRevisions`, migrations
 * 0074 and 0092). Whoever sends a change says which revision was on their screen. An
 * old one alone is no reason to refuse: a note and a new time do not get in
 * each other's way. Refused is a change whose own field, or the slot it
 * builds on, is not what the person saw any more.
 *
 * Pure, no imports: used by the server and by the admin.
 */

export type ReservationField =
  | "date"
  | "time"
  | "durationMinutes"
  | "partySize"
  | "tables"
  | "status"
  | "notes"
  | "occasion"
  | "phone";

const FIELDS: readonly ReservationField[] = [
  "date",
  "time",
  "durationMinutes",
  "partySize",
  "tables",
  "status",
  "notes",
  "occasion",
  "phone",
];

const SLOT: readonly ReservationField[] = ["date", "time", "durationMinutes", "tables"];

/** What a change of the key builds on, besides the field itself. */
const BUILDS_ON: Record<ReservationField, readonly ReservationField[]> = {
  date: SLOT,
  time: SLOT,
  durationMinutes: SLOT,
  // The table was chosen for the number of persons, and the other way round.
  tables: [...SLOT, "partySize"],
  partySize: ["tables"],
  // "No-Show" and "Stornieren" mean the visit at the time on the screen.
  status: ["date", "time"],
  notes: [],
  occasion: [],
  phone: [],
};

/** Everything that changed after revision `seen`. */
export function changedSince(
  current: { fieldRevisions: Partial<Record<string, number>> | null },
  seen: number,
): ReservationField[] {
  return FIELDS.filter((field) => (current.fieldRevisions?.[field] ?? 0) > seen);
}

/**
 * Does a change of `touched` (the fields whose value would differ from the
 * current one) get in the way of what changed after revision `seen`?
 *
 * `after` is the status the change leads to, `current` the reservation now.
 */
export function isStale(
  current: { status: string; fieldRevisions: Partial<Record<string, number>> | null },
  seen: number,
  touched: readonly ReservationField[],
  after: string,
): boolean {
  const changed = changedSince(current, seen);
  if (changed.length === 0) return false;
  const over = ["cancelled", "completed", "no_show"].includes(current.status);
  return touched.some(
    (field) =>
      changed.includes(field) ||
      BUILDS_ON[field].some((base) => changed.includes(base)) ||
      // Seating a party takes the tables that are on the screen.
      (field === "status" && after === "seated" && changed.includes("tables")) ||
      // Moving a visit that somebody else has ended or cancelled.
      ((SLOT.includes(field) || field === "partySize") && over && changed.includes("status")),
  );
}
