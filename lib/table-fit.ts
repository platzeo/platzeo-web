/**
 * How a table's capacity relates to a party, for the table pickers of the
 * admin. The range the restaurant gave the table decides: a table for 6 to 8
 * guests fits a party of 6 and is not "too large" for it. No imports: used by
 * client components.
 */
export type TableFit = "fits" | "too_large" | "too_small";

export function tableFit(minCapacity: number, maxCapacity: number, partySize: number): TableFit {
  if (!(partySize > 0)) return "fits";
  if (partySize > maxCapacity) return "too_small";
  if (partySize < minCapacity) return "too_large";
  return "fits";
}

/** The hint under a table that does not fit, or null when it fits. */
export function tableFitNote(fit: TableFit, partySize: number): string | null {
  if (fit === "too_large") return `Zu groß für ${partySize}P`;
  if (fit === "too_small") return `Zu klein für ${partySize}P`;
  return null;
}
