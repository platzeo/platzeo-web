import { CheckCircle2 } from "lucide-react";
import {
  MarketingPageShell,
  PageHeader,
} from "@/components/marketing/page-shell";

export const metadata = {
  title: "Status - platzeo.de",
  description: "Aktueller Systemstatus aller platzeo.de Dienste.",
};

type Status = "operational" | "degraded" | "outage";

const services: { name: string; description: string; status: Status }[] = [
  {
    name: "Buchungsseiten",
    description: "Öffentliche Buchungsseiten aller Restaurants",
    status: "operational",
  },
  {
    name: "Admin Dashboard",
    description: "platzeo.de Admin & Restaurant-Dashboard",
    status: "operational",
  },
  {
    name: "REST API",
    description: "api.platzeo.de",
    status: "operational",
  },
  {
    name: "Webhooks",
    description: "Event-Delivery und Retry-Queue",
    status: "operational",
  },
  {
    name: "E-Mail-Benachrichtigungen",
    description: "Bestätigungen, Erinnerungen und System-E-Mails",
    status: "operational",
  },
  {
    name: "SMS-Benachrichtigungen",
    description: "SMS-Gateway für Bestätigungen und Erinnerungen",
    status: "operational",
  },
  {
    name: "Apple & Google Wallet",
    description: "Pass-Signierung und Push-Updates",
    status: "operational",
  },
  {
    name: "WordPress Plugin",
    description: "Update-Server und Plugin-Endpoints",
    status: "operational",
  },
];

const incidents = [
  {
    date: "02. April 2026 · 14:23 - 14:41 CEST",
    title: "Kurze Verzögerung bei E-Mail-Zustellung",
    resolved: true,
    summary:
      "Unser E-Mail-Provider hatte eine regionale Störung. Alle E-Mails wurden nachträglich zugestellt.",
  },
  {
    date: "19. März 2026 · 09:05 - 09:12 CEST",
    title: "Wartungsfenster Datenbank-Upgrade",
    resolved: true,
    summary:
      "Geplantes Datenbank-Upgrade mit etwa 7 Minuten Unterbrechung des Admin-Dashboards.",
  },
];

const statusMeta: Record<Status, { label: string; dot: string; text: string }> = {
  operational: {
    label: "Betriebsbereit",
    dot: "bg-[var(--color-status-confirmed)]",
    text: "text-[var(--color-status-confirmed)]",
  },
  degraded: {
    label: "Teilweise beeinträchtigt",
    dot: "bg-[var(--color-status-pending)]",
    text: "text-[var(--color-status-pending)]",
  },
  outage: {
    label: "Störung",
    dot: "bg-[var(--color-status-no-show)]",
    text: "text-[var(--color-status-no-show)]",
  },
};

export default function StatusPage() {
  const allOperational = services.every((s) => s.status === "operational");

  return (
    <MarketingPageShell>
      <PageHeader
        eyebrow="Status"
        title="Systemstatus"
        subtitle="Live-Übersicht aller platzeo.de Dienste und aktuelle Vorfälle."
      />

      <section className="bg-[var(--color-surface-container-lowest)] py-16">
        <div className="max-w-3xl mx-auto px-6 space-y-10">
          <div
            className={`rounded-md p-6 flex items-center gap-4 ${
              allOperational
                ? "bg-[var(--color-status-confirmed)]/5 border border-[var(--color-status-confirmed)]/20"
                : "bg-[var(--color-status-pending)]/5 border border-[var(--color-status-pending)]/20"
            }`}
          >
            <CheckCircle2 className="w-6 h-6 text-[var(--color-status-confirmed)]" />
            <div>
              <p className="font-display text-lg font-semibold text-[var(--color-on-surface)]">
                {allOperational
                  ? "Alle Systeme betriebsbereit"
                  : "Einige Systeme beeinträchtigt"}
              </p>
              <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
                Zuletzt aktualisiert vor wenigen Sekunden
              </p>
            </div>
          </div>

          <div>
            <h2 className="font-display text-xl font-bold text-[var(--color-on-surface)] mb-4">
              Dienste
            </h2>
            <div className="bg-[var(--color-surface-container-low)] rounded-md divide-y divide-[var(--color-outline-variant)]/15">
              {services.map((s) => {
                const meta = statusMeta[s.status];
                return (
                  <div
                    key={s.name}
                    className="flex items-center justify-between px-5 py-4"
                  >
                    <div>
                      <p className="text-sm font-semibold text-[var(--color-on-surface)]">
                        {s.name}
                      </p>
                      <p className="text-xs text-[var(--color-on-surface-variant)]">
                        {s.description}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-2 h-2 rounded-full ${meta.dot}`}
                        aria-hidden
                      />
                      <span
                        className={`text-xs font-medium ${meta.text}`}
                      >
                        {meta.label}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <h2 className="font-display text-xl font-bold text-[var(--color-on-surface)] mb-4">
              Aktuelle Vorfälle
            </h2>
            <div className="space-y-5">
              {incidents.map((i) => (
                <div
                  key={i.title}
                  className="bg-[var(--color-surface-container-low)] rounded-md p-5"
                >
                  <div className="flex items-center gap-3 mb-2">
                    <span className="text-[10px] font-bold uppercase tracking-[0.08em] px-2 py-0.5 rounded-full bg-[var(--color-status-confirmed)]/10 text-[var(--color-status-confirmed)]">
                      Gelöst
                    </span>
                    <span className="text-xs text-[var(--color-outline)]">
                      {i.date}
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-[var(--color-on-surface)] mb-1">
                    {i.title}
                  </p>
                  <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed">
                    {i.summary}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </MarketingPageShell>
  );
}
