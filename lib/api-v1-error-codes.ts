/**
 * The error codes of the public API with their meaning, for the reference
 * page. tests/unit/api-v1-openapi.test.ts checks that no code an endpoint
 * names (lib/api-v1-openapi.ts) is missing here. One row per code or per
 * group of codes, separated by ", ".
 */
export const V1_ERRORS: { status: string; code: string; description: string }[] = [
  {
    status: "400",
    code: "INVALID_PARAMETER",
    description:
      "Ein Parameter hat einen ungültigen Wert. Das Feld parameter nennt ihn, bei Zahlen nennen min und max die Grenzen.",
  },
  {
    status: "400",
    code: "PARTY_SIZE_TOO_SMALL",
    description: "partySize ist kleiner als die kleinste Gruppe, die das Restaurant online annimmt. Das Feld min nennt sie.",
  },
  {
    status: "400",
    code: "PARTY_SIZE_TOO_LARGE",
    description: "partySize ist größer als die größte Gruppe, die das Restaurant online annimmt. Das Feld max nennt sie.",
  },
  {
    status: "400",
    code: "MISSING_PARAMETER",
    description: "Ein Parameter fehlt, den der Endpunkt braucht. Das Feld parameter nennt ihn.",
  },
  {
    status: "400",
    code: "UNKNOWN_PARAMETER",
    description: "Der Endpunkt kennt den Parameter nicht. Das Feld parameter nennt ihn.",
  },
  {
    status: "400",
    code: "INVALID_JSON",
    description: "Der Body ist kein JSON-Objekt.",
  },
  {
    status: "400",
    code: "VALIDATION_FAILED",
    description: "Felder des Body fehlen oder sind ungültig. Das Feld errors nennt je Feld den Grund, zum Beispiel guest.email.",
  },
  {
    status: "401",
    code: "UNAUTHENTICATED",
    description:
      "Kein Schlüssel oder Token, oder es ist unbekannt, widerrufen oder abgelaufen.",
  },
  {
    status: "403",
    code: "FORBIDDEN",
    description:
      "Dem Schlüssel oder Token fehlt die Berechtigung. Das Feld permission nennt sie.",
  },
  {
    status: "403",
    code: "TENANT_LOCKED",
    description: "Das Restaurant ist gesperrt.",
  },
  {
    status: "404",
    code: "NOT_FOUND",
    description:
      "Den Eintrag oder den Endpunkt gibt es nicht, oder er gehört zu einem anderen Restaurant als der Schlüssel oder das Token.",
  },
  {
    status: "400, 403",
    code: "OUTSIDE_OPENING_HOURS, RESTAURANT_CLOSED, TOO_SOON, TOO_FAR_AHEAD, DATE_IN_PAST, SAME_DAY_CLOSED, CUSTOM_FIELD_REQUIRED, BOOKING_DISABLED",
    description:
      "Die Buchungsregeln des Restaurants lassen diese Reservierung nicht zu. error sagt, welche. BOOKING_DISABLED heißt, dass online gerade gar nicht reserviert werden kann. Ein aufgebrauchtes Kontingent führt erst dazu, wenn es schon in den beiden Monaten davor nicht gereicht hat.",
  },
  {
    status: "409",
    code: "NO_TABLES_AVAILABLE, SLOT_NOT_AVAILABLE, EVENT_BLOCKED",
    description: "Zu dieser Zeit ist beim Anlegen kein Tisch frei.",
  },
  {
    status: "409",
    code: "GUARANTEE_REQUIRED",
    description:
      "Das Restaurant verlangt für diese Reservierung eine Karte oder eine Anzahlung. guarantee nennt Betrag und Bedingungen. Über die API geht das nicht, der Gast reserviert dafür auf der Buchungsseite.",
  },
  {
    status: "409",
    code: "NO_FREE_TABLE",
    description: "Zum Bestätigen oder für die geänderte Zeit oder Personenzahl ist kein Tisch frei. Die Reservierung bleibt, wie sie war.",
  },
  {
    status: "400",
    code: "NO_CHANGES",
    description: "Der Body nennt nichts, was sich ändern soll.",
  },
  {
    status: "409",
    code: "RESERVATION_CHANGED",
    description: "Jemand hat dasselbe seit Ihrer revision geändert. changed nennt die Felder, reservation den heutigen Stand.",
  },
  {
    status: "409",
    code: "OFFER_WAITS_FOR_GUEST",
    description: "Der Tisch ist einem Gast von der Warteliste angeboten (offeredUntil ist gesetzt). Annehmen kann nur der Gast, stornieren geht.",
  },
  {
    status: "409",
    code: "RESERVATION_LOCKED",
    description: "Der Gast hinterlegt gerade eine Karte oder zahlt an. Bis dahin lassen sich nur notes und occasion ändern, stornieren geht.",
  },
  {
    status: "409",
    code: "INVALID_STATUS_CHANGE",
    description: "Dieser Status kann nicht auf den jetzigen folgen. Die Felder from und to nennen beide.",
  },
  {
    status: "409",
    code: "IDEMPOTENCY_KEY_REUSED",
    description: "Der Idempotency-Key gehört schon zu einer Anfrage mit anderem Inhalt.",
  },
  {
    status: "409",
    code: "IDEMPOTENCY_IN_PROGRESS",
    description: "Die erste Anfrage mit diesem Idempotency-Key läuft noch. Wiederholen Sie die Anfrage in ein paar Sekunden.",
  },
  {
    status: "400",
    code: "WEBHOOK_URL_INVALID, WEBHOOK_URL_NOT_HTTPS, WEBHOOK_URL_NOT_PUBLIC, WEBHOOK_URL_HAS_CREDENTIALS",
    description:
      "Die Adresse des Webhooks geht nicht: Sie ist unvollständig, beginnt nicht mit https, ist nicht öffentlich erreichbar oder enthält Zugangsdaten.",
  },
  {
    status: "409",
    code: "TOO_MANY_WEBHOOKS",
    description: "Der Schlüssel hat schon so viele Webhooks, wie er haben kann. Das Feld max nennt die Zahl.",
  },
  {
    status: "405",
    code: "METHOD_NOT_ALLOWED",
    description: "Der Header Allow nennt die Methoden, die der Endpunkt kennt.",
  },
  {
    status: "429",
    code: "RATE_LIMITED",
    description:
      "Mehr als 100 Anfragen in einer Minute. Der Header Retry-After nennt die Wartezeit in Sekunden.",
  },
];
