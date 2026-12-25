/**
 * A table's name is how staff, guests' confirmations and the floor plan tell
 * tables apart, so a restaurant has each name once. Upper and lower case and
 * spaces around the name make no difference ("t1 " is "T1").
 */

export const TABLE_NAME_TAKEN = "TABLE_NAME_TAKEN";

/** The form in which two names are compared. */
export function tableNameKey(name: string): string {
  return name.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("de-DE");
}

export function sameTableName(a: string, b: string): boolean {
  return tableNameKey(a) === tableNameKey(b);
}

export function tableNameTakenMessage(name: string): string {
  return `Es gibt bereits einen Tisch mit dem Namen „${name.trim()}“. Bitte wählen Sie einen anderen Namen.`;
}

/** The 409 both table routes answer with. */
export function tableNameTakenResponse(name: string): Response {
  const error = tableNameTakenMessage(name);
  return Response.json({ error, code: TABLE_NAME_TAKEN, errors: { name: error } }, { status: 409 });
}

/** Most tables one request makes. */
export const MAX_SEVERAL_TABLES = 50;

/** "T", 12, 3 → T12, T13, T14 */
export function severalTableNames(prefix: string, firstNumber: number, count: number): string[] {
  return Array.from({ length: count }, (_, i) => `${prefix}${firstNumber + i}`.trim());
}

/** What the next table is called, going by the ones there are: the usual text before the number, and the next number. */
export function nextTableName(names: string[]): { prefix: string; number: number } {
  const highest = new Map<string, { used: number; max: number }>();
  for (const name of names) {
    const match = /^(.*?)(\d{1,4})$/.exec(name.trim());
    if (!match) continue;
    const seen = highest.get(match[1]) ?? { used: 0, max: 0 };
    highest.set(match[1], { used: seen.used + 1, max: Math.max(seen.max, Number(match[2])) });
  }
  const [usual] = [...highest].sort((a, b) => b[1].used - a[1].used);
  return usual ? { prefix: usual[0], number: usual[1].max + 1 } : { prefix: "Tisch ", number: 1 };
}
