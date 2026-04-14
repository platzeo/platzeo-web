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
