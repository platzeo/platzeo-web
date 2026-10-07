import Link from "next/link";
import { ArrowRight } from "lucide-react";
import {
  MarketingPageShell,
  PageHeader,
} from "@/components/marketing/page-shell";

export const metadata = {
  title: "API Referenz - platzeo.de",
  description:
    "Vollständige Dokumentation der platzeo.de REST API und Webhooks.",
};

type Endpoint = {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  path: string;
  description: string;
};

const groups: { name: string; description: string; endpoints: Endpoint[] }[] = [
  {
    name: "Authentifizierung",
    description:
      "Alle Anfragen werden mit einem API-Key autorisiert, der im Admin-Dashboard erstellt wird.",
    endpoints: [
      { method: "POST", path: "/api/auth/token", description: "Kurzlebiges Access-Token tauschen" },
    ],
  },
  {
    name: "Restaurants",
    description: "Restaurants verwalten (nur bei Organisation-Accounts).",
    endpoints: [
      { method: "GET", path: "/api/restaurants", description: "Alle Restaurants des Accounts auflisten" },
      { method: "GET", path: "/api/restaurants/{slug}", description: "Details zu einem Restaurant" },
      { method: "PATCH", path: "/api/restaurants/{slug}", description: "Restaurant-Einstellungen aktualisieren" },
    ],
  },
  {
    name: "Verfügbarkeit",
    description: "Freie Slots abfragen - das Kernstück jeder Integration.",
    endpoints: [
      { method: "GET", path: "/api/booking/{slug}", description: "Öffentliche Buchungsdaten und Konfiguration" },
      { method: "GET", path: "/api/booking/{slug}/availability", description: "Verfügbare Zeitslots für Datum und Gästezahl" },
    ],
  },
  {
    name: "Reservierungen",
    description: "Reservierungen anlegen und verwalten.",
    endpoints: [
      { method: "POST", path: "/api/booking/{slug}/reservations", description: "Neue Reservierung anlegen" },
      { method: "GET", path: "/api/reservations", description: "Reservierungen auflisten und filtern" },
      { method: "GET", path: "/api/reservations/{id}", description: "Einzelne Reservierung abrufen" },
      { method: "PATCH", path: "/api/reservations/{id}", description: "Status oder Tischzuweisung ändern" },
      { method: "DELETE", path: "/api/reservations/{id}", description: "Reservierung stornieren" },
    ],
  },
  {
    name: "Gäste",
    description: "Gästeprofile und Besuchshistorie.",
    endpoints: [
      { method: "GET", path: "/api/guests", description: "Gäste auflisten und suchen" },
      { method: "GET", path: "/api/guests/{id}", description: "Gastprofil mit Besuchshistorie" },
      { method: "PATCH", path: "/api/guests/{id}", description: "Notizen und Präferenzen speichern" },
    ],
  },
  {
    name: "Treueprogramm",
    description: "Stempel buchen, Pässe ausstellen, Einlösungen verwalten.",
    endpoints: [
      { method: "POST", path: "/api/loyalty/{slug}/stamp", description: "Stempel für einen Gast buchen" },
      { method: "POST", path: "/api/loyalty/{slug}/redeem", description: "Belohnung einlösen" },
      { method: "GET", path: "/api/loyalty/{slug}/pass/{id}.pkpass", description: "Apple Wallet Pass abrufen" },
    ],
  },
  {
    name: "Webhooks",
    description:
      "Abonnieren Sie Events und erhalten Sie POST-Requests bei Änderungen. Alle Payloads sind HMAC-signiert.",
    endpoints: [
      { method: "GET", path: "/api/webhooks", description: "Registrierte Webhooks auflisten" },
      { method: "POST", path: "/api/webhooks", description: "Neuen Webhook registrieren" },
      { method: "DELETE", path: "/api/webhooks/{id}", description: "Webhook entfernen" },
    ],
  },
];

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

const methodStyles: Record<Endpoint["method"], string> = {
  GET: "bg-[var(--color-status-confirmed)]/10 text-[var(--color-status-confirmed)]",
  POST: "bg-[var(--color-status-seated)]/10 text-[var(--color-status-seated)]",
  PATCH: "bg-[var(--color-status-pending)]/10 text-[var(--color-status-pending)]",
  DELETE:
    "bg-[var(--color-status-no-show)]/10 text-[var(--color-status-no-show)]",
};

export default function ApiRefPage() {
  return (
    <MarketingPageShell>
      <PageHeader
        eyebrow="API Referenz"
        title="REST API"
        subtitle="Alle Endpunkte, mit denen Sie eigene Integrationen, POS-Anbindungen und Automatisierungen bauen."
      />

      <section className="bg-[var(--color-surface-container-lowest)] py-16">
        <div className="max-w-4xl mx-auto px-6 space-y-14">
          <div className="bg-[var(--color-surface-container-low)] rounded-md p-6 space-y-4">
            <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)]">
              Base URL
            </h2>
            <pre className="bg-[var(--color-inverse-surface)] text-[var(--color-inverse-on-surface)] rounded-sm p-4 text-sm font-mono overflow-x-auto">
              https://platzeo.de/api
            </pre>
            <p className="text-sm text-[var(--color-on-surface-variant)]">
              Authentifizierung per <code className="text-xs bg-[var(--color-surface-container)] px-1.5 py-0.5 rounded">Authorization: Bearer &lt;token&gt;</code>{" "}
              Header. API-Keys erstellen Sie im{" "}
              <Link href="/admin" className="text-[var(--color-primary)] underline underline-offset-2">
                Admin Dashboard
              </Link>
              .
            </p>
          </div>

          {groups.map(({ name, description, endpoints }) => (
            <div key={name}>
              <h2 className="font-display text-2xl font-bold text-[var(--color-on-surface)] mb-2">
                {name}
              </h2>
              <p className="text-sm text-[var(--color-on-surface-variant)] mb-5 max-w-2xl">
                {description}
              </p>
              <div className="bg-[var(--color-surface-container-low)] rounded-md divide-y divide-[var(--color-outline-variant)]/15">
                {endpoints.map((e) => (
                  <div
                    key={`${e.method}-${e.path}`}
                    className="flex items-start gap-4 px-5 py-4"
                  >
                    <span
                      className={`inline-block text-[10px] font-bold uppercase px-2 py-0.5 rounded-sm mt-0.5 tabular-nums ${methodStyles[e.method]}`}
                    >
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
            </div>
          ))}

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
            OpenAPI-Spezifikation
          </h2>
          <p className="text-[var(--color-on-surface-variant)]">
            Wir bieten eine vollständige OpenAPI 3.1 Spezifikation als Grundlage
            für Client-Generatoren und eigene Tools.
          </p>
          <Link
            href="/support"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--color-primary)] hover:opacity-80 transition-opacity"
          >
            OpenAPI-Spec anfordern
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </section>
    </MarketingPageShell>
  );
}
