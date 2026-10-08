import Link from "next/link";
import { ArrowRight } from "lucide-react";
import {
  MarketingPageShell,
  PageHeader,
} from "@/components/marketing/page-shell";

export const metadata = {
  title: "API Referenz - platzeo.de",
  description:
    "Die lesende API von Platzeo, die Anmeldung per OAuth, ausgehende Webhooks und das Buchungs-Widget.",
};

// Everything on this page is read off the code: app/api/v1/**,
// lib/permissions/{authorize,identity,oauth-scopes}.ts, app/api/oauth/**,
// lib/webhooks.ts and public/widget.js. Change the page with the code.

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

const authExample = `curl https://platzeo.de/api/v1/restaurants \\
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
];

const apiEndpoints: ApiEndpoint[] = [
  {
    method: "GET",
    path: "/api/v1/restaurants",
    description:
      "Das Restaurant, zu dem der Schlüssel oder das Token gehört. Die Antwort ist eine Liste mit genau einem Eintrag.",
    scope: "api.restaurants.read",
    details: [
      "plan ist starter, pro oder kette. primaryColor und themeMode (light, dark, auto) sind die Einstellungen der Buchungsseite.",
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
      "hours enthält jeden Wochentag als Text: die Zeiten der aktiven Schichten, mehrere durch Komma getrennt, oder „Geschlossen“.",
      "address und phone sind leere Texte, wenn nichts hinterlegt ist. cuisine ist immer eine leere Liste.",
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
      "Parameter count: wie viele Zeiten Sie möchten, 1 bis 10. Ohne Angabe sind es 3.",
      "Parameter partySize: für wie viele Personen. Ohne Angabe sind es 2.",
      "Die Antwort enthält genau die Zeiten, die auch die Buchungsseite für die nächsten sieben Tage anbietet.",
      "Jeder Eintrag hat date (JJJJ-MM-TT), time (HH:MM) und maxGuests, die größte Personenzahl, für die zu dieser Zeit noch ein Tisch frei ist. Ist nichts frei, ist slots leer.",
      "bookingOpen ist false, wenn das Restaurant gerade keine Online-Reservierungen annimmt. slots ist dann leer.",
    ],
    response: `{
  "slots": [
    { "date": "2026-10-09", "time": "18:00", "maxGuests": 6 },
    { "date": "2026-10-09", "time": "18:30", "maxGuests": 6 },
    { "date": "2026-10-09", "time": "19:00", "maxGuests": 4 }
  ],
  "bookingOpen": true
}`,
  },
];

const errors: { status: string; code: string; description: string }[] = [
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
    code: "",
    description:
      "Der Slug gehört nicht zum Restaurant des Schlüssels oder Tokens. Die Antwort hat nur das Feld error.",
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
      "Startet die Freigabe im Browser. Parameter: response_type=code, client_id, redirect_uri, code_challenge, code_challenge_method=S256, scope und optional state. Die Person meldet sich bei Platzeo an und erlaubt den Zugriff auf das Restaurant, das bei ihr gerade ausgewählt ist. Danach leitet Platzeo mit code und state an redirect_uri weiter, bei einer Ablehnung mit error=access_denied.",
  },
  {
    method: "POST",
    path: "https://oauth.platzeo.de/token",
    description:
      "Tauscht den Code gegen Tokens: grant_type=authorization_code mit code, redirect_uri, client_id und code_verifier. Erneuert Tokens: grant_type=refresh_token mit refresh_token und client_id. Der Body ist JSON oder ein Formular.",
  },
  {
    method: "POST",
    path: "https://oauth.platzeo.de/revoke",
    description:
      "Widerruft das Token-Paar. Das Zugriffstoken steht im Header Authorization: Bearer.",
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
  "expires_in": 3600
}`;

const webhookEvents: { event: string; description: string }[] = [
  { event: "reservation.created", description: "Reservierung erstellt" },
  { event: "reservation.updated", description: "Reservierung geändert" },
  { event: "reservation.confirmed", description: "Reservierung bestätigt" },
  { event: "reservation.cancelled", description: "Reservierung storniert" },
  { event: "reservation.seated", description: "Gast am Tisch" },
  { event: "reservation.completed", description: "Besuch abgeschlossen" },
  { event: "reservation.no_show", description: "Gast nicht erschienen" },
  { event: "guest.created", description: "Neuer Gast" },
  { event: "guest.updated", description: "Gast geändert" },
  { event: "loyalty.card.created", description: "Treuekarte erstellt" },
  { event: "loyalty.stamp.added", description: "Stempel oder Punkte gutgeschrieben" },
  { event: "loyalty.reward.redeemed", description: "Prämie eingelöst" },
];

const webhookExample = `POST /ihr-endpunkt
Content-Type: application/json
User-Agent: platzeo-Webhooks/1.0
X-platzeo-Event: reservation.created
X-platzeo-Delivery: 0b6f6a52-6c1e-4c0e-9a51-3d8f3f1f2a77
X-platzeo-Attempt: 1
X-platzeo-Timestamp: 1791475200
X-platzeo-Signature: t=1791475200,v1=5d41...

{
  "id": "0b6f6a52-6c1e-4c0e-9a51-3d8f3f1f2a77",
  "event": "reservation.created",
  "timestamp": 1791475200,
  "restaurantId": "...",
  "data": {
    "reservation": { ... },
    "guest": { ... }
  }
}`;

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
  // e.detail = { id, slug, step: "done" }
  gtag("event", "reservation", { restaurant: e.detail.slug });
});
document.addEventListener("platzeo:step-changed", (e) => {
  // e.detail.step: 1 | 2 | 3 | "done"
});`;

const widgetAttributes: { attr: string; values: string; description: string }[] = [
  { attr: "data-platzeo-booking", values: "Slug", description: "Ihr Restaurant-Slug (Pflicht). Lädt https://<slug>.platzeo.de/embed." },
  { attr: "data-theme", values: "light · dark · auto", description: "Überschreibt das Theme der Buchungsseite." },
  { attr: "data-primary", values: "#hex", description: "Überschreibt die Primärfarbe." },
  { attr: "data-lang", values: "de · en", description: "Sprache des Formulars." },
  { attr: "data-compact", values: "1", description: "Blendet den Hero (Logo, Begrüßungstext) aus." },
  { attr: "data-seamless", values: "1", description: "Transparenter Hintergrund, keine äußere Karte." },
  { attr: "data-id", values: "Text", description: "Instanz-ID für Events, Standard platzeo-1, platzeo-2 …" },
  { attr: "data-min-height", values: "px", description: "Mindesthöhe des iFrames, Standard 560." },
];

const inlineCode =
  "text-xs bg-[var(--color-surface-container)] px-1.5 py-0.5 rounded";
const codeBlock =
  "bg-[var(--color-inverse-surface)] text-[var(--color-inverse-on-surface)] rounded-sm p-4 text-sm font-mono overflow-x-auto";
const rowList =
  "bg-[var(--color-surface-container-low)] rounded-md divide-y divide-[var(--color-outline-variant)]/15";
const sectionTitle =
  "font-display text-2xl font-bold text-[var(--color-on-surface)] mb-2";
const sectionText = "text-sm text-[var(--color-on-surface-variant)] max-w-2xl";
const subTitle = "font-semibold text-[var(--color-on-surface)]";
const bodyText = "text-sm text-[var(--color-on-surface-variant)]";

function EndpointRows({ endpoints }: { endpoints: Endpoint[] }) {
  return (
    <div className={rowList}>
      {endpoints.map((e) => (
        <div key={`${e.method}-${e.path}`} className="flex items-start gap-4 px-5 py-4">
          <span className="w-10 flex-shrink-0 text-xs font-mono font-semibold text-[var(--color-outline)] mt-0.5">
            {e.method}
          </span>
          <div className="flex-1 min-w-0">
            <code className="text-sm font-mono text-[var(--color-on-surface)] break-all">
              {e.path}
            </code>
            <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
              {e.description}
            </p>
          </div>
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
        subtitle="Was Sie heute anbinden können: eine lesende API für Restaurantdaten und freie Zeiten, die Anmeldung per OAuth, ausgehende Webhooks und das Buchungs-Widget."
      />

      <section className="bg-[var(--color-surface-container-lowest)] py-16">
        <div className="max-w-4xl mx-auto px-6 space-y-14">
          <div className="bg-[var(--color-surface-container-low)] rounded-md p-6 space-y-4">
            <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)]">
              Basis-URL
            </h2>
            <pre className={codeBlock}>https://platzeo.de/api/v1</pre>
            <p className={bodyText}>
              Die API liest nur. Sie hat drei Endpunkte, und jede Anfrage gilt für genau ein
              Restaurant. Reservierungen, Gäste oder Treuekarten lassen sich über die API
              derzeit weder lesen noch ändern.
            </p>
          </div>

          <div id="authentifizierung" className="scroll-mt-24 space-y-5">
            <div>
              <h2 className={sectionTitle}>Authentifizierung</h2>
              <p className={sectionText}>
                Jede Anfrage braucht einen API-Schlüssel oder ein OAuth-Zugriffstoken.
              </p>
            </div>
            <div className="space-y-3">
              <h3 className={subTitle}>API-Schlüssel</h3>
              <p className={bodyText}>
                Senden Sie den Schlüssel im Header{" "}
                <code className={inlineCode}>X-API-Key</code>. Im Header{" "}
                <code className={inlineCode}>Authorization</code> wird er nicht angenommen.
                Schlüssel beginnen mit <code className={inlineCode}>plz_live_</code> und
                werden im Admin unter{" "}
                <Link
                  href="/admin/settings/api-keys"
                  className="text-[var(--color-primary)] underline underline-offset-2"
                >
                  Einstellungen, API-Schlüssel
                </Link>{" "}
                erstellt. Ein Schlüssel gehört zu genau einem Restaurant, trägt die
                Berechtigungen, die Sie ihm geben, und kann ein Ablaufdatum haben. Platzeo
                zeigt ihn nur einmal an, direkt nach dem Erstellen. Ein widerrufener oder
                abgelaufener Schlüssel wird mit 401 abgelehnt.
              </p>
              <pre className={codeBlock}>{authExample}</pre>
            </div>
            <div className="space-y-3">
              <h3 className={subTitle}>OAuth-Zugriffstoken</h3>
              <p className={bodyText}>
                Ein Token aus dem{" "}
                <a href="#oauth" className="text-[var(--color-primary)] underline underline-offset-2">
                  OAuth-Ablauf
                </a>{" "}
                senden Sie als{" "}
                <code className={inlineCode}>Authorization: Bearer plz_at_...</code>. Es gilt
                für das Restaurant, für das es freigegeben wurde.
              </p>
            </div>
          </div>

          <div id="berechtigungen" className="scroll-mt-24">
            <h2 className={sectionTitle}>Berechtigungen</h2>
            <p className={`${sectionText} mb-5`}>
              Die API prüft zwei Berechtigungen. Ein Schlüssel braucht die des Endpunkts,
              den er aufruft.
            </p>
            <div className={rowList}>
              {scopes.map((s) => (
                <div key={s.scope} className="flex flex-col sm:flex-row sm:items-start gap-1 sm:gap-4 px-5 py-3">
                  <code className="text-sm font-mono text-[var(--color-on-surface)] sm:w-56 flex-shrink-0">
                    {s.scope}
                  </code>
                  <p className="text-xs text-[var(--color-on-surface-variant)] sm:mt-0.5">
                    {s.description}
                  </p>
                </div>
              ))}
            </div>
            <p className={`${bodyText} mt-4`}>
              Bei OAuth heißt der Zugriffsumfang <code className={inlineCode}>restaurants</code>{" "}
              und steht für beide Berechtigungen. Der Umfang{" "}
              <code className={inlineCode}>reservations</code> lässt sich ebenfalls anfragen,
              öffnet aber derzeit keinen Endpunkt dieser API. Jeder andere Name wird
              abgelehnt.
            </p>
          </div>

          <div id="endpunkte" className="scroll-mt-24 space-y-10">
            <h2 className={sectionTitle}>Endpunkte</h2>
            {apiEndpoints.map((e) => (
              <div key={e.path} className="space-y-3">
                <h3 className="flex items-baseline gap-3">
                  <span className="text-xs font-mono font-semibold text-[var(--color-outline)]">
                    {e.method}
                  </span>
                  <code className="text-sm font-mono text-[var(--color-on-surface)] break-all">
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

          <div id="fehler" className="scroll-mt-24">
            <h2 className={sectionTitle}>Fehler und Limit</h2>
            <p className={`${sectionText} mb-5`}>
              Fehler kommen als JSON mit dem Feld <code className={inlineCode}>error</code>{" "}
              und meist einem <code className={inlineCode}>code</code>. Das Limit liegt bei
              100 Anfragen pro Minute je API-Schlüssel, bei OAuth je Person.
            </p>
            <div className={rowList}>
              {errors.map((e) => (
                <div
                  key={`${e.status}-${e.code}`}
                  className="flex flex-col sm:flex-row sm:items-start gap-1 sm:gap-4 px-5 py-3"
                >
                  <code className="text-sm font-mono text-[var(--color-on-surface)] sm:w-56 flex-shrink-0">
                    {e.status}
                    {e.code ? ` ${e.code}` : ""}
                  </code>
                  <p className="text-xs text-[var(--color-on-surface-variant)] sm:mt-0.5">
                    {e.description}
                  </p>
                </div>
              ))}
            </div>
            <pre className={`${codeBlock} mt-5`}>{errorExample}</pre>
          </div>

          <div id="oauth" className="scroll-mt-24 space-y-5">
            <div>
              <h2 className={sectionTitle}>OAuth 2.0</h2>
              <p className={sectionText}>
                Anwendungen, die im Namen einer Person auf ein Restaurant zugreifen, nutzen den
                Authorization-Code-Ablauf mit PKCE. Es gibt kein Client-Secret, dafür ist PKCE
                mit S256 Pflicht. Clients registriert Platzeo. Das WordPress-Plugin ist der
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
              <code className={inlineCode}>redirect_uri</code> muss genau einer registrierten
              Adresse entsprechen. Für das WordPress-Plugin ist die Adresse{" "}
              <code className={inlineCode}>
                /wp-admin/admin-post.php?action=platzeo_oauth_callback
              </code>{" "}
              jeder Website mit https erlaubt. Die Freigabeseite nennt dann den Host dieser
              Website.
            </p>
            <p className={bodyText}>
              Freigeben kann, wer im Restaurant externe Anwendungen verbinden darf. Das Token
              kann nie mehr als diese Person, und der Zugriff endet, wenn sie das Team des
              Restaurants verlässt. Fehler des Token-Endpunkts kommen mit Status 400 und den
              Feldern <code className={inlineCode}>error</code> und{" "}
              <code className={inlineCode}>error_description</code>.
            </p>
          </div>

          <div id="webhooks" className="scroll-mt-24 space-y-5">
            <div>
              <h2 className={sectionTitle}>Webhooks</h2>
              <p className={sectionText}>
                Platzeo ruft Ihre Adresse auf, wenn im Restaurant etwas passiert. Webhooks
                richten Sie im Admin unter <em>Webhooks</em> ein: Adresse, Ereignisse, eigene
                Header, Zeitlimit und Wiederholungen. Eine API zum Verwalten von Webhooks gibt
                es nicht. Die Adresse muss öffentlich erreichbar sein und https verwenden.
              </p>
            </div>
            <div className={rowList}>
              {webhookEvents.map((e) => (
                <div key={e.event} className="flex flex-col sm:flex-row sm:items-start gap-1 sm:gap-4 px-5 py-3">
                  <code className="text-sm font-mono text-[var(--color-on-surface)] sm:w-56 flex-shrink-0">
                    {e.event}
                  </code>
                  <p className="text-xs text-[var(--color-on-surface-variant)] sm:mt-0.5">
                    {e.description}
                  </p>
                </div>
              ))}
            </div>
            <div className="space-y-3">
              <h3 className={subTitle}>Anfrage</h3>
              <pre className={codeBlock}>{webhookExample}</pre>
              <p className={bodyText}>
                Unter <code className={inlineCode}>data</code> stehen die betroffenen Objekte,
                je nach Ereignis zum Beispiel <code className={inlineCode}>reservation</code>,{" "}
                <code className={inlineCode}>guest</code> oder{" "}
                <code className={inlineCode}>card</code>. Mit der Einstellung „Raw (nur
                Daten)“ besteht der Body nur aus dem Inhalt von{" "}
                <code className={inlineCode}>data</code>. Statt POST können Sie PUT oder PATCH
                wählen.
              </p>
            </div>
            <div className="space-y-3">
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
            <div className="space-y-3">
              <h3 className={subTitle}>Zustellung</h3>
              <p className={bodyText}>
                Als zugestellt gilt eine Antwort mit Status 2xx innerhalb des Zeitlimits (10
                Sekunden, einstellbar von 1 bis 30). Weiterleitungen folgt Platzeo nicht.
                Schlägt ein Versuch fehl, wiederholt Platzeo die Zustellung nach 1 Minute, 5
                Minuten, 30 Minuten und 2 Stunden, danach alle 6 Stunden. Voreingestellt sind
                drei Wiederholungen, einstellbar sind 0 bis 10. Nach der letzten stellt Platzeo
                das Ereignis nicht erneut zu. Das Protokoll im Admin zeigt jeden Versuch.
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

          <div id="buchung" className="scroll-mt-24">
            <h2 className={sectionTitle}>Buchungs-Endpunkte</h2>
            <p className={sectionText}>
              Die Buchungsseite, das Widget und das WordPress-Plugin sprechen mit Endpunkten
              unter <code className={inlineCode}>/api/booking/{"{slug}"}/</code>. Sie gehören
              zum Buchungsformular, sind hier nicht beschrieben und können sich jederzeit
              ändern. Für Reservierungen auf Ihrer Website nehmen Sie das Widget.
            </p>
          </div>

          <div id="embed" className="scroll-mt-24 space-y-8">
            <div>
              <h2 className="font-display text-2xl font-bold text-[var(--color-on-surface)] mb-2">
                Widget &amp; Embed
              </h2>
              <p className="text-sm text-[var(--color-on-surface-variant)] max-w-2xl">
                Die Buchungsseite auf der eigenen Website: <code className="text-xs bg-[var(--color-surface-container)] px-1.5 py-0.5 rounded">widget.js</code>{" "}
                lädt Ihre Buchungsseite als iFrame, passt die Höhe automatisch an und meldet Buchungen
                als Events. Design, Formularfelder und Texte kommen aus dem Admin unter{" "}
                <em>Buchungsseite</em> - es gibt nur eine Implementierung.
              </p>
            </div>

            <div className="space-y-3">
              <h3 className="font-semibold text-[var(--color-on-surface)]">Snippet</h3>
              <pre className="bg-[var(--color-inverse-surface)] text-[var(--color-inverse-on-surface)] rounded-sm p-4 text-sm font-mono overflow-x-auto">
                {widgetSnippet}
              </pre>
              <p className="text-sm text-[var(--color-on-surface-variant)]">
                Der Container wird durch ein iFrame von{" "}
                <code className="text-xs bg-[var(--color-surface-container)] px-1.5 py-0.5 rounded">https://ihr-slug.platzeo.de/embed</code>{" "}
                ersetzt. Bis zum ersten Laden zeigt der Loader ein kurzes „Lädt…“.
              </p>
            </div>

            <div className="space-y-3">
              <h3 className="font-semibold text-[var(--color-on-surface)]">Optionen</h3>
              <pre className="bg-[var(--color-inverse-surface)] text-[var(--color-inverse-on-surface)] rounded-sm p-4 text-sm font-mono overflow-x-auto">
                {widgetOptionsSnippet}
              </pre>
              <div className="bg-[var(--color-surface-container-low)] rounded-md divide-y divide-[var(--color-outline-variant)]/15">
                {widgetAttributes.map((a) => (
                  <div key={a.attr} className="flex flex-col sm:flex-row sm:items-start gap-1 sm:gap-4 px-5 py-3">
                    <code className="text-sm font-mono text-[var(--color-on-surface)] sm:w-48 flex-shrink-0">
                      {a.attr}
                    </code>
                    <span className="text-xs text-[var(--color-outline)] sm:w-32 flex-shrink-0 sm:mt-0.5">
                      {a.values}
                    </span>
                    <p className="text-xs text-[var(--color-on-surface-variant)] sm:mt-0.5">
                      {a.description}
                    </p>
                  </div>
                ))}
              </div>
              <p className="text-sm text-[var(--color-on-surface-variant)]">
                Für Single-Page-Apps:{" "}
                <code className="text-xs bg-[var(--color-surface-container)] px-1.5 py-0.5 rounded">
                  Platzeo.mount(element, &quot;ihr-slug&quot;, {"{ theme, primary, lang, compact, seamless, id, minHeight }"})
                </code>{" "}
                und{" "}
                <code className="text-xs bg-[var(--color-surface-container)] px-1.5 py-0.5 rounded">Platzeo.refresh()</code>{" "}
                für nachträglich eingefügte Container.
              </p>
            </div>

            <div className="space-y-3">
              <h3 className="font-semibold text-[var(--color-on-surface)]">Eigenes iFrame</h3>
              <p className="text-sm text-[var(--color-on-surface-variant)]">
                Sie können das iFrame auch selbst setzen. Die URL-Parameter{" "}
                <code className="text-xs bg-[var(--color-surface-container)] px-1.5 py-0.5 rounded">theme</code>,{" "}
                <code className="text-xs bg-[var(--color-surface-container)] px-1.5 py-0.5 rounded">primary</code> (Hex ohne #),{" "}
                <code className="text-xs bg-[var(--color-surface-container)] px-1.5 py-0.5 rounded">lang</code>,{" "}
                <code className="text-xs bg-[var(--color-surface-container)] px-1.5 py-0.5 rounded">compact=1</code>,{" "}
                <code className="text-xs bg-[var(--color-surface-container)] px-1.5 py-0.5 rounded">seamless=1</code> und{" "}
                <code className="text-xs bg-[var(--color-surface-container)] px-1.5 py-0.5 rounded">id</code>{" "}
                entsprechen den Data-Attributen. Mit{" "}
                <code className="text-xs bg-[var(--color-surface-container)] px-1.5 py-0.5 rounded">data-platzeo-embed</code>{" "}
                übernimmt widget.js die automatische Höhe.
              </p>
              <pre className="bg-[var(--color-inverse-surface)] text-[var(--color-inverse-on-surface)] rounded-sm p-4 text-sm font-mono overflow-x-auto">
                {iframeSnippet}
              </pre>
            </div>

            <div className="space-y-3">
              <h3 className="font-semibold text-[var(--color-on-surface)]">Events</h3>
              <p className="text-sm text-[var(--color-on-surface-variant)]">
                widget.js löst auf <code className="text-xs bg-[var(--color-surface-container)] px-1.5 py-0.5 rounded">document</code>{" "}
                zwei Events aus - z. B. für Analytics oder um ein Overlay zu schließen:
              </p>
              <pre className="bg-[var(--color-inverse-surface)] text-[var(--color-inverse-on-surface)] rounded-sm p-4 text-sm font-mono overflow-x-auto">
                {eventsSnippet}
              </pre>
            </div>
          </div>
        </div>
      </section>

      <section className="bg-[var(--color-surface-container-low)] py-16">
        <div className="max-w-3xl mx-auto px-6 text-center space-y-4">
          <h2 className="font-display text-2xl font-bold text-[var(--color-on-surface)]">
            Fehlt Ihnen etwas?
          </h2>
          <p className="text-[var(--color-on-surface-variant)]">
            Die API ist klein. Schreiben Sie uns, was Sie für Ihre Anbindung brauchen.
          </p>
          <Link
            href="/support"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--color-primary)] hover:opacity-80 transition-opacity"
          >
            Zum Support
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </section>
    </MarketingPageShell>
  );
}
