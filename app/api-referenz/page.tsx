import Link from "next/link";
import {
  ArrowLink,
  MarketingPageShell,
  PageHeader,
  Section,
  headingClass,
  itemHeadingClass,
  textLinkClass,
} from "@/components/marketing/page-shell";
import { marketingMetadata } from "@/components/marketing/site";

export const metadata = marketingMetadata({
  title: "API-Referenz: API, OAuth, Webhooks, Widget | platzeo.de",
  description:
    "Die lesende API von Platzeo, die Anmeldung per OAuth, ausgehende Webhooks und das Buchungs-Widget.",
  path: "/api-referenz",
});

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
      "Parameter count: wie viele Zeiten Sie möchten, 1 bis 10. Ohne Angabe sind es 3. Parameter partySize: für wie viele Personen gesucht wird, von 1 bis zur größten online buchbaren Gruppe. Ohne Angabe sind es 2. Gesucht wird in den nächsten 7 Tagen.",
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
  // e.detail.step: "datetime" | "guest" | "confirm" | "done"
});`;

const widgetAttributes: { attr: string; values: string; description: string }[] = [
  { attr: "data-platzeo-booking", values: "Slug", description: "Ihr Restaurant-Slug (Pflicht): Kleinbuchstaben, Ziffern und Bindestriche, wie in https://<slug>.platzeo.de. Bei jedem anderen Wert bindet der Loader nichts ein und meldet das in der Browser-Konsole." },
  { attr: "data-theme", values: "light · dark · auto", description: "Überschreibt das Theme der Buchungsseite. auto folgt der Systemeinstellung des Gastes." },
  { attr: "data-primary", values: "#rrggbb", description: "Überschreibt die Primärfarbe. Nur sechsstellige Hex-Werte; alles andere wird ignoriert, ebenso eine Farbe, die sich vom Hintergrund des Formulars nicht abhebt (etwa Weiß im hellen Theme)." },
  { attr: "data-lang", values: "de · en", description: "Sprache des Formulars. Ohne Angabe gilt die Sprache Ihrer Buchungsseite." },
  { attr: "data-compact", values: "1", description: "Blendet den Hero (Logo, Begrüßungstext) aus." },
  { attr: "data-seamless", values: "1", description: "Transparenter Hintergrund, keine äußere Karte. Das Theme richtet sich dann nach dem Hintergrund Ihrer Seite und nicht nach dem Gerät des Gastes, solange data-theme nicht light oder dark vorgibt." },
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
        subtitle="Was Sie heute anbinden können: eine lesende API für Restaurantdaten und freie Zeiten, die Anmeldung per OAuth, ausgehende Webhooks und das Buchungs-Widget."
      />

          <div className={apiSection}>
            <h2 className={sectionTitle}>Basis-URL</h2>
            <pre className={codeBlock}>https://platzeo.de/api/v1</pre>
            <p className={bodyText}>
              Die API liest nur. Sie hat drei Endpunkte, und jede Anfrage gilt für genau ein
              Restaurant. Reservierungen, Gäste oder Treuekarten lassen sich über die API
              derzeit weder lesen noch ändern.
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
                  Einstellungen, API-Schlüssel
                </Link>{" "}
                erstellt. Ein Schlüssel gehört zu genau einem Restaurant, trägt die
                Berechtigungen, die Sie ihm geben, und kann ein Ablaufdatum haben. Platzeo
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
              Die API prüft zwei Berechtigungen. Ein Schlüssel braucht die des Endpunkts,
              den er aufruft.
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
              Bei OAuth heißt der Zugriffsumfang <code className={inlineCode}>restaurants</code>{" "}
              und steht für beide Berechtigungen. Der Umfang{" "}
              <code className={inlineCode}>reservations</code> lässt sich ebenfalls anfragen,
              öffnet aber derzeit keinen Endpunkt dieser API. Jeder andere Name wird
              abgelehnt.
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

          <div id="fehler" className={apiSection}>
            <h2 className={sectionTitle}>Fehler und Limit</h2>
            <p className={bodyText}>
              Fehler kommen als JSON mit dem Feld <code className={inlineCode}>error</code>{" "}
              und meist einem <code className={inlineCode}>code</code>. Das Limit liegt bei
              100 Anfragen pro Minute je API-Schlüssel, bei OAuth je Person.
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

          <div id="webhooks" className={apiSection}>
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
                Unter <code className={inlineCode}>data</code> stehen die betroffenen Objekte,
                je nach Ereignis zum Beispiel <code className={inlineCode}>reservation</code>,{" "}
                <code className={inlineCode}>guest</code> oder{" "}
                <code className={inlineCode}>card</code>. Mit der Einstellung „Raw (nur
                Daten)“ besteht der Body nur aus dem Inhalt von{" "}
                <code className={inlineCode}>data</code>. Statt POST können Sie PUT oder PATCH
                wählen.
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
              <pre className={codeBlock}>
                {iframeSnippet}
              </pre>
              <p className={bodyText}>
                Ein selbst gesetztes iFrame mit <code className={inlineCode}>seamless=1</code>{" "}
                kennt den Hintergrund Ihrer Seite nicht. Es nimmt das helle Theme,{" "}
                <code className={inlineCode}>theme=auto</code> eingeschlossen. Auf einer dunklen
                Seite geben Sie <code className={inlineCode}>theme=dark</code> an.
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
