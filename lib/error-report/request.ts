/**
 * The restaurant a person has chosen in the admin, read from the header of a
 * failed request. Only names the restaurant in a report: nothing here checks
 * who asks. The value is `<user>.<restaurant>` (lib/permissions/selection.ts).
 */
const SELECTION = /(?:^|;\s*)platzeo_restaurant=[^;.]*\.([0-9a-f-]{36})(?:;|$)/i;

export function selectedRestaurant(cookies: string | string[] | undefined): string | null {
  return SELECTION.exec([cookies ?? []].flat().join("; "))?.[1] ?? null;
}
