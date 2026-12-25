/**
 * Error answers of the admin and platform API.
 *
 * Every refusal carries a stable `code` next to a German `error` sentence:
 *
 *   return apiError("SLUG_TAKEN");
 *   return apiError("NOT_FOUND", { error: "Veranstaltung nicht gefunden" });
 *   return validationError(parsed.error);
 *
 * Clients (the admin pages, the staff app) decide by `code` and may show
 * `error` as it is. A code never changes its meaning; a new case gets a new
 * line in `API_ERRORS`. Fields a route already sent next to `error`
 * (`errors`, `details`, `permission`, …) are passed as extras and stay where
 * they were.
 *
 * The permission layer (`lib/permissions/authorize.ts`) and the billing gate
 * send their own answers with the codes listed at the top of the table; they
 * are part of the same list so one document names all of them.
 */
import type { ZodError } from "zod";

type ErrorDef = { status: number; error: string };

export const API_ERRORS = {
  // ── Sent by the permission layer and the tenant gate ──────────────
  UNAUTHENTICATED: { status: 401, error: "Nicht angemeldet" },
  FORBIDDEN: { status: 403, error: "Dafür fehlt Ihnen die Berechtigung." },
  TWO_FACTOR_SETUP_REQUIRED: { status: 403, error: "Bitte richten Sie zuerst die Zwei-Faktor-Anmeldung ein." },
  NO_RESTAURANT: { status: 403, error: "Kein Restaurant ausgewählt" },
  RESTAURANT_ARCHIVED: { status: 403, error: "Dieses Restaurant ist archiviert und kann nicht bearbeitet werden." },
  NOT_FOUND: { status: 404, error: "Nicht gefunden" },

  // ── Any route ─────────────────────────────────────────────────────
  INVALID_JSON: { status: 400, error: "Die Anfrage konnte nicht gelesen werden." },
  VALIDATION_FAILED: { status: 400, error: "Bitte prüfen Sie Ihre Eingaben." },
  MISSING_PARAMETER: { status: 400, error: "Der Anfrage fehlt eine Angabe." },
  INVALID_PARAMETER: { status: 400, error: "Eine Angabe der Anfrage ist ungültig." },
  NO_CHANGES: { status: 400, error: "Es wurde nichts geändert." },
  RATE_LIMITED: { status: 429, error: "Zu viele Anfragen. Bitte versuchen Sie es in einem Moment erneut." },
  MAIL_FAILED: { status: 502, error: "Die E-Mail konnte nicht gesendet werden. Bitte versuchen Sie es später erneut." },
  INTERNAL_ERROR: { status: 500, error: "Der Server hat einen Fehler gemeldet. Bitte versuchen Sie es in einem Moment erneut." },
  SLUG_TAKEN: { status: 409, error: "Diese Adresse ist schon vergeben. Bitte wählen Sie eine andere." },

  // Each area adds its codes directly below its own heading, so two people
  // adding lines at the same time never touch the same place.

  // ── Events (app/api/admin/events) ─────────────────────────────────
  EVENT_HAS_SIGNUPS: { status: 409, error: "Für diese Veranstaltung gibt es noch Anmeldungen. Beim Löschen werden sie storniert." },
  EVENT_HAS_PAYMENTS: { status: 409, error: "Für diese Veranstaltung haben Gäste schon bezahlt. Sagen Sie sie ab, dann bekommen alle ihr Geld zurück." },
  CANCELLED_EVENT_HAS_PAYMENTS: { status: 409, error: "Zu dieser abgesagten Veranstaltung gehört noch Geld von Gästen. Löschen können Sie sie, wenn alles erstattet ist, spätestens nach dem Termin." },
  EVENT_OVER: { status: 409, error: "Diese Veranstaltung ist vorbei oder schon abgesagt." },
  BOOKING_HAS_PAYMENT: { status: 409, error: "Der Gast hat bezahlt. Bitte stornieren Sie, dann ist auch das Geld geklärt." },
  GUEST_IS_PAYING: { status: 409, error: "Der Gast bezahlt noch. Bis dahin können Sie nur stornieren." },
  PAID_PARTY_LARGER: { status: 409, error: "Für mehr Personen braucht es eine eigene Anmeldung, bezahlt ist nur die bisherige Zahl." },
  TICKETS_NEED_ACCOUNT: { status: 409, error: "Ihr Stripe-Konto kann gerade keine Zahlungen annehmen. Stellen Sie die Aktivität auf „Vor Ort zahlen“, dann können Sie zusagen." },
  TICKET_UNKNOWN: { status: 404, error: "Dieser Code gehört zu keiner Anmeldung in diesem Restaurant." },
  TICKET_CANCELLED: { status: 409, error: "Diese Anmeldung ist storniert." },
  TICKET_UNPAID: { status: 409, error: "Diese Anmeldung ist noch nicht bezahlt." },
  TICKET_REFUNDED: { status: 409, error: "Das Geld für diese Anmeldung ging an den Gast zurück." },
  TICKET_OTHER_DAY: { status: 409, error: "Dieser Code ist für eine andere Veranstaltung." },
  EVENT_FULL: { status: 409, error: "So viele Plätze sind bei dieser Veranstaltung nicht mehr frei." },

  // ── Activities (app/api/admin/resources, resource-categories, resource-bookings) ──
  RESOURCE_HAS_BOOKINGS: { status: 409, error: "Für diese Aktivität gibt es noch kommende Buchungen." },
  RESOURCE_FULL: { status: 409, error: "In dieser Zeit ist die Aktivität schon ausgebucht." },
  RESOURCE_INACTIVE: { status: 409, error: "Diese Aktivität ist deaktiviert und kann nicht gebucht werden." },

  // ── Analytics (app/api/admin/analytics) ───────────────────────────
  ANALYTICS_DATE_INVALID: { status: 400, error: "Der Zeitraum enthält ein ungültiges Datum. Bitte wählen Sie Beginn und Ende neu." },
  ANALYTICS_RANGE_REVERSED: { status: 400, error: "Der Beginn des Zeitraums liegt nach dem Ende. Bitte wählen Sie den Zeitraum neu." },
  ANALYTICS_RANGE_TOO_LONG: { status: 400, error: "Der Zeitraum ist zu lang. Möglich sind höchstens 366 Tage." },

  // ── Webhooks (app/api/admin/webhooks) ─────────────────────────────
  WEBHOOK_URL_INVALID: { status: 400, error: "Bitte geben Sie eine vollständige Adresse ein, zum Beispiel https://example.com/webhooks/platzeo." },
  WEBHOOK_URL_NOT_HTTPS: { status: 400, error: "Die Adresse muss mit https:// beginnen." },
  WEBHOOK_URL_NOT_PUBLIC: { status: 400, error: "Die Adresse muss öffentlich erreichbar sein und mit https:// beginnen. Adressen im eigenen Netz, localhost und IP-Adressen privater Bereiche sind nicht möglich." },
  WEBHOOK_URL_HAS_CREDENTIALS: { status: 400, error: "Die Adresse darf weder Benutzername noch Passwort enthalten. Zugangsdaten gehören in einen eigenen Header." },
  WEBHOOK_DELIVERY_NOT_REPEATABLE: { status: 409, error: "Diese Zustellung lässt sich nicht noch einmal senden, ihr Inhalt ist nicht vollständig gespeichert." },
  WEBHOOK_KEY_ENDED: { status: 409, error: "Der API-Schlüssel, mit dem dieser Webhook angelegt wurde, gilt nicht mehr. An die Anwendung wird nichts mehr gesendet." },
  WEBHOOK_PAUSED: { status: 409, error: "Dieser Webhook ist pausiert. Bitte aktivieren Sie ihn zuerst." },
  WEBHOOK_DELIVERY_RUNNING: { status: 409, error: "Diese Zustellung wird gerade gesendet. Das Ergebnis steht gleich im Verlauf." },
  CALENDAR_NEEDS_MEMBER: { status: 409, error: "Ein Kalender-Abo richtet jede Person des Teams selbst ein, angemeldet im Browser." },
  SERVICE_UNAVAILABLE: { status: 502, error: "Der Dienst antwortet gerade nicht. Bitte versuchen Sie es in ein paar Minuten erneut." },
  NEWSLETTER_CONNECTED: { status: 409, error: "Es ist schon ein anderer Newsletter-Dienst verbunden." },
  CHANNEL_LIMIT: { status: 409, error: "Mehr als 20 Kanäle sind nicht möglich." },
  WEBHOOK_EVENT_UNKNOWN: { status: 400, error: "Dieses Ereignis gibt es nicht." },

  // ── Reservations, tables, areas, tags, guests ─────────────────────
  NAME_TAKEN: { status: 409, error: "Diesen Namen gibt es bereits. Bitte wählen Sie einen anderen." },
  AREA_HAS_TABLES: { status: 409, error: "In diesem Bereich stehen noch Tische. Bitte verschieben oder löschen Sie diese zuerst." },
  INVALID_TABLE: { status: 400, error: "Dieser Tisch kann nicht gewählt werden." },
  TABLE_NOT_AVAILABLE: { status: 409, error: "Dieser Tisch ist zu dieser Zeit nicht frei." },
  OFFER_WAITS_FOR_GUEST: { status: 409, error: "Dieser Tisch ist einem Gast von der Warteliste angeboten und wartet auf dessen Antwort. Sie können das Angebot nur stornieren. Hat der Gast telefonisch zugesagt, nehmen Sie den Tisch im Admin für ihn an." },
  OFFER_EXPIRED: { status: 409, error: "Die Zeit zum Annehmen ist abgelaufen. Der Gast steht wieder auf der Warteliste." },
  WAITLIST_NO_TABLE: { status: 409, error: "Inzwischen ist in dieser Zeit kein Tisch mehr frei." },
  WAITLIST_PICK_TABLES: { status: 409, error: "Es sind genug Plätze frei, aber kein Tisch, der für diese Gruppe passt. Bitte wählen Sie die Tische aus oder bieten Sie die Plätze ohne Tisch an." },
  WAITLIST_NO_QUOTA: { status: 409, error: "Ihr Tarif lässt gerade keine weitere Online-Reservierung zu. Legen Sie die Reservierung selbst an oder buchen Sie ein Paket dazu." },
  CHANGE_REQUEST_GONE: { status: 409, error: "Der Gast hat diese Änderung zurückgenommen, oder sie ist schon beantwortet." },
  CHANGE_REQUEST_PAST: { status: 409, error: "Die Zeit, die der Gast sich gewünscht hat, ist schon vorbei." },
  CHANGE_REQUEST_NO_TABLE: { status: 409, error: "Zu dieser Zeit ist kein passender Tisch frei. Wenn Sie den Gast trotzdem unterbringen, ändern Sie die Reservierung über „Bearbeiten“." },
  RESERVATION_CHANGED: { status: 409, error: "Diese Reservierung wurde inzwischen geändert. Bitte prüfen Sie den neuen Stand." },
  IMPORT_FILE_UNREADABLE: { status: 400, error: "Diese Datei lässt sich nicht lesen. Bitte speichern Sie sie als Excel-Datei (.xlsx) oder CSV und laden Sie sie erneut hoch." },
  IMPORT_COLUMNS_MISSING: { status: 400, error: "Bitte ordnen Sie die Spalten der Datei zu." },
  IMPORT_NOT_POSSIBLE: { status: 409, error: "Dieser Import ist schon gestartet, oder es läuft gerade ein anderer. Bitte laden Sie die Seite neu." },
  SERIES_DATE_OVER: { status: 409, error: "Dieser Termin ist vorbei, storniert oder der Gast sitzt schon. Bitte wählen Sie einen kommenden Termin der Serie." },
  SERIES_CLOSED: { status: 409, error: "Zu dieser Zeit ist das Restaurant nicht geöffnet. Es wurde nichts geändert." },
  ALREADY_ENTERED: { status: 409, error: "Diese Reservierung wurde gerade schon angelegt." },
  GUARANTEE_NEEDS_ACCOUNT: { status: 409, error: "Dafür braucht es ein Stripe-Konto, das Zahlungen annehmen kann." },
  RESERVATION_AWAITS_PAYMENT: { status: 409, error: "Der Gast bezahlt gerade. Bis dahin können Sie diese Reservierung nur stornieren." },
  NO_MAIL_MISSING: { status: 409, error: "Für diese Reservierung fehlt keine E-Mail an den Gast." },
  TABLE_OCCUPIED: { status: 409, error: "An diesem Tisch sitzt noch eine Gruppe. Die Reservierung muss zuerst abgeschlossen werden." },

  // ── Team, roles, devices, API keys, staff app ─────────────────────
  DEVICE_LOCKED: { status: 403, error: "Dieses Gerät wurde gesperrt. Bitte wenden Sie sich an Ihre Restaurantleitung." },
  LOGIN_CODE_INVALID: { status: 401, error: "Dieser Code ist abgelaufen oder wurde bereits verwendet. Bitte erzeugen Sie einen neuen QR-Code." },
  NOT_A_MEMBER: { status: 403, error: "Diese Person gehört nicht mehr zum Team des Restaurants." },
  ALREADY_MEMBER: { status: 409, error: "Diese Person gehört bereits zum Team." },
  ALREADY_INVITED: { status: 409, error: "Für diese Adresse gibt es bereits eine Einladung. Sie können sie in der Liste erneut senden oder zurückziehen." },
  INVITATION_CLOSED: { status: 409, error: "Diese Einladung ist nicht mehr offen. Bitte laden Sie die Seite neu." },

  // ── The own account (app/api/platform/settings) ───────────────────
  PASSWORD_REQUIRED: { status: 400, error: "Bitte geben Sie Ihr aktuelles Passwort ein, um die E-Mail-Adresse zu ändern." },
  PASSWORD_WRONG: { status: 400, error: "Aktuelles Passwort ist falsch" },
  TWO_FACTOR_UNAVAILABLE: { status: 503, error: "Die Zwei-Faktor-Anmeldung lässt sich im Moment nicht einrichten. Bitte schreiben Sie an support@platzeo.de." },
  TWO_FACTOR_ALREADY_ON: { status: 409, error: "Die Zwei-Faktor-Anmeldung ist für dieses Konto schon eingeschaltet." },
  TWO_FACTOR_NOT_ON: { status: 409, error: "Die Zwei-Faktor-Anmeldung ist für dieses Konto nicht eingeschaltet." },
  TWO_FACTOR_NOT_STARTED: { status: 409, error: "Die Einrichtung ist nicht mehr offen. Bitte beginnen Sie noch einmal." },
  TWO_FACTOR_REQUIRED: { status: 409, error: "Für Ihr Konto ist die Zwei-Faktor-Anmeldung Pflicht. Sie lässt sich nicht ausschalten." },
  TWO_FACTOR_CODE_WRONG: { status: 400, error: "Der Code stimmt nicht. Bitte prüfen Sie auch, ob die Uhr Ihres Handys richtig geht." },
  TWO_FACTOR_CODE_USED: { status: 400, error: "Dieser Code wurde schon verwendet. Bitte warten Sie auf den nächsten." },
  EMAIL_CHANGE_PENDING: { status: 409, error: "Für dieses Konto wartet bereits eine neue Anmelde-Adresse auf ihre Bestätigung. Nehmen Sie diese Änderung zuerst zurück (im eigenen Konto mit „Änderung abbrechen“, bei einem anderen Konto mit „Änderung zurückziehen“), bevor Sie eine andere Adresse eintragen." },

  // ── Settings, uploads, restaurant ─────────────────────────────────
  UPLOAD_REFUSED: { status: 400, error: "Diese Datei kann nicht hochgeladen werden." },
  SETUP_INCOMPLETE: { status: 409, error: "Vor dem Einschalten der Buchungsseite fehlen noch Öffnungszeiten oder ein Tisch." },
  EMAIL_UNVERIFIED: { status: 409, error: "Bitte bestätigen Sie zuerst Ihre E-Mail-Adresse mit dem Link aus unserer E-Mail. Danach können Sie die Buchungsseite einschalten." },


  // ── Platform (app/api/platform) ───────────────────────────────────
  PLAN_FOLLOWS_SUBSCRIPTION: { status: 409, error: "Diese Organisation hat ein laufendes Abonnement. Der Tarif folgt dem Abonnement und wird auf der Abrechnungsseite der Organisation gewechselt." },
  PLAN_BELONGS_TO_ORGANISATION: { status: 409, error: "Der Tarif gehört zur Organisation des Restaurants und wird dort geändert." },
  VOUCHERS_HOLD_MONEY: { status: 409, error: "Auf verkauften Gutscheinen dieses Restaurants ist noch Geld." },
  ORGANISATION_HAS_VOUCHERS: { status: 409, error: "Auf verkauften Gutscheinen ist noch Geld. Bitte zahlen Sie es zuerst aus." },
  ORGANISATION_HAS_PAYMENTS: { status: 409, error: "Es gibt noch hinterlegte Karten, Anzahlungen oder Rückerstattungen von Gästen. Bitte schließen Sie diese zuerst ab." },
  ORGANISATION_HAS_SUBSCRIPTION: { status: 409, error: "Die Organisation hat ein laufendes Abonnement. Bitte beenden Sie zuerst das Abonnement." },
  ORGANISATION_NAME_MISMATCH: { status: 400, error: "Bitte geben Sie zur Bestätigung den Namen der Organisation genau so ein, wie er oben steht." },
  RESTAURANT_LIMIT_REACHED: { status: 409, error: "Der Tarif der Organisation umfasst kein weiteres Restaurant." },
  RESTAURANT_IS_ARCHIVED: { status: 409, error: "Dieses Restaurant ist archiviert. Bitte stellen Sie es zuerst wieder her." },
  RESTAURANT_NOT_ARCHIVED: { status: 409, error: "Dieses Restaurant ist nicht archiviert." },
  RESTAURANT_LOCKED: { status: 409, error: "Dieses Restaurant ist von Platzeo gesperrt und kann deshalb nicht archiviert werden. Bitte wenden Sie sich an den Support." },
  DOMAIN_TAKEN: { status: 409, error: "Diese Domain wird bereits von einem anderen Restaurant verwendet." },
  DOMAIN_RESERVED: { status: 400, error: "Diese Domain gehört zu Platzeo und kann nicht als eigene Domain eingetragen werden." },
  EMAIL_TAKEN: { status: 409, error: "Diese E-Mail-Adresse wird bereits verwendet." },
  LAST_PLATFORM_ADMIN: { status: 409, error: "Die Plattform braucht mindestens eine Administratorin oder einen Administrator." },
  OWN_ACCOUNT: { status: 409, error: "Ihr eigenes Konto können Sie hier nicht löschen." },
  ROLE_IS_PER_RESTAURANT: { status: 400, error: "Die Rolle in einem Restaurant gehört zur Zuordnung zu diesem Restaurant und wird dort geändert, nicht am Konto." },
  OTHER_ORGANISATION: { status: 409, error: "Dieses Konto gehört zu einer anderen Organisation. Laden Sie die Person stattdessen in das Team des Restaurants ein; sie entscheidet dann selbst." },
  RESTAURANT_REQUIRED: { status: 400, error: "Bitte wählen Sie ein Restaurant, in dessen Team die Person eingeladen wird." },
  EXEMPT_NEEDS_NO_SUBSCRIPTION: { status: 409, error: "Diese Organisation hat ein laufendes Abonnement. Solange es läuft, wird es weiter abgebucht; eine Freistellung ist erst möglich, wenn das Abonnement gekündigt und ausgelaufen ist." },
  TRIAL_NOT_APPLICABLE: { status: 409, error: "Diese Organisation ist nicht in der Testphase. Ein Ende der Testphase lässt sich nur für Organisationen ohne Abonnement festlegen." },
  DOC_CATEGORY_HAS_ARTICLES: { status: 409, error: "Die Kategorie enthält noch Artikel. Bitte verschieben oder löschen Sie diese zuerst." },
  SUPPORT_UNAVAILABLE: { status: 503, error: "Der Support ist gerade nicht erreichbar. Bitte versuchen Sie es in ein paar Minuten erneut, oder schreiben Sie an support@platzeo.de." },
  SUPPORT_EMAIL_UNCONFIRMED: { status: 403, error: "Bitte bestätigen Sie zuerst Ihre E-Mail-Adresse. Den Link dazu haben wir Ihnen per E-Mail geschickt." },
} as const satisfies Record<string, ErrorDef>;

export type ApiErrorCode = keyof typeof API_ERRORS;

type Extras = { error?: string; status?: number } & Record<string, unknown>;

/**
 * The answer for `code`. `error` and `status` replace the catalogue's
 * defaults for this one answer (a more exact sentence, never another
 * language); every other key is added to the body.
 */
export function apiError(code: ApiErrorCode, extras: Extras = {}): Response {
  const def: ErrorDef = API_ERRORS[code];
  const { error, status, ...rest } = extras;
  return Response.json(
    { error: error ?? def.error, code, ...rest },
    { status: status ?? def.status },
  );
}

// ── Validation ──────────────────────────────────────────────────────

/** Messages zod writes itself (English) when a schema names none. */
const ZOD_DEFAULT = /^(Too small|Too big|Invalid|Unrecognized|Expected)\b/;

type Issue = ZodError["issues"][number];

/** A plain German sentence for an issue whose schema did not write one. */
function germanIssue(issue: Issue): string {
  const i = issue as Issue & {
    origin?: string;
    minimum?: number | bigint;
    maximum?: number | bigint;
    format?: string;
    input?: unknown;
    expected?: string;
  };
  switch (i.code) {
    case "too_small":
      if (i.origin === "string") {
        return Number(i.minimum) <= 1 ? "Bitte ausfüllen." : `Bitte mindestens ${i.minimum} Zeichen eingeben.`;
      }
      if (i.origin === "array" || i.origin === "set") {
        return Number(i.minimum) <= 1 ? "Bitte mindestens einen Eintrag wählen." : `Bitte mindestens ${i.minimum} Einträge wählen.`;
      }
      return `Der Wert muss mindestens ${i.minimum} sein.`;
    case "too_big":
      if (i.origin === "string") return `Bitte höchstens ${i.maximum} Zeichen eingeben.`;
      if (i.origin === "array" || i.origin === "set") return `Höchstens ${i.maximum} Einträge sind möglich.`;
      return `Der Wert darf höchstens ${i.maximum} sein.`;
    case "invalid_type":
      // A required key that is missing arrives as "received undefined".
      if (/received undefined|received null/.test(i.message)) return "Bitte ausfüllen.";
      if (i.expected === "number" || i.expected === "int") return "Bitte eine Zahl eingeben.";
      return "Dieser Wert ist ungültig.";
    case "invalid_format":
      if (i.format === "email") return "Bitte eine gültige E-Mail-Adresse eingeben.";
      if (i.format === "url") return "Bitte eine vollständige Adresse eingeben.";
      if (i.format === "datetime" || i.format === "date" || i.format === "time") return "Bitte ein gültiges Datum mit Uhrzeit eingeben.";
      if (i.format === "uuid" || i.format === "guid") return "Dieser Eintrag ist nicht bekannt.";
      return "Dieses Format ist ungültig.";
    case "invalid_value":
      return "Bitte wählen Sie einen der möglichen Werte.";
    case "not_multiple_of":
      return "Dieser Wert ist nicht möglich.";
    case "unrecognized_keys":
      return "Die Anfrage enthält unbekannte Felder.";
    default:
      return "Dieser Wert ist ungültig.";
  }
}

export function issueMessage(issue: Issue): string {
  return ZOD_DEFAULT.test(issue.message) ? germanIssue(issue) : issue.message;
}

/**
 * One German message per top-level field of a failed parse. Issues without a
 * path (a refinement on the whole object) are keyed `_`.
 */
export function fieldErrors(error: ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? String(issue.path[0]) : "_";
    if (!out[key]) out[key] = issueMessage(issue);
  }
  return out;
}

/**
 * 400 for input that failed a schema or a hand-written check. `errors` holds
 * one message per field. `error` is the message itself when exactly one field
 * is wrong, so a client that only shows `error` still says what to fix.
 */
export function validationError(
  source: ZodError | Record<string, string>,
  extras: Extras = {},
): Response {
  const errors = "issues" in source && Array.isArray(source.issues)
    ? fieldErrors(source as ZodError)
    : (source as Record<string, string>);
  const messages = Object.values(errors);
  return apiError("VALIDATION_FAILED", {
    ...(messages.length === 1 ? { error: messages[0] } : {}),
    errors,
    ...extras,
  });
}

// ── Reading a request ───────────────────────────────────────────────

/**
 * The JSON body of a request, or the 400 to send when it is not JSON or not
 * an object:
 *
 *   const body = await readJson(request);
 *   if (body instanceof Response) return body;
 */
export async function readJson(request: Request): Promise<Record<string, unknown> | Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError("INVALID_JSON");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return apiError("INVALID_JSON");
  if (hasNulByte(body) || hasIllFormedText(body)) return apiError("INVALID_JSON");
  return body as Record<string, unknown>;
}

/**
 * Does any string in `value` (keys included, to any depth) hold a NUL byte?
 * Postgres stores no NUL in text and answers one with an error, which used
 * to reach the caller as a 500 (finding VG-06). No name, note or address has
 * one; a body that does is refused as invalid before anything is asked.
 */
export function hasNulByte(value: unknown, depth = 0): boolean {
  if (typeof value === "string") return value.includes("\u0000");
  if (!value || typeof value !== "object" || depth > 20) return false;
  if (Array.isArray(value)) return value.some((item) => hasNulByte(item, depth + 1));
  return Object.entries(value).some(([key, item]) => key.includes("\u0000") || hasNulByte(item, depth + 1));
}

// A high surrogate without its low one, or a low one on its own.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/**
 * Does any string in `value` (keys included, to any depth) hold half of a
 * surrogate pair? JSON may spell one (`"a\ud800b"`), but it is no character:
 * the database driver wrote U+FFFD in its place, so a guest was stored and
 * addressed as "a\uFFFDb" (S2CF-04). Refused like a NUL byte.
 */
export function hasIllFormedText(value: unknown, depth = 0): boolean {
  if (typeof value === "string") return LONE_SURROGATE.test(value);
  if (!value || typeof value !== "object" || depth > 20) return false;
  if (Array.isArray(value)) return value.some((item) => hasIllFormedText(item, depth + 1));
  return Object.entries(value).some(([key, item]) => LONE_SURROGATE.test(key) || hasIllFormedText(item, depth + 1));
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether a path or query value can be a row id at all. Postgres answers a
 * malformed uuid with an error, which used to surface as a 500; routes check
 * the format first and answer 404, exactly as for an id that does not exist.
 */
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** Postgres unique violation, also when drizzle wraps it. */
export function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && depth < 4; depth++) {
    if ((e as { code?: unknown }).code === "23505") return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}
