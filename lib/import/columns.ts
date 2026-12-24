/**
 * What a column of an imported file can be, and how it is recognised from
 * its name. No server imports: the import page uses the labels.
 *
 * The names are those people and programs use in German, English and French.
 * One export format has a preset of its own, because the vendor documents
 * its columns: resmio (resmio.com/en/help/managing-reservations and
 * /guestmanager-faq). Its party size is called "number", which means nothing
 * in any other file.
 */
export const IMPORT_FIELDS = {
  firstName: "Vorname",
  lastName: "Nachname",
  name: "Vor- und Nachname",
  email: "E-Mail",
  phone: "Telefon",
  guestNotes: "Notiz zum Gast",
  newsletter: "Newsletter (Ja/Nein)",
  newsletterAt: "Newsletter zugestimmt am",
  date: "Datum",
  time: "Uhrzeit",
  partySize: "Personen",
  duration: "Dauer in Minuten",
  status: "Status",
  occasion: "Anlass",
  reservationNotes: "Notiz zur Reservierung",
} as const;

export type ImportField = keyof typeof IMPORT_FIELDS;
export type ImportKind = "guests" | "reservations";
/** One entry per column of the file; null: the column is left out. */
export type Mapping = (ImportField | null)[];

const GUEST_FIELDS: ImportField[] = [
  "firstName", "lastName", "name", "email", "phone", "guestNotes", "newsletter", "newsletterAt",
];
const RESERVATION_FIELDS: ImportField[] = [
  "date", "time", "partySize", "firstName", "lastName", "name", "email", "phone",
  "reservationNotes", "occasion", "duration", "status", "guestNotes", "newsletter", "newsletterAt",
];
export const fieldsOf = (kind: ImportKind) => (kind === "guests" ? GUEST_FIELDS : RESERVATION_FIELDS);

export const isNoteField = (field: ImportField | null) => field === "guestNotes" || field === "reservationNotes";
/** Notes are joined, of several phone numbers the first one counts; everything else comes from one column. */
const takesSeveral = (field: ImportField | null) => field === "phone" || isNoteField(field);

const NAMES: Record<ImportField, string> = {
  firstName: "vorname firstname givenname guestfirstname customerfirstname prenom",
  lastName: "nachname lastname surname familyname familienname guestlastname customerlastname nomdefamille",
  name: "name gast gastname guest guestname kunde kundenname customer customername fullname vorundnachname vornamenachname nachnamevorname namedesgastes nom reservierungsname",
  email: "email emailadresse emailaddress mail mailadresse guestemail customeremail courriel adresseemail",
  phone: "telefon telefonnummer telefonnr tel phone phonenumber guestphone customerphone mobil mobilnummer mobiltelefon mobile mobilephone mobilenumber handy handynummer rufnummer telephone",
  guestNotes: "gastnotiz gastnotizen notizzumgast guestnotes guestnote customernotes kundennotiz",
  newsletter: "newsletter newsletteranmeldung marketing marketingoptin marketingconsent optin emailoptin werbeeinwilligung",
  newsletterAt: "newsletterzugestimmtam newsletterdatum newsletterseit optindate optinat marketingconsentat marketingoptindate einwilligungam einwilligungsdatum",
  date: "datum date tag day reservierungsdatum buchungstag visitdate bookingdate reservationdate datumuhrzeit datumunduhrzeit datetime bookingdatetime reservationdatetime termin",
  time: "uhrzeit zeit time ankunft ankunftszeit visittime bookingtime reservationtime startzeit starttime heure",
  partySize: "personen personenzahl personenanzahl anzahlpersonen anzahldergaeste anzahlgaeste gaeste gaestezahl pax partysize covers numberofguests numberofpeople guests people groesse gruppengroesse couverts",
  duration: "dauer dauerminuten dauerinminuten duration durationminutes aufenthaltsdauer",
  status: "status reservierungsstatus bookingstatus reservationstatus statut",
  occasion: "anlass occasion",
  reservationNotes: "reservierungsnotiz reservierungsnotizen notizzurreservierung bookingnotes reservationnotes visitnotes guestrequests guestrequest sonderwuensche specialrequests wuensche",
};
/** Belongs to the guest or to the reservation, by what the file holds. */
const NOTES = "notiz notizen note notes bemerkung bemerkungen kommentar kommentare comment comments anmerkung anmerkungen commentaire commentaires";

const fold = (header: string) =>
  header
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[^a-z0-9]/g, "");

const BY_NAME = new Map<string, ImportField>();
for (const [field, names] of Object.entries(NAMES)) {
  for (const name of names.split(" ")) BY_NAME.set(fold(name), field as ImportField);
}
const NOTE_NAMES = new Set(NOTES.split(" "));

/** The export this file comes from, when its columns are the documented ones. */
export function presetOf(header: string[]): "resmio" | null {
  const has = new Set(header.map((h) => h.trim()));
  if (["day", "time", "number", "name"].every((h) => has.has(h))) return "resmio";
  if (["name", "email", "street", "zip", "city"].every((h) => has.has(h))) return "resmio";
  return null;
}

/** The fields of the columns, each taken once, whatever kind of file it is. */
export function columnFields(header: string[]): Mapping {
  const resmio = presetOf(header) === "resmio";
  const found = header.map((h): ImportField | null => {
    const key = fold(h);
    if (resmio && key === "number") return "partySize";
    return NOTE_NAMES.has(key) ? "guestNotes" : (BY_NAME.get(key) ?? null);
  });
  const has = (field: ImportField) => found.includes(field);
  return found.map((field, i) => {
    if (!field || takesSeveral(field)) return field;
    if (found.indexOf(field) !== i) return null;
    // "Vorname;Name": the name is the last name then.
    if (field === "name" && has("firstName")) return has("lastName") ? null : "lastName";
    return field;
  });
}

/** What the file most likely is and what its columns mean. */
export function recognise(header: string[]): { kind: ImportKind; mapping: Mapping; preset: "resmio" | null } {
  const mapping = columnFields(header);
  const kind: ImportKind = mapping.includes("date") && mapping.includes("partySize") ? "reservations" : "guests";
  return { kind, mapping: mappingFor(kind, header, mapping), preset: presetOf(header) };
}

/** `mapping` with what the other kind of file has no use for left out. */
export function mappingFor(kind: ImportKind, header: string[], mapping: Mapping = columnFields(header)): Mapping {
  const allowed = new Set(fieldsOf(kind));
  return mapping.map((field, i) => {
    if (isNoteField(field) && NOTE_NAMES.has(fold(header[i] ?? ""))) {
      return kind === "reservations" ? "reservationNotes" : "guestNotes";
    }
    return field && allowed.has(field) ? field : null;
  });
}

/** Why the columns are not enough for an import, or null. */
export function mappingProblem(kind: ImportKind, mapping: Mapping): string | null {
  const has = (field: ImportField) => mapping.includes(field);
  for (const field of Object.keys(IMPORT_FIELDS) as ImportField[]) {
    if (!takesSeveral(field) && mapping.filter((f) => f === field).length > 1) {
      return `„${IMPORT_FIELDS[field]}“ ist mehreren Spalten zugeordnet. Bitte wählen Sie eine davon.`;
    }
  }
  const named = has("name") || has("firstName") || has("lastName");
  if (kind === "reservations") {
    if (!has("date") || !has("partySize")) return "Bitte ordnen Sie die Spalten für Datum und Personen zu.";
    if (!named) return "Bitte ordnen Sie die Spalte mit dem Namen zu.";
    return null;
  }
  if (!named) return "Bitte ordnen Sie die Spalte mit dem Namen zu.";
  if (!has("email") && !has("phone")) return "Bitte ordnen Sie die Spalte mit der E-Mail-Adresse oder der Telefonnummer zu.";
  return null;
}
