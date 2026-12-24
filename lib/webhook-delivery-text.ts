/**
 * What the delivery log and the test button tell a person about a delivery.
 *
 * `webhook_deliveries.error` holds short technical text: the reason code of
 * the target check (`private_ip`, `https_required`, `dns_lookup_failed`),
 * `HTTP 405`, the message of a network error (`connect ECONNREFUSED …`,
 * `timeout`), what the delivery queue appends (`; gave up after 4 attempts`),
 * `not sent: …` for a delivery that was ended without a request. A test
 * delivery is marked by its `test` column (older entries by `[TEST] …` in
 * the text). This module turns that into German
 * sentences. Text it does not know is handed back as `raw`, to be shown as
 * it is below a general sentence: nothing is hidden, and nothing English is
 * passed off as the explanation.
 *
 * Pure: used by the page and by tests.
 */
import { DEFAULT_TIMEZONE, zonedParts } from "@/lib/dates";

/**
 * How long the delivery log is kept, in days (the nightly prune of
 * /api/cron/events deletes older entries), or null if nothing deleted them.
 * The page says so under the log. Has to follow
 * `WEBHOOK_DELIVERY_RETENTION_DAYS` in lib/webhooks.ts, which cannot be
 * imported into a client component (it loads the database);
 * tests/unit/webhook-input.test.ts fails when the two differ.
 */
export const DELIVERY_LOG_RETENTION_DAYS: number | null = 30;

/** What one entry stores of the request and of the answer (lib/webhooks.ts). */
export const DELIVERY_LOG_REQUEST_CHARS = 8000;
export const DELIVERY_LOG_RESPONSE_CHARS = 2000;

/** "08.10.2026, 06:56:07 Uhr" in the restaurant's time, whatever zone the browser is in. */
export function deliveryTime(instant: string | Date | null | undefined, tz: string = DEFAULT_TIMEZONE): string {
  if (!instant) return "";
  const d = typeof instant === "string" ? new Date(instant) : instant;
  if (Number.isNaN(d.getTime())) return "";
  const p = zonedParts(d, tz);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(p.day)}.${two(p.month)}.${p.year}, ${two(p.hour)}:${two(p.minute)}:${two(p.second)} Uhr`;
}

export interface DeliveryInput {
  success: boolean;
  statusCode: number | null;
  error: string | null;
  attempt?: number | null;
  /** Sent by the test button (entries before October 2026: "[TEST]" in `error`). */
  test?: boolean | null;
}

export interface DeliveryText {
  /** Sent by the test button. */
  test: boolean;
  /** No request was made at all. */
  unsent: boolean;
  /** "Zugestellt", "Fehlgeschlagen", "Nicht gesendet", with "Test" in front for a test. */
  status: string;
  /** "Antwort 405" when the receiver answered. */
  response: string | null;
  /** Why it failed, as a sentence. null for a delivery that arrived. */
  reason: string | null;
  /** What the queue did afterwards ("Nach 4 Versuchen aufgegeben."). */
  followUp: string | null;
  /** Stored text without a translation, to be shown as it is. */
  raw: string | null;
}

/** "Antwort 405". */
export function responseText(statusCode: number | null | undefined): string | null {
  return typeof statusCode === "number" && statusCode > 0 ? `Antwort ${statusCode}` : null;
}

/** The sentence for an answer that is not 2xx. */
function httpReason(status: number): string {
  if (status >= 300 && status < 400) {
    return `Der Empfänger leitet weiter (Antwort ${status}). Weiterleitungen werden nicht verfolgt; bitte tragen Sie die endgültige Adresse ein.`;
  }
  if (status === 401 || status === 403) {
    return `Der Empfänger hat die Anfrage abgewiesen (Antwort ${status}). Bitte prüfen Sie die Zugangsdaten in den eigenen Headern.`;
  }
  if (status === 404 || status === 410) {
    return `Unter dieser Adresse nimmt der Empfänger nichts entgegen (Antwort ${status}).`;
  }
  if (status === 405) {
    return "Der Empfänger nimmt die gewählte HTTP-Methode nicht an (Antwort 405).";
  }
  if (status === 408 || status === 504) {
    return `Der Empfänger hat zu lange gebraucht (Antwort ${status}).`;
  }
  if (status === 413) {
    return "Dem Empfänger ist die Nachricht zu groß (Antwort 413).";
  }
  if (status === 415) {
    return "Der Empfänger nimmt diesen Content-Type nicht an (Antwort 415).";
  }
  if (status === 429) {
    return "Der Empfänger nimmt gerade keine weiteren Anfragen an (Antwort 429).";
  }
  if (status >= 500) {
    return `Der Empfänger hat einen Fehler gemeldet (Antwort ${status}).`;
  }
  if (status >= 400) {
    return `Der Empfänger hat die Anfrage abgelehnt (Antwort ${status}).`;
  }
  return `Der Empfänger hat mit ${status} geantwortet. Als zugestellt gilt nur eine Antwort mit 200 bis 299.`;
}

/** Reason codes of the target check (`isPublicHttpUrl`, `safeRequest`). */
const TARGET_REASONS: Record<string, string> = {
  https_required: "Die Adresse beginnt nicht mit https://. An unverschlüsselte Adressen wird nichts gesendet.",
  scheme_not_allowed: "Die Adresse beginnt nicht mit https://. An andere Protokolle wird nichts gesendet.",
  private_ip: "Die Adresse führt in ein privates Netz oder auf den eigenen Rechner. Dorthin wird nichts gesendet.",
  private_host: "Der Hostname gehört zu einem lokalen Netz (zum Beispiel localhost oder .local). Dorthin wird nichts gesendet.",
  dns_lookup_failed: "Der Hostname der Adresse ist nicht bekannt. Bitte prüfen Sie die Schreibweise.",
  credentials_in_url: "Die Adresse enthält Benutzername oder Passwort. Zugangsdaten gehören in einen eigenen Header.",
  invalid_url: "Die Adresse ist keine gültige Webadresse.",
  invalid_host: "Die Adresse ist keine gültige Webadresse.",
  channel_address_unreadable: "Die gespeicherte Adresse ist nicht mehr lesbar. Bitte trennen Sie den Kanal und verbinden Sie ihn neu.",
  blocked: "An diese Adresse wird nichts gesendet.",
};

/** Messages of network errors, by what they contain. First match wins. */
const NETWORK_REASONS: [RegExp, string][] = [
  [/^timeout$|ETIMEDOUT|ESOCKETTIMEDOUT|operation was aborted|UND_ERR_(HEADERS|BODY|CONNECT)_TIMEOUT|timed? ?out/i, "Der Empfänger hat nicht rechtzeitig geantwortet (Zeitlimit überschritten)."],
  [/ECONNREFUSED/i, "Der Empfänger hat die Verbindung abgelehnt. Unter dieser Adresse läuft gerade kein Dienst."],
  [/ECONNRESET|socket hang up|EPIPE|other side closed/i, "Der Empfänger hat die Verbindung abgebrochen."],
  [/ENOTFOUND|EAI_AGAIN|getaddrinfo/i, TARGET_REASONS.dns_lookup_failed],
  [/EHOSTUNREACH|ENETUNREACH|EADDRNOTAVAIL/i, "Der Empfänger ist nicht erreichbar."],
  [/certificate|CERT_|self.signed|altnames|SSL|TLS|EPROTO/i, "Das Sicherheitszertifikat des Empfängers ist ungültig oder passt nicht zur Adresse."],
  [/ERR_INVALID_HTTP_TOKEN|ERR_INVALID_CHAR|Invalid character in header|Header name must be a valid/i, "Ein eigener Header enthält unzulässige Zeichen. Bitte prüfen Sie Namen und Werte der Header."],
  [/fetch failed|network/i, "Die Verbindung zum Empfänger ist fehlgeschlagen."],
];

/** What the queue appends after "; ". */
const FOLLOW_UPS: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^gave up after (\d+) attempts?$/, (m) => (m[1] === "1" ? "Nach einem Versuch aufgegeben." : `Nach ${m[1]} Versuchen aufgegeben.`)],
  [/^no retry \(retries are switched off\)$/, () => "Kein weiterer Versuch: Wiederholungen sind für diesen Webhook ausgeschaltet."],
  [/^sent again by hand$/, () => "Von Hand noch einmal gesendet."],
  [/^no retry \(the delivery could not be queued\)$/, () => "Kein weiterer Versuch: Die Zustellung konnte nicht vorgemerkt werden."],
];

/** Why a delivery was ended without a request (after "not sent: "). */
const UNSENT_REASONS: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^the webhook is switched off$/, () => "Der Webhook war ausgeschaltet, als die Zustellung an der Reihe war."],
  [/^the API key of this webhook has ended$/, () => "Der API-Schlüssel, mit dem der Webhook angelegt wurde, gilt nicht mehr."],
  [/^gave up, the event is older than (\d+) hours$/, (m) => `Das Ereignis war älter als ${m[1]} Stunden. So alte Ereignisse werden nicht mehr gesendet.`],
];

/**
 * The German sentence for one stored reason (no prefix, no suffix), or null
 * when the text is not one the product writes or a known network error.
 */
export function reasonText(reason: string): string | null {
  const text = reason.trim();
  if (!text) return null;
  const http = /^HTTP (\d{3})$/.exec(text);
  if (http) return httpReason(Number(http[1]));
  if (TARGET_REASONS[text]) return TARGET_REASONS[text];
  for (const [pattern, sentence] of NETWORK_REASONS) {
    if (pattern.test(text)) return sentence;
  }
  return null;
}

/** Everything the log shows about one delivery. */
export function describeDelivery(delivery: DeliveryInput): DeliveryText {
  let text = (delivery.error ?? "").trim();

  const marked = text.startsWith("[TEST]");
  const test = marked || delivery.test === true;
  if (marked) text = text.slice("[TEST]".length).trim();
  if (marked && text === "OK") text = "";

  const response = responseText(delivery.statusCode);
  const label = (word: string) => (test ? `Test ${word.charAt(0).toLowerCase()}${word.slice(1)}` : word);

  if (delivery.success) {
    return { test, unsent: false, status: label("Zugestellt"), response, reason: null, followUp: null, raw: null };
  }

  if (text.startsWith("not sent:")) {
    const why = text.slice("not sent:".length).trim();
    let known: string | null = null;
    for (const [pattern, sentence] of UNSENT_REASONS) {
      const m = pattern.exec(why);
      if (m) {
        known = sentence(m);
        break;
      }
    }
    return {
      test,
      unsent: true,
      status: label("Nicht gesendet"),
      response: null,
      reason: known ?? "Die Zustellung wurde beendet, ohne dass eine Anfrage gesendet wurde.",
      followUp: null,
      raw: known || !why ? null : why,
    };
  }

  // "<reason>; <what the queue did>". A reason may contain "; " itself, so
  // only a known ending is cut off.
  let followUp: string | null = null;
  const cut = text.lastIndexOf("; ");
  if (cut !== -1) {
    const tail = text.slice(cut + 2).trim();
    for (const [pattern, sentence] of FOLLOW_UPS) {
      const m = pattern.exec(tail);
      if (m) {
        followUp = sentence(m);
        text = text.slice(0, cut).trim();
        break;
      }
    }
  }

  let reason = text ? reasonText(text) : null;
  let raw: string | null = null;
  if (!reason) {
    // Nothing stored but a status: the status says it.
    if (!text && typeof delivery.statusCode === "number") reason = httpReason(delivery.statusCode);
    else {
      reason = "Die Zustellung ist fehlgeschlagen.";
      raw = text || null;
    }
  }

  return { test, unsent: false, status: label("Fehlgeschlagen"), response, reason, followUp, raw };
}
