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
