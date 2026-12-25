import Link from "next/link";
import { z } from "zod";
import { MarketingPageShell } from "@/components/marketing/marketing-page";
import {
  ArrowLink,
  PageHeader,
  Section,
  headingClass,
  itemHeadingClass,
  textLinkClass,
} from "@/components/marketing/page-shell";
import { marketingMetadata } from "@/components/marketing/site";
import { V1_ENDPOINTS, type V1Endpoint } from "@/lib/api-v1-openapi";
import { v1CreateReservation, v1Guest, v1Reservation } from "@/lib/api-v1-schemas";
import {
  WEBHOOK_FIELDS,
  WEBHOOK_PAYLOAD_VERSION,
  sampleWebhookData,
  webhookEnvelope,
  type WebhookEvent,
} from "@/lib/webhook-payloads";

export const metadata = marketingMetadata({
  title: "API-Referenz: API, OAuth, Webhooks, Widget | platzeo.de",
  description:
    "Die API von platzeo für Reservierungen, Gäste und freie Zeiten, die Anmeldung per OAuth, ausgehende Webhooks und das Buchungs-Widget.",
  path: "/api-referenz",
});

// Everything on this page is read off the code: app/api/v1/**,
// lib/api-v1-openapi.ts, lib/permissions/{authorize,identity,oauth-scopes}.ts, app/api/oauth/**,
// lib/webhooks.ts, lib/webhook-payloads.ts and public/widget.js. Change the
// page with the code.

type Endpoint = {
  method: "GET" | "POST";
  path: string;
  description: string;
};

type ApiEndpoint = Endpoint & {
  scope: string;
  details: string[];
  response: string;
};

const authExample = `curl https://www.platzeo.de/api/v1/restaurants \\
  -H "X-API-Key: plz_live_..."`;

const scopes: { scope: string; description: string }[] = [
  {
    scope: "api.restaurants.read",
    description: "Restaurantprofil und Öffnungszeiten abrufen.",
  },
  {
    scope: "api.availability.read",
    description: "Freie Zeiten abrufen.",
  },
  {
    scope: "api.reservations.read",
    description: "Reservierungen mit den Namen der Gäste abrufen.",
  },
  {
    scope: "api.reservations.write",
    description: "Reservierungen anlegen, ändern und stornieren.",
  },
  {
    scope: "api.guests.read",
    description: "Gäste suchen und an Reservierungen Kontaktdaten, Anlass, Wünsche und eigene Antworten des Gastes sehen.",
  },
  {
    scope: "api.webhooks.manage",
    description: "Webhooks der eigenen Anwendung einrichten. Nur für API-Schlüssel.",
  },
];

const oauthScopes: { scope: string; description: string }[] = [
  { scope: "restaurants", description: "Restaurantprofil und freie Zeiten" },
  { scope: "reservations.read", description: "api.reservations.read" },
  { scope: "reservations.write", description: "api.reservations.read und api.reservations.write" },
  { scope: "guests.read", description: "api.guests.read" },
];

/** The fields of an object schema with their meaning, nested ones by their path. */
function fieldsOf(schema: z.ZodType, prefix = ""): [string, string][] {
  let inner = schema;
  while (inner instanceof z.ZodOptional || inner instanceof z.ZodNullable) inner = inner.unwrap() as z.ZodType;
  if (!(inner instanceof z.ZodObject)) return [];
  return Object.entries(inner.shape as Record<string, z.ZodType>).flatMap(([name, field]): [string, string][] => {
    const nested = fieldsOf(field, `${prefix}${name}.`);
    if (nested.length > 0) return nested;
    const optional = field instanceof z.ZodOptional ? "" : " Pflicht.";
    return [[`${prefix}${name}`, `${(field.description ?? "").replace(/\.$/, "")}.${prefix === "" || prefix === "guest." ? optional : ""}`]];
  });
}

/** The three oldest endpoints are described by hand above, the others by their schemas. */
const DESCRIBED = new Set(["/restaurants", "/restaurant/{slug}/info", "/restaurant/{slug}/availability"]);
const newerEndpoints = V1_ENDPOINTS.filter((e) => !DESCRIBED.has(e.path));

const sampleOf = sampleWebhookData("reservation.confirmed") as { reservation: object; guest: object };
const reservationSample = JSON.stringify({ ...sampleOf.reservation, guest: sampleOf.guest }, null, 2);

const createExample = `curl https://www.platzeo.de/api/v1/reservations \\
  -H "X-API-Key: plz_live_..." \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: 6f1c1b1e-0a4e-4a0b-9d6e-2f6f0a1c7b11" \\
  -d '{
    "date": "2027-04-20",
    "time": "19:30",
    "partySize": 4,
    "guest": {
      "firstName": "Anna",
      "lastName": "Beispiel",
      "email": "anna.beispiel@example.com",
      "phone": "+49 30 1234567"
    },
    "notes": "Bitte ein Tisch am Fenster."
  }'`;

const apiEndpoints: ApiEndpoint[] = [
  {
    method: "GET",
    path: "/api/v1/restaurants",
    description:
      "Das Restaurant, zu dem der Schlüssel oder das Token gehört. Die Antwort ist eine Liste mit genau einem Eintrag.",
    scope: "api.restaurants.read",
    details: [
      "plan ist starter, pro oder kette; kette steht für den Tarif, der auf platzeo.de Max heißt. primaryColor und themeMode (light, dark, auto) sind die Einstellungen der Buchungsseite.",
    ],
    response: `[
  {
    "slug": "ihr-slug",
    "name": "Ihr Restaurant",
    "plan": "pro",
    "primaryColor": "#14422b",
    "themeMode": "light"
  }
]`,
  },
  {
    method: "GET",
    path: "/api/v1/restaurant/{slug}/info",
    description: "Name, Adresse, Telefon und Öffnungszeiten.",
    scope: "api.restaurants.read",
    details: [
      "hours enthält jeden Wochentag als Text: die Zeiten des Tages, mehrere durch Komma getrennt, oder „Geschlossen“ („Closed“ auf Englisch). Endet eine Öffnungszeit nach Mitternacht, steht dort die Uhrzeit des Folgetags, zum Beispiel 17:00–01:00.",
      "Parameter lang: de oder en, die Sprache der Wörter in der Antwort. Ohne Angabe gilt die Sprache Ihrer Buchungsseite. Ein anderer Wert wird mit 400 INVALID_PARAMETER abgelehnt.",
      "address und phone sind leere Texte, wenn nichts hinterlegt ist. cuisine ist immer eine leere Liste: Eine Küchenart lässt sich in platzeo nicht hinterlegen. Der Schlüssel bleibt für ältere Versionen des WordPress-Plugins erhalten.",
    ],
    response: `{
  "name": "Ihr Restaurant",
  "address": "Musterstraße 1, 12345 Musterstadt",
  "phone": "+49 30 1234567",
  "hours": {
    "monday": "Geschlossen",
    "tuesday": "17:30–22:30",
    "wednesday": "17:30–22:30",
    "thursday": "17:30–22:30",
    "friday": "11:30–14:30, 17:30–22:30",
    "saturday": "11:30–14:30, 17:30–22:30",
    "sunday": "10:00–14:30"
  },
  "cuisine": []
}`,
  },
  {
    method: "GET",
    path: "/api/v1/restaurant/{slug}/availability",
    description: "Die nächsten freien Zeiten für eine Online-Reservierung.",
    scope: "api.availability.read",
    details: [
      "Parameter count: wie viele Zeiten Sie möchten, eine ganze Zahl von 1 bis 10. Ohne Angabe sind es 3. Parameter partySize: für wie viele Personen gesucht wird, eine ganze Zahl von der kleinsten bis zur größten Gruppe, die das Restaurant online annimmt. Ohne Angabe sind es 2, bei einer größeren kleinsten Gruppe so viele wie diese. Gesucht wird in den nächsten 7 Tagen.",
      "Ein Wert außerhalb dieser Grenzen wird mit 400 abgelehnt und nie durch einen anderen ersetzt: INVALID_PARAMETER nennt den Parameter und seine Grenzen, PARTY_SIZE_TOO_LARGE im Feld max die größte mögliche Gruppe, PARTY_SIZE_TOO_SMALL im Feld min die kleinste. Andere Parameter kennt der Endpunkt nicht (400 UNKNOWN_PARAMETER); ein Datum lässt sich nicht vorgeben. Die Antwort nennt in count und partySize, wofür sie gilt.",
      "Die Antwort enthält genau die Zeiten, die auch die Buchungsseite in den nächsten sieben Tagen für diese Personenzahl anbietet, auch für große Gruppen, die das Restaurant auf mehrere Tische verteilt.",
      "Jeder Eintrag hat date (JJJJ-MM-TT), time (HH:MM), request und maxGuests. request ist true, wenn eine Buchung für diese Personenzahl zu dieser Zeit eine Anfrage ist, die das Restaurant erst bestätigen muss: weil es alle Buchungen von Hand bestätigt oder weil die Gruppe über seiner Grenze für Sofortbuchungen liegt. maxGuests ist die größte Personenzahl, die die Buchungsseite zu dieser Zeit noch annimmt, als Buchung oder als Anfrage. Der Wert hängt nicht von partySize ab. Ist nichts frei, ist slots leer.",
      "bookingOpen ist false, wenn das Restaurant gerade keine Online-Reservierungen annimmt. slots ist dann leer.",
    ],
    response: `{
  "slots": [
    { "date": "2026-10-09", "time": "18:00", "maxGuests": 8, "request": false },
    { "date": "2026-10-09", "time": "18:30", "maxGuests": 8, "request": false },
    { "date": "2026-10-09", "time": "19:00", "maxGuests": 4, "request": false }
  ],
  "bookingOpen": true,
  "partySize": 2,
  "count": 3
}`,
  },
];

const errors: { status: string; code: string; description: string }[] = [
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
    description: "Die Buchungsregeln des Restaurants lassen diese Reservierung nicht zu. error sagt, welche.",
  },
  {
    status: "409",
    code: "NO_TABLES_AVAILABLE, SLOT_NOT_AVAILABLE, EVENT_BLOCKED",
    description: "Zu dieser Zeit ist beim Anlegen kein Tisch frei.",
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
    code: "INVALID_STATUS_CHANGE",
    description: "Dieser Status kann nicht auf den jetzigen folgen. Die Felder from und to nennen beide.",
  },
  {
    status: "409",
    code: "IDEMPOTENCY_KEY_REUSED",
    description: "Der Idempotency-Key gehört schon zu einer Anfrage mit anderem Inhalt.",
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

const errorExample = `{
  "error": "Dafür fehlt Ihnen die Berechtigung.",
  "code": "FORBIDDEN",
  "permission": "api.availability.read"
}`;

const oauthEndpoints: Endpoint[] = [
  {
    method: "GET",
    path: "https://oauth.platzeo.de/authorize",
    description:
      "Startet die Freigabe im Browser. Parameter: response_type=code, client_id, redirect_uri, code_challenge, code_challenge_method=S256, scope und optional state. Die Person meldet sich bei platzeo an und erlaubt den Zugriff auf ein Restaurant. Darf sie für mehrere Restaurants Anwendungen verbinden, wählt sie auf der Freigabeseite eines aus. Danach geht es mit code und state zu redirect_uri, bei einer Ablehnung mit error=access_denied.",
  },
  {
    method: "POST",
    path: "https://oauth.platzeo.de/token",
    description:
      "Tauscht den Code gegen Tokens: grant_type=authorization_code mit code, redirect_uri, client_id und code_verifier. Erneuert Tokens: grant_type=refresh_token mit refresh_token und client_id. Der Body ist JSON oder ein Formular. Die Antwort darf nicht zwischengespeichert werden (Cache-Control: no-store).",
  },
  {
    method: "POST",
    path: "https://oauth.platzeo.de/revoke",
    description:
      "Trennt die Verbindung, zu der das Token gehört. Das Zugriffs- oder Refresh-Token steht im Header Authorization: Bearer oder im Formularfeld token. Ohne Token antwortet der Endpunkt mit 401, mit einem unbekannten oder schon widerrufenen mit 200.",
  },
];

const tokenExample = `curl https://oauth.platzeo.de/token \\
  -d grant_type=authorization_code \\
  -d client_id=wordpress-plugin \\
  -d code=... \\
  -d code_verifier=... \\
  --data-urlencode "redirect_uri=https://ihre-website.de/wp-admin/admin-post.php?action=platzeo_oauth_callback"

{
  "access_token": "plz_at_...",
  "refresh_token": "plz_rt_...",
  "token_type": "Bearer",
  "expires_in": 3600,
  "scope": "restaurants"
}`;

const webhookEvents: { event: WebhookEvent; description: string }[] = [
  { event: "reservation.created", description: "Reservierung erstellt, online oder vom Team" },
  {
    event: "reservation.updated",
    description: "Tag, Uhrzeit, Personenzahl, Tisch oder Wünsche geändert. Nicht bei einem Statuswechsel, der ein eigenes Ereignis hat.",
  },
  {
    event: "reservation.confirmed",
    description: "Reservierung bestätigt: sofort beim Anlegen, durch das Restaurant oder durch den Link in der E-Mail an den Gast",
  },
  { event: "reservation.cancelled", description: "Reservierung storniert oder Anfrage abgelehnt. cancelledBy nennt, durch wen." },
  { event: "reservation.seated", description: "Gast am Tisch" },
  { event: "reservation.completed", description: "Besuch abgeschlossen" },
  { event: "reservation.no_show", description: "Gast nicht erschienen" },
  { event: "guest.created", description: "Neuer Gast" },
  { event: "guest.updated", description: "Gast geändert" },
  { event: "waitlist.created", description: "Ein Gast steht auf der Warteliste eines vollen Tages" },
  { event: "waitlist.offered", description: "Dem Gast ist ein Tisch angeboten, der bis zu seiner Antwort gehalten wird" },
  { event: "waitlist.booked", description: "Der Gast hat den Tisch angenommen. Dazu kommen reservation.created und reservation.confirmed." },
  { event: "waitlist.removed", description: "Eintrag gelöscht. removedBy nennt, durch wen: guest oder restaurant." },
  { event: "event_signup.created", description: "Anmeldung zu einer Veranstaltung" },
  { event: "event_signup.updated", description: "Anmeldung geändert, auch bestätigt" },
  { event: "event_signup.cancelled", description: "Anmeldung storniert. cancelledBy nennt, durch wen." },
  { event: "resource_booking.created", description: "Aktivität gebucht" },
  { event: "resource_booking.updated", description: "Buchung einer Aktivität geändert, auch bestätigt" },
  { event: "resource_booking.cancelled", description: "Buchung einer Aktivität storniert. cancelledBy nennt, durch wen." },
  { event: "payment.card_saved", description: "Gast hat zu einer Reservierung eine Karte hinterlegt" },
  { event: "payment.paid", description: "Gast hat eine Anzahlung, eine Veranstaltung oder eine Aktivität bezahlt" },
  { event: "payment.collected", description: "Gebühr für No-Show oder späte Absage eingezogen" },
  { event: "payment.refunded", description: "Betrag ganz oder zum Teil erstattet" },
  { event: "payment.disputed", description: "Gast hat eine Zahlung bei seiner Bank beanstandet" },
  { event: "loyalty.card.created", description: "Treuekarte erstellt" },
  { event: "loyalty.stamp.added", description: "Stempel oder Punkte gutgeschrieben" },
  { event: "loyalty.reward.redeemed", description: "Belohnung eingelöst" },
];

// Built by the functions that build real deliveries (lib/webhook-payloads.ts),
// so the examples cannot show a field that is never sent.
const sampleData = (event: WebhookEvent) => JSON.stringify({ data: sampleWebhookData(event) }, null, 2);

const webhookDataExamples: { event: WebhookEvent; body: string }[] = (
  ["reservation.cancelled", "guest.created", "waitlist.offered", "event_signup.created", "resource_booking.created", "payment.paid", "loyalty.stamp.added", "loyalty.reward.redeemed"] as const
).map((event) => ({ event, body: sampleData(event) }));

const webhookFieldGroups: { title: string; note: string; fields: Record<string, string> }[] = [
  {
    title: "data.reservation",
    note: "In allen Ereignissen, die mit reservation. beginnen.",
    fields: WEBHOOK_FIELDS.reservation,
  },
  {
    title: "data.guest",
    note: "In allen Reservierungs- und Gast-Ereignissen. Bei einer Reservierung ist guest null, wenn es Laufkundschaft ohne Namen ist.",
    fields: WEBHOOK_FIELDS.guest,
  },
  {
    title: "data.guest, zusätzlich",
    note: "Nur in guest.created und guest.updated.",
    fields: WEBHOOK_FIELDS.guestProfile,
  },
  {
    title: "data.entry",
    note: "In allen Ereignissen, die mit waitlist. beginnen. data.guest hat dort keine id: Der Gast steht noch nicht in der Gästeliste. waitlist.offered und waitlist.booked tragen auch data.reservation.",
    fields: WEBHOOK_FIELDS.entry,
  },
  {
    title: "data.signup",
    note: "In allen Ereignissen, die mit event_signup. beginnen. data.guest hat dort keine id: Eine Anmeldung hat eigene Kontaktdaten.",
    fields: WEBHOOK_FIELDS.signup,
  },
  {
    title: "data.event",
    note: "Die Veranstaltung zur Anmeldung.",
    fields: WEBHOOK_FIELDS.event,
  },
  {
    title: "data.booking",
    note: "In allen Ereignissen, die mit resource_booking. beginnen.",
    fields: WEBHOOK_FIELDS.booking,
  },
  {
    title: "data.resource",
    note: "Die gebuchte Aktivität.",
    fields: WEBHOOK_FIELDS.resource,
  },
  {
    title: "data.payment",
    note: "In allen Ereignissen, die mit payment. beginnen. data.amount ist der Betrag, um den es geht, in Cent.",
    fields: WEBHOOK_FIELDS.payment,
  },
  {
    title: "data.voucher",
    note: "In allen Ereignissen, die mit voucher. beginnen. data.amount ist der Betrag, um den es geht, in Cent. Der Code des Gutscheins wird nie gesendet.",
    fields: WEBHOOK_FIELDS.voucher,
  },
  {
    title: "data.card",
    note: "In allen Ereignissen, die mit loyalty. beginnen. Der QR-Code der Karte wird nie gesendet.",
    fields: WEBHOOK_FIELDS.card,
  },
];

const webhookExample = `POST /ihr-endpunkt
Content-Type: application/json
User-Agent: platzeo-Webhooks/1.0
X-platzeo-Event: reservation.created
X-platzeo-Delivery: 0b6f6a52-6c1e-4c0e-9a51-3d8f3f1f2a77
X-platzeo-Attempt: 1
X-platzeo-Timestamp: 1791475200
X-platzeo-Signature: t=1791475200,v1=5d41...
X-platzeo-Payload-Version: ${WEBHOOK_PAYLOAD_VERSION}

${JSON.stringify(
  webhookEnvelope({
    id: "0b6f6a52-6c1e-4c0e-9a51-3d8f3f1f2a77",
    event: "reservation.created",
    timestamp: 1791475200,
    restaurantId: "9b206577-1a4b-4497-9378-48b66f49c18c",
    data: sampleWebhookData("reservation.created"),
  }),
  null,
  2,
)}`;

const widgetSnippet = `<div data-platzeo-booking="ihr-slug"></div>
<script async src="https://platzeo.de/widget.js"></script>`;

const widgetOptionsSnippet = `<div
  data-platzeo-booking="ihr-slug"
  data-theme="auto"
  data-primary="#14422b"
  data-lang="de"
  data-compact="1"
  data-id="reservierung"
></div>`;

const iframeSnippet = `<iframe
  data-platzeo-embed
  src="https://ihr-slug.platzeo.de/embed?id=reservierung&theme=auto"
  title="Reservierung"
  style="width:100%;border:0;min-height:560px"
></iframe>
<script async src="https://platzeo.de/widget.js"></script>`;

const eventsSnippet = `document.addEventListener("platzeo:booking-confirmed", (e) => {
  // e.detail = { id, slug, step: "done", status }
  // status: "confirmed" | "pending" | "unverified"
  if (e.detail.status === "confirmed") {
    gtag("event", "reservation", { restaurant: e.detail.slug });
  }
});
document.addEventListener("platzeo:step-changed", (e) => {
  // e.detail.step: "datetime" | "guest" | "confirm" | "done"
});`;

const widgetAttributes: { attr: string; values: string; description: string }[] = [
  { attr: "data-platzeo-booking", values: "Slug", description: "Ihr Restaurant-Slug (Pflicht): Kleinbuchstaben, Ziffern und Bindestriche, wie in https://<slug>.platzeo.de. Bei jedem anderen Wert bindet der Loader nichts ein und meldet das in der Browser-Konsole." },
  { attr: "data-theme", values: "light · dark · auto", description: "Überschreibt das Theme der Buchungsseite. auto folgt der Systemeinstellung des Gastes." },
  { attr: "data-primary", values: "#rrggbb", description: "Überschreibt die Primärfarbe. Nur sechsstellige Hex-Werte; alles andere wird ignoriert, ebenso eine Farbe, die sich vom Hintergrund des Formulars nicht abhebt (etwa Weiß im hellen Theme)." },
  { attr: "data-lang", values: "de · en", description: "Sprache des Formulars. Ohne Angabe gilt die Sprache Ihrer Buchungsseite." },
  { attr: "data-compact", values: "1", description: "Blendet den Hero (Logo, Begrüßungstext) aus." },
  { attr: "data-seamless", values: "1", description: "Transparenter Hintergrund, keine äußere Karte. Das Theme richtet sich dann nach dem Hintergrund Ihrer Seite und nicht nach dem Gerät des Gastes, solange data-theme nicht light oder dark vorgibt. Erkennt der Loader nicht, ob Ihre Seite hell oder dunkel ist (ein Hintergrundbild ohne Hintergrundfarbe, ein Verlauf von hell nach dunkel), behält das Widget seinen eigenen Hintergrund und meldet das in der Browser-Konsole. Mit data-theme light oder dark wird es dann durchsichtig." },
  { attr: "data-sections", values: "activities · events · all", description: "Zeigt unter dem Tischformular zusätzlich Ihre Aktivitäten, Ihre Veranstaltungen oder beides (mit Komma getrennt oder all). Standard: nur das Tischformular." },
  { attr: "data-id", values: "Text", description: "Instanz-ID für Events, Standard platzeo-1, platzeo-2 … Je Seite eindeutig, höchstens 64 Zeichen." },
  { attr: "data-min-height", values: "px", description: "Höhe des iFrames, bis es seine eigene Höhe meldet. Standard 560." },
  { attr: "data-scroll-offset", values: "px", description: "Platz, der oben frei bleibt, wenn die Seite nach einem Schritt an den Anfang des Formulars springt, zum Beispiel die Höhe einer fixierten Kopfzeile. scroll-margin-top auf dem Container wirkt genauso." },
];

const widgetApiSnippet = `<div id="reservierung"></div>
<script>
  (window.platzeoReady = window.platzeoReady || []).push(function (Platzeo) {
    Platzeo.mount("#reservierung", "ihr-slug", { lang: "de", sections: "events" });
  });
</script>
<script async src="https://platzeo.de/widget.js"></script>`;

const widgetCspSnippet = `Content-Security-Policy: script-src https://platzeo.de; frame-src https://ihr-slug.platzeo.de`;

/*
 * Layout (DESIGN.md §7): every part of the reference is a section on the
 * three-column grid. Its first child, the heading with a short introduction,
 * sits on the first column; everything after it on the other two. Lists are
 * rows separated by whitespace, without boxes or dividers; only code is set
 * on a dark block.
 */
const apiSection =
  "marketing-gutter grid scroll-mt-24 grid-cols-1 items-start gap-x-8 gap-y-6 pb-[72px] lg:grid-cols-3 lg:pb-32 [&>*]:min-w-0 lg:[&>*]:col-span-2 lg:[&>*]:col-start-2 lg:[&>*:first-child]:col-span-1 lg:[&>*:first-child]:col-start-1";
const inlineCode =
  "rounded bg-[var(--color-surface-container-low)] px-1.5 py-0.5 font-mono text-[0.875em] text-[var(--color-on-surface)] [overflow-wrap:anywhere]";
const codeBlock =
  "overflow-x-auto rounded-md bg-[var(--color-inverse-surface)] p-4 font-mono text-sm leading-relaxed text-[var(--color-inverse-on-surface)]";
const rowList = "flex max-w-[784px] flex-col gap-4";
const row = "flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-6";
const rowKey =
  "flex-shrink-0 font-mono text-[0.9375rem] font-medium text-[var(--color-on-surface)] [overflow-wrap:anywhere] sm:w-60";
const methodText = "font-mono text-[0.9375rem] font-bold text-[var(--color-on-surface-variant)]";
const sectionTitle = headingClass;
const sectionText = "mt-3.5 lg:mt-[18px]";
const subTitle = itemHeadingClass;
const bodyText = "max-w-[720px]";
const blockClass = "flex flex-col gap-3";

function FieldRows({ fields }: { fields: [string, string][] }) {
  return (
    <div className={rowList}>
      {fields.map(([name, meaning]) => (
        <div key={name} className={row}>
          <code className={rowKey}>{name}</code>
          <p>{meaning}</p>
        </div>
      ))}
    </div>
  );
}

/** An endpoint as its schemas describe it (lib/api-v1-openapi.ts). */
function EndpointBlock({ endpoint: e }: { endpoint: V1Endpoint }) {
  const body = e.body ? fieldsOf(e.body) : [];
  const required = e.body === v1CreateReservation || e.path === "/webhooks";
  return (
    <div className={`${blockClass} pb-4`}>
      <h3 className="flex flex-wrap items-baseline gap-x-3">
        <span className={methodText}>{e.method}</span>
        <code className="font-mono text-lg font-bold text-[var(--color-primary)] [overflow-wrap:anywhere]">
          /api/v1{e.path}
        </code>
      </h3>
      <p className={bodyText}>
        {e.description} Berechtigung: <code className={inlineCode}>{e.scope}</code>.
      </p>
      {e.query && (
        <>
          <p className={bodyText}>Parameter:</p>
          <FieldRows fields={Object.entries(e.query.shape).map(([name, field]) => [name, (field as z.ZodType).description ?? ""])} />
        </>
      )}
      {body.length > 0 && (
        <>
          <p className={bodyText}>Felder des Body:</p>
          <FieldRows fields={required ? body : body.map(([name, meaning]) => [name, meaning.replace(" Pflicht.", "")])} />
        </>
      )}
    </div>
  );
}

function EndpointRows({ endpoints }: { endpoints: Endpoint[] }) {
  return (
    <div className="flex max-w-[784px] flex-col gap-6">
      {endpoints.map((e) => (
        <div key={`${e.method}-${e.path}`} className="flex flex-col gap-1">
          <p className="flex flex-wrap items-baseline gap-x-3">
            <span className={methodText}>{e.method}</span>
            <code className="font-mono text-[0.9375rem] font-medium text-[var(--color-on-surface)] [overflow-wrap:anywhere]">
              {e.path}
            </code>
          </p>
          <p>{e.description}</p>
        </div>
      ))}
    </div>
  );
}

export default function ApiRefPage() {
  return (
    <MarketingPageShell>
      <PageHeader
        title="API-Referenz"
        subtitle="Was Sie heute anbinden können: eine API für Reservierungen, Gäste und freie Zeiten, die Anmeldung per OAuth, ausgehende Webhooks und das Buchungs-Widget."
      />

          <div className={apiSection}>
            <h2 className={sectionTitle}>Basis-URL</h2>
            <pre className={codeBlock}>https://www.platzeo.de/api/v1</pre>
            <p className={bodyText}>
              Jede Anfrage gilt für genau ein Restaurant. Die Beschreibung aller Endpunkte für
              Werkzeuge und Codegeneratoren gibt es als{" "}
              <a href="/api/v1/openapi.json" className={textLinkClass}>
                OpenAPI-Datei
              </a>
              .
            </p>
          </div>

          <div id="authentifizierung" className={apiSection}>
            <div>
              <h2 className={sectionTitle}>Authentifizierung</h2>
              <p className={sectionText}>
                Jede Anfrage braucht einen API-Schlüssel oder ein OAuth-Zugriffstoken.
              </p>
            </div>
            <div className={blockClass}>
              <h3 className={subTitle}>API-Schlüssel</h3>
              <p className={bodyText}>
                Senden Sie den Schlüssel im Header{" "}
                <code className={inlineCode}>X-API-Key</code>. Im Header{" "}
                <code className={inlineCode}>Authorization</code> wird er nicht angenommen.
                Schlüssel beginnen mit <code className={inlineCode}>plz_live_</code> und
                werden im Admin unter{" "}
                <Link href="/admin/settings/api-keys" className={textLinkClass}>
                  Einstellungen, Verbindungen, API-Schlüssel
                </Link>{" "}
                erstellt. Ein Schlüssel gehört zu genau einem Restaurant, trägt die
                Berechtigungen, die Sie ihm geben, und kann ein Ablaufdatum haben. platzeo
                zeigt ihn nur einmal an, direkt nach dem Erstellen. Ein widerrufener oder
                abgelaufener Schlüssel wird mit 401 abgelehnt.
              </p>
              <pre className={codeBlock}>{authExample}</pre>
            </div>
            <div className={blockClass}>
              <h3 className={subTitle}>OAuth-Zugriffstoken</h3>
              <p className={bodyText}>
                Ein Token aus dem{" "}
                <a href="#oauth" className={textLinkClass}>
                  OAuth-Ablauf
                </a>{" "}
                senden Sie als{" "}
                <code className={inlineCode}>Authorization: Bearer plz_at_...</code>. Es gilt
                für das Restaurant, für das es freigegeben wurde.
              </p>
            </div>
          </div>

          <div id="berechtigungen" className={apiSection}>
            <h2 className={sectionTitle}>Berechtigungen</h2>
            <p className={bodyText}>
              Ein Schlüssel braucht die Berechtigung des Endpunkts, den er aufruft. Ein neuer
              Schlüssel bekommt nur, was Sie auswählen.
            </p>
            <div className={rowList}>
              {scopes.map((s) => (
                <div key={s.scope} className={row}>
                  <code className={rowKey}>{s.scope}</code>
                  <p>{s.description}</p>
                </div>
              ))}
            </div>
            <p className={bodyText}>
              Bei OAuth fragt die Anwendung nach Umfängen, mehrere durch Leerzeichen getrennt:
            </p>
            <div className={rowList}>
              {oauthScopes.map((s) => (
                <div key={s.scope} className={row}>
                  <code className={rowKey}>{s.scope}</code>
                  <p>{s.description}</p>
                </div>
              ))}
            </div>
            <p className={bodyText}>
              Den alten Umfang <code className={inlineCode}>reservations</code> dürfen Sie mit
              anfragen, er öffnet aber keinen Endpunkt und gehört nicht zur Freigabe. Welchen Umfang ein Token trägt, steht im Feld{" "}
              <code className={inlineCode}>scope</code> der Token-Antwort. Eine Anfrage nur
              nach <code className={inlineCode}>reservations</code> und jeder andere Name
              werden mit <code className={inlineCode}>invalid_scope</code> abgelehnt.
            </p>
          </div>

          <div id="endpunkte" className={apiSection}>
            <h2 className={sectionTitle}>Endpunkte</h2>
            {apiEndpoints.map((e) => (
              <div key={e.path} className={`${blockClass} pb-4`}>
                <h3 className="flex flex-wrap items-baseline gap-x-3">
                  <span className={methodText}>{e.method}</span>
                  <code className="font-mono text-lg font-bold text-[var(--color-primary)] [overflow-wrap:anywhere]">
                    {e.path}
                  </code>
                </h3>
                <p className={bodyText}>
                  {e.description} Berechtigung: <code className={inlineCode}>{e.scope}</code>.
                </p>
                {e.details.map((d) => (
                  <p key={d} className={bodyText}>
                    {d}
                  </p>
                ))}
                <pre className={codeBlock}>{e.response}</pre>
              </div>
            ))}
            <p className={bodyText}>
              <code className={inlineCode}>{"{slug}"}</code> ist der Slug Ihres Restaurants,
              also der Teil vor <code className={inlineCode}>.platzeo.de</code> in der Adresse
              Ihrer Buchungsseite. Mit einem anderen Slug antwortet die API mit 404.
            </p>
          </div>

          <div id="reservierungen" className={apiSection}>
            <div>
              <h2 className={sectionTitle}>Reservierungen, Gäste und Webhooks</h2>
            </div>
            {newerEndpoints.map((e) => (
              <EndpointBlock key={`${e.method} ${e.path}`} endpoint={e} />
            ))}
            <div className={blockClass}>
              <h3 className={subTitle}>Eine Reservierung anlegen</h3>
              <pre className={codeBlock}>{createExample}</pre>
              <p className={bodyText}>
                Senden Sie im Header <code className={inlineCode}>Idempotency-Key</code> je Reservierung eine eigene
                Kennung mit, zum Beispiel eine UUID. Kommt dieselbe Anfrage innerhalb von 24 Stunden noch einmal an,
                legt platzeo keine zweite Reservierung an und antwortet mit der ersten und dem Header{" "}
                <code className={inlineCode}>Idempotency-Replayed: true</code>. Eine abgelehnte Anfrage verbraucht die
                Kennung nicht.
              </p>
              <p className={bodyText}>
                Muss das Restaurant die Reservierung noch bestätigen, ist ihr Status{" "}
                <code className={inlineCode}>pending</code>. Muss der Gast seine E-Mail-Adresse bestätigen, ist
                zusätzlich <code className={inlineCode}>verificationRequired</code> gleich{" "}
                <code className={inlineCode}>true</code>.
              </p>
            </div>
            <div className={blockClass}>
              <h3 className={subTitle}>Felder einer Reservierung</h3>
              <FieldRows fields={fieldsOf(v1Reservation, "").map(([k, v]) => [k, v.replace(" Pflicht.", "")])} />
              <pre className={codeBlock}>{reservationSample}</pre>
              <p className={bodyText}>
                <code className={inlineCode}>revision</code> steigt mit jeder Änderung. Senden Sie die gelesene
                beim Ändern und Stornieren mit: Hat inzwischen jemand dasselbe Feld oder die Zeit geändert, kommt 409{" "}
                <code className={inlineCode}>RESERVATION_CHANGED</code>, und nichts ist überschrieben. Eine Änderung an anderen Feldern gilt auch mit einer
                alten <code className={inlineCode}>revision</code>.
              </p>
            </div>
            <div className={blockClass}>
              <h3 className={subTitle}>Felder eines Gastes</h3>
              <FieldRows fields={fieldsOf(v1Guest, "").map(([k, v]) => [k, v.replace(" Pflicht.", "")])} />
            </div>
            <div className={blockClass}>
              <h3 className={subTitle}>Änderungen abholen</h3>
              <p className={bodyText}>
                Mit <code className={inlineCode}>updatedSince</code> liefert die Liste, was seit einem Zeitpunkt
                angelegt oder geändert wurde, auch Stornierungen. Nehmen Sie für die nächste Abfrage den Beginn der
                letzten, eine Minute zurückgerechnet, und verarbeiten Sie jede{" "}
                <code className={inlineCode}>id</code> mit derselben{" "}
                <code className={inlineCode}>revision</code> nur einmal. Schneller geht es mit einem{" "}
                <a href="#webhooks" className={textLinkClass}>
                  Webhook
                </a>
                .
              </p>
            </div>
          </div>

          <div id="fehler" className={apiSection}>
            <h2 className={sectionTitle}>Fehler und Limit</h2>
            <p className={bodyText}>
              Fehler kommen als JSON mit einem deutschen Satz im Feld{" "}
              <code className={inlineCode}>error</code> und einem festen{" "}
              <code className={inlineCode}>code</code>, an dem Ihr Programm den Fall erkennt. Das
              Limit liegt bei 100 Anfragen pro Minute je API-Schlüssel, bei OAuth je Person. Keine
              Antwort der API darf zwischengespeichert werden (
              <code className={inlineCode}>Cache-Control: no-store</code>).
            </p>
            <div className={rowList}>
              {errors.map((e) => (
                <div
                  key={`${e.status}-${e.code}`}
                  className={row}
                >
                  <code className={rowKey}>
                    {e.status}
                    {e.code ? ` ${e.code}` : ""}
                  </code>
                  <p>{e.description}</p>
                </div>
              ))}
            </div>
            <pre className={codeBlock}>{errorExample}</pre>
          </div>

          <div id="oauth" className={apiSection}>
            <div>
              <h2 className={sectionTitle}>OAuth 2.0</h2>
              <p className={sectionText}>
                Anwendungen, die im Namen einer Person auf ein Restaurant zugreifen, nutzen den
                Authorization-Code-Ablauf mit PKCE. Es gibt kein Client-Secret, dafür ist PKCE
                mit S256 Pflicht. Clients registriert platzeo. Das WordPress-Plugin ist der
                Client <code className={inlineCode}>wordpress-plugin</code>.
              </p>
            </div>
            <EndpointRows endpoints={oauthEndpoints} />
            <pre className={codeBlock}>{tokenExample}</pre>
            <p className={bodyText}>
              Der Code gilt fünf Minuten, nur einmal und nur für den Client und die{" "}
              <code className={inlineCode}>redirect_uri</code>, mit denen er angefordert wurde.
              Ein Zugriffstoken gilt eine Stunde. Beim Erneuern erhalten Sie ein neues Paar aus
              Zugriffs- und Refresh-Token, das alte ist danach ungültig.
            </p>
            <p className={bodyText}>
              Ein Refresh-Token gilt für genau einen Tausch. Erneuern zwei Anfragen im selben
              Moment mit demselben Token, bekommt eine das neue Paar und die andere 409 mit{" "}
              <code className={inlineCode}>temporarily_unavailable</code>: Die Verbindung
              besteht weiter, verwenden Sie das Paar der ersten Anfrage. Wird ein schon
              getauschtes Refresh-Token später als eine Minute nach dem Tausch noch einmal
              vorgelegt, ist eine Kopie im Umlauf. platzeo beendet dann die ganze Verbindung
              und antwortet mit <code className={inlineCode}>invalid_grant</code>.
            </p>
            <p className={bodyText}>
              Auf <code className={inlineCode}>oauth.platzeo.de</code> sind{" "}
              <code className={inlineCode}>/authorize</code>,{" "}
              <code className={inlineCode}>/token</code> und{" "}
              <code className={inlineCode}>/revoke</code> Kurzformen von{" "}
              <code className={inlineCode}>/api/oauth/authorize</code>,{" "}
              <code className={inlineCode}>/api/oauth/token</code> und{" "}
              <code className={inlineCode}>/api/oauth/revoke</code>.
            </p>
            <p className={bodyText}>
              <code className={inlineCode}>redirect_uri</code> muss genau einer registrierten
              Adresse entsprechen. Für das WordPress-Plugin ist die Adresse{" "}
              <code className={inlineCode}>
                /wp-admin/admin-post.php?action=platzeo_oauth_callback
              </code>{" "}
              jeder Website mit https erlaubt, für lokale Installationen auch mit http auf{" "}
              <code className={inlineCode}>localhost</code>,{" "}
              <code className={inlineCode}>127.0.0.1</code> und{" "}
              <code className={inlineCode}>[::1]</code>. Die Freigabeseite nennt den Host
              dieser Website. Ist die Anfrage fehlerhaft, zeigt platzeo der Person eine Seite
              mit dem Weg zurück und übergibt Ihrer Anwendung den Fehler an{" "}
              <code className={inlineCode}>redirect_uri</code> (
              <code className={inlineCode}>invalid_scope</code>,{" "}
              <code className={inlineCode}>invalid_request</code>,{" "}
              <code className={inlineCode}>unsupported_response_type</code>). Nur bei einem
              unbekannten Client oder einer nicht erlaubten{" "}
              <code className={inlineCode}>redirect_uri</code> leitet platzeo nirgendwohin.
            </p>
            <p className={bodyText}>
              Freigeben kann, wer im Restaurant externe Anwendungen verbinden darf: Inhaberinnen,
              Inhaber und die Restaurantleitung, dazu eigene Rollen mit diesem Recht. Wer es
              nicht darf, sieht eine Seite, die das erklärt, und kommt von dort mit{" "}
              <code className={inlineCode}>error=access_denied</code> zurück zu Ihrer Anwendung.
              Das Token kann nie mehr als die Person, die freigegeben hat.
            </p>
            <p className={bodyText}>
              Eine Verbindung endet, wenn Ihre Anwendung sie widerruft, wenn jemand sie im Admin
              unter{" "}
              <Link href="/admin/settings/connected-apps" className={textLinkClass}>
                Einstellungen → Verbindungen → Verbundene Anwendungen
              </Link>{" "}
              trennt, wenn die Person, die freigegeben hat, das Team des Restaurants verlässt
              oder ihr Passwort ändert, und nach zwölf Monaten ohne Nutzung (kein API-Aufruf und
              kein Erneuern). Danach antwortet die API mit 401 und der Token-Endpunkt mit{" "}
              <code className={inlineCode}>invalid_grant</code>; die Person muss neu verbinden.
              Fehler des Token-Endpunkts kommen mit Status 400 (409 im Fall oben) und den
              Feldern <code className={inlineCode}>error</code> und{" "}
              <code className={inlineCode}>error_description</code>.
            </p>
          </div>

          <div id="webhooks" className={apiSection}>
            <div>
              <h2 className={sectionTitle}>Webhooks</h2>
              <p className={sectionText}>
                platzeo ruft Ihre Adresse auf, wenn im Restaurant etwas passiert. Webhooks
                richten Sie im Admin unter <em>Einstellungen, Verbindungen, Webhooks</em> ein: Adresse,
                Ereignisse, eigene Header, Zeitlimit und Wiederholungen. Eine Anwendung mit
                API-Schlüssel kann ihre Webhooks über die API selbst einrichten. Die Adresse muss öffentlich erreichbar sein und https verwenden.
              </p>
            </div>
            <div className={rowList}>
              {webhookEvents.map((e) => (
                <div key={e.event} className={row}>
                  <code className={rowKey}>{e.event}</code>
                  <p>{e.description}</p>
                </div>
              ))}
            </div>
            <div className={blockClass}>
              <h3 className={subTitle}>Anfrage</h3>
              <pre className={codeBlock}>{webhookExample}</pre>
              <p className={bodyText}>
                <code className={inlineCode}>version</code> ist die Version der Inhalte, zurzeit{" "}
                {WEBHOOK_PAYLOAD_VERSION}. Sie steht auch im Header{" "}
                <code className={inlineCode}>X-platzeo-Payload-Version</code>. Neue Felder können
                jederzeit dazukommen. Fällt ein Feld weg oder ändert es seine Bedeutung, steigt
                die Version. Mit der Einstellung „Raw (nur Daten)“ besteht der Body nur aus dem
                Inhalt von <code className={inlineCode}>data</code>. Statt POST können Sie PUT
                oder PATCH wählen.
              </p>
            </div>
            <div className={blockClass}>
              <h3 className={subTitle}>Inhalt der Ereignisse</h3>
              <p className={bodyText}>
                Gesendet werden genau die folgenden Felder. Reservierungs-Ereignisse tragen{" "}
                <code className={inlineCode}>data.reservation</code> und{" "}
                <code className={inlineCode}>data.guest</code>,{" "}
                <code className={inlineCode}>reservation.cancelled</code> dazu{" "}
                <code className={inlineCode}>cancelledBy</code>:{" "}
                <code className={inlineCode}>guest</code> (über den Link in der E-Mail),{" "}
                <code className={inlineCode}>restaurant</code> oder{" "}
                <code className={inlineCode}>expired</code> (die E-Mail-Adresse wurde nicht
                rechtzeitig bestätigt). Gast-Ereignisse tragen{" "}
                <code className={inlineCode}>data.guest</code>. Treue-Ereignisse tragen{" "}
                <code className={inlineCode}>data.card</code>,{" "}
                <code className={inlineCode}>loyalty.stamp.added</code> dazu{" "}
                <code className={inlineCode}>delta</code> (gutgeschriebene Stempel oder Punkte),{" "}
                <code className={inlineCode}>loyalty.reward.redeemed</code>{" "}
                <code className={inlineCode}>delta</code> (abgezogen, negativ) und{" "}
                <code className={inlineCode}>reward</code> mit{" "}
                <code className={inlineCode}>id</code> und{" "}
                <code className={inlineCode}>title</code>;{" "}
                <code className={inlineCode}>id</code> ist{" "}
                <code className={inlineCode}>null</code> bei einem Stempelprogramm, dessen
                Belohnung keine eigene Kennung hat.
              </p>
              {webhookFieldGroups.map((group) => (
                <div key={group.title}>
                  <p className={bodyText}>
                    <code className={inlineCode}>{group.title}</code>: {group.note}
                  </p>
                  <div className={rowList}>
                    {Object.entries(group.fields).map(([name, meaning]) => (
                      <div key={name} className={row}>
                        <code className={rowKey}>{name}</code>
                        <p>{meaning}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              {webhookDataExamples.map((example) => (
                <div key={example.event}>
                  <p className={bodyText}>
                    <code className={inlineCode}>{example.event}</code>
                  </p>
                  <pre className={codeBlock}>{example.body}</pre>
                </div>
              ))}
            </div>
            <div className={blockClass}>
              <h3 className={subTitle}>Welche Ereignisse eine Änderung sendet</h3>
              <p className={bodyText}>
                Ändert eine Reservierung ihren Status, kommt genau ein Ereignis, das des neuen
                Status. <code className={inlineCode}>reservation.updated</code> kommt dann
                nicht zusätzlich. Beginnt eine Reservierung in einem Status mit eigenem Ereignis,
                folgt es direkt auf <code className={inlineCode}>reservation.created</code>: bei
                einer sofort bestätigten Online-Buchung und einer vom Team eingetragenen
                Reservierung <code className={inlineCode}>reservation.confirmed</code>, bei
                Laufkundschaft <code className={inlineCode}>reservation.seated</code>. Wer alle
                bestätigten Reservierungen braucht, abonniert also nur{" "}
                <code className={inlineCode}>reservation.confirmed</code>.
              </p>
              <p className={bodyText}>
                Gehören mehrere Ereignisse zu einer Aktion, sendet platzeo sie nacheinander in
                fester Reihenfolge: erst der Gast, dann{" "}
                <code className={inlineCode}>reservation.created</code>, dann der Status. Eine
                Wiederholung nach einem Fehlschlag kann später ankommen als das nächste Ereignis.
              </p>
            </div>
            <div className={blockClass}>
              <h3 className={subTitle}>Test</h3>
              <p className={bodyText}>
                „Testereignis senden“ im Admin schickt ein Beispiel des ersten Ereignisses, das
                der Webhook abonniert hat, mit erfundenen Daten in genau der Form oben. Der Body
                trägt zusätzlich <code className={inlineCode}>&quot;test&quot;: true</code> (im
                Format „raw“ steht es neben den Daten), die Anfrage den Header <code className={inlineCode}>X-platzeo-Test: true</code>.
                Prüfen Sie eines von beiden, bevor Sie die Daten verarbeiten. Ein Test wird
                nicht wiederholt und zählt im Admin nicht zu den zugestellten oder
                fehlgeschlagenen Ereignissen.
              </p>
            </div>
            <div className={blockClass}>
              <h3 className={subTitle}>Signatur</h3>
              <p className={bodyText}>
                Jeder Webhook hat ein Secret, das mit{" "}
                <code className={inlineCode}>whsec_</code> beginnt. Der Wert{" "}
                <code className={inlineCode}>v1</code> im Header{" "}
                <code className={inlineCode}>X-platzeo-Signature</code> ist der HMAC-SHA256
                über <code className={inlineCode}>{"<timestamp>.<body>"}</code> mit diesem
                Secret, hexadezimal geschrieben. Rechnen Sie mit dem Body genau so, wie er
                ankommt.
              </p>
            </div>
            <div className={blockClass}>
              <h3 className={subTitle}>Zustellung</h3>
              <p className={bodyText}>
                Als zugestellt gilt eine Antwort mit Status 2xx innerhalb des Zeitlimits (10
                Sekunden, einstellbar von 1 bis 30). Weiterleitungen folgt platzeo nicht.
                Schlägt ein Versuch fehl, wiederholt platzeo die Zustellung nach 1 Minute, 5
                Minuten, 30 Minuten und 2 Stunden, danach alle 6 Stunden. Voreingestellt sind
                drei Wiederholungen, einstellbar sind 0 bis 10. Nach der letzten stellt platzeo
                das Ereignis nicht erneut zu. Das Protokoll im Admin zeigt jeden Versuch, und eine
                Zustellung lässt sich dort 30 Tage lang von Hand noch einmal senden, mit derselben
                Zustell-ID.
              </p>
              <p className={bodyText}>
                Alle Versuche einer Zustellung haben dieselbe Zustell-ID (
                <code className={inlineCode}>id</code> im Body, Header{" "}
                <code className={inlineCode}>X-platzeo-Delivery</code>) und denselben Body.
                Kommt eine ID ein zweites Mal an, ist es eine Wiederholung: Verarbeiten Sie
                jede ID nur einmal. <code className={inlineCode}>X-platzeo-Attempt</code> zählt
                die Versuche. <code className={inlineCode}>X-platzeo-Timestamp</code> und die
                Signatur gehören zum einzelnen Versuch,{" "}
                <code className={inlineCode}>timestamp</code> im Body ist der Zeitpunkt des
                Ereignisses.
              </p>
            </div>
          </div>

          <div id="buchung" className={apiSection}>
            <h2 className={sectionTitle}>Buchungs-Endpunkte</h2>
            <p className={bodyText}>
              Die Buchungsseite, das Widget und das WordPress-Plugin sprechen mit Endpunkten
              unter <code className={inlineCode}>/api/booking/{"{slug}"}/</code>. Sie gehören
              zum Buchungsformular, sind hier nicht beschrieben und können sich jederzeit
              ändern. Für Reservierungen auf Ihrer Website nehmen Sie das Widget.
            </p>
          </div>

          <div id="embed" className={apiSection}>
            <div>
              <h2 className={sectionTitle}>Widget und Embed</h2>
              <p className={sectionText}>
                Die Buchungsseite auf der eigenen Website: <code className={inlineCode}>widget.js</code>{" "}
                lädt Ihre Buchungsseite als iFrame, passt die Höhe automatisch an und meldet Buchungen
                als Events. Design, Formularfelder und Texte kommen aus dem Admin unter{" "}
                <em>Buchungsseite</em>. Es gibt nur eine Implementierung.
              </p>
            </div>

            <div className={blockClass}>
              <h3 className={subTitle}>Snippet</h3>
              <pre className={codeBlock}>
                {widgetSnippet}
              </pre>
              <p className={bodyText}>
                Der Loader setzt in den Container ein iFrame von{" "}
                <code className={inlineCode}>https://ihr-slug.platzeo.de/embed</code>.
                Bis es geladen ist, zeigt er ein kurzes „Lädt…“.
              </p>
              <p className={bodyText}>
                Binden Sie das Skript von platzeo.de ein und nicht als Kopie auf Ihrem Server
                oder in einem Bundle: Der Loader sucht die Buchungsseite neben der Adresse, von
                der er geladen wurde, und eine Kopie erhält keine Korrekturen. Aus demselben
                Grund gehört kein <code className={inlineCode}>integrity</code>-Attribut an das
                Skript.
              </p>
              <p className={bodyText}>
                Das Widget ist so breit wie sein Container. Geben Sie ihm mindestens 340 px,
                mit <code className={inlineCode}>data-seamless</code> mindestens 300 px. In
                einer schmaleren Spalte passt das Formular weiter ohne Scrollen zur Seite,
                die Tage im Kalender sind dann aber schmaler als 40 px.
              </p>
            </div>

            <div className={blockClass}>
              <h3 className={subTitle}>Optionen</h3>
              <pre className={codeBlock}>
                {widgetOptionsSnippet}
              </pre>
              <div className={`${rowList} py-2`}>
                {widgetAttributes.map((a) => (
                  <div key={a.attr} className={row}>
                    <code className={rowKey}>{a.attr}</code>
                    <p>
                      <span className="font-medium text-[var(--color-on-surface)]">{a.values}.</span>{" "}
                      {a.description}
                    </p>
                  </div>
                ))}
              </div>
              <p className={bodyText}>
                Die Werte dürfen groß oder klein geschrieben sein.
              </p>
            </div>

            <div className={blockClass}>
              <h3 className={subTitle}>JavaScript-API</h3>
              <p className={bodyText}>
                Für Single-Page-Apps, Tabs und Overlays:{" "}
                <code className={inlineCode}>
                  Platzeo.mount(element, &quot;ihr-slug&quot;, {"{ theme, primary, lang, compact, seamless, sections, id, minHeight, scrollOffset }"})
                </code>{" "}
                bindet das Widget ein oder ersetzt das dort eingebundene und gibt die Instanz-ID
                zurück. <code className={inlineCode}>Platzeo.unmount(element)</code>{" "}
                entfernt es wieder, <code className={inlineCode}>Platzeo.refresh()</code>{" "}
                bindet nachträglich eingefügte Container ein.
              </p>
              <p className={bodyText}>
                Das Skript lädt asynchron, <code className={inlineCode}>window.Platzeo</code>{" "}
                gibt es also erst danach. Über{" "}
                <code className={inlineCode}>window.platzeoReady</code>{" "}
                läuft Ihr Code, sobald der Loader bereit ist, egal ob davor oder danach:
              </p>
              <pre className={codeBlock}>
                {widgetApiSnippet}
              </pre>
            </div>

            <div className={blockClass}>
              <h3 className={subTitle}>Eigenes iFrame</h3>
              <p className={bodyText}>
                Sie können das iFrame auch selbst setzen. Die URL-Parameter{" "}
                <code className={inlineCode}>theme</code>,{" "}
                <code className={inlineCode}>primary</code> (sechsstelliger Hex-Wert ohne #),{" "}
                <code className={inlineCode}>lang</code>,{" "}
                <code className={inlineCode}>compact=1</code>,{" "}
                <code className={inlineCode}>seamless=1</code>,{" "}
                <code className={inlineCode}>sections</code> und{" "}
                <code className={inlineCode}>id</code>{" "}
                entsprechen den Data-Attributen. Mit{" "}
                <code className={inlineCode}>data-platzeo-embed</code>{" "}
                übernimmt widget.js die automatische Höhe.
              </p>
              <p className={bodyText}>
                Ein iFrame kann mit einem Termin öffnen, etwa von einem Link „Heute 19:00“ auf
                Ihrer Seite: <code className={inlineCode}>date</code> (JJJJ-MM-TT),{" "}
                <code className={inlineCode}>time</code> (HH:MM) und{" "}
                <code className={inlineCode}>partySize</code> (Personen). Ist der Termin für
                diese Personenzahl frei, ist er ausgewählt, und der Gast tippt nur noch auf
                „Weiter“. Ist nur der Tag frei, ist der Tag ausgewählt; sonst öffnet der Kalender
                im Monat des Tages und nichts ist ausgewählt.
              </p>
              <pre className={codeBlock}>
                {iframeSnippet}
              </pre>
              <p className={bodyText}>
                Ein selbst gesetztes iFrame mit <code className={inlineCode}>seamless=1</code>{" "}
                sieht den Hintergrund Ihrer Seite nicht. Steht widget.js auf der Seite, teilt der
                Loader ihm mit, ob die Seite dahinter hell oder dunkel ist, und das iFrame nimmt
                das passende Theme. Ohne widget.js nimmt es das helle Theme,{" "}
                <code className={inlineCode}>theme=auto</code> eingeschlossen; auf einer dunklen
                Seite geben Sie dann <code className={inlineCode}>theme=dark</code> an.
              </p>
              <p className={bodyText}>
                Ist das Theme Ihrer Buchungsseite dunkel und die Adresse nennt keines, behält das
                iFrame ohne widget.js seinen dunklen Hintergrund, statt helle Schrift auf eine
                Seite zu setzen, die es nicht kennt. Mit{" "}
                <code className={inlineCode}>theme=dark</code> oder{" "}
                <code className={inlineCode}>theme=light</code> ist es immer durchsichtig.
              </p>
              <p className={bodyText}>
                Die Erkennung liest Hintergrundfarben und Farbverläufe. Ein Hintergrundbild ohne
                Hintergrundfarbe auf demselben Element und ein Verlauf von hell nach dunkel gelten
                als unbekannt: Das Formular behält dann seinen eigenen Hintergrund, bis Sie das
                Theme angeben. Deklariert Ihre Seite{" "}
                <code className={inlineCode}>color-scheme: dark</code>, braucht ein iFrame ohne
                widget.js zusätzlich{" "}
                <code className={inlineCode}>style=&quot;color-scheme:light&quot;</code>, sonst
                legt der Browser eine weiße Fläche darunter.
              </p>
            </div>

            <div className={blockClass}>
              <h3 className={subTitle}>Events</h3>
              <p className={bodyText}>
                widget.js löst auf <code className={inlineCode}>document</code>{" "}
                zwei Events aus, zum Beispiel für Analytics oder um ein Overlay zu schließen:
              </p>
              <pre className={codeBlock}>
                {eventsSnippet}
              </pre>
              <p className={bodyText}>
                <code className={inlineCode}>platzeo:step-changed</code> kommt beim Laden des
                Formulars mit <code className={inlineCode}>datetime</code> und danach bei jedem
                Schritt. Nimmt das Restaurant gerade keine Online-Buchungen an, gibt es kein
                Formular und kein Event.
              </p>
              <p className={bodyText}>
                <code className={inlineCode}>platzeo:booking-confirmed</code> kommt, sobald der
                Gast das Formular abgeschickt hat, auch wenn die Reservierung noch nicht fest
                ist. <code className={inlineCode}>detail.status</code> sagt, was der Gast jetzt
                hat: <code className={inlineCode}>confirmed</code> ist eine bestätigte
                Reservierung, <code className={inlineCode}>pending</code> eine Anfrage, die das
                Restaurant noch annehmen muss, und bei{" "}
                <code className={inlineCode}>unverified</code> muss der Gast erst seine
                E-Mail-Adresse bestätigen. Soll Ihre Statistik nur feste Buchungen zählen, werten
                Sie <code className={inlineCode}>confirmed</code> aus.
              </p>
            </div>

            <div className={blockClass}>
              <h3 className={subTitle}>Content-Security-Policy</h3>
              <p className={bodyText}>
                Setzt Ihre Website eine Content-Security-Policy, braucht sie zwei Einträge: das
                Skript von platzeo.de und das iFrame Ihrer Buchungsseite.
              </p>
              <pre className={codeBlock}>
                {widgetCspSnippet}
              </pre>
              <p className={bodyText}>
                Für mehrere Restaurants auf einer Website geht auch{" "}
                <code className={inlineCode}>frame-src https://*.platzeo.de</code>. Fehlt der
                Eintrag für das iFrame, zeigt der Loader an seiner Stelle einen Link zu Ihrer
                Buchungsseite. Fehlt der Eintrag für das Skript, bleibt der Container leer.
              </p>
            </div>
          </div>

      <Section tinted title="Fehlt Ihnen etwas?">
        <div className="flex flex-col items-start gap-3">
          <p className="max-w-[640px] lg:text-lg">
            Die API ist klein. Schreiben Sie uns, was Sie für Ihre Anbindung brauchen.
          </p>
          <ArrowLink href="/support">Zum Support</ArrowLink>
        </div>
      </Section>
    </MarketingPageShell>
  );
}
