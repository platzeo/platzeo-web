import Link from "next/link";
import { Puzzle, Check, Download, ArrowRight } from "lucide-react";
import {
  MarketingPageShell,
  PageHeader,
} from "@/components/marketing/page-shell";
import { TRIAL_DAYS } from "@/lib/billing/plans";

export const metadata = {
  title: "WordPress Plugin - platzeo.de",
  description:
    "Das offizielle platzeo.de Plugin für WordPress. Vier Gutenberg-Blöcke und Shortcodes für jede Seite.",
};

const features = [
  "4 Gutenberg-Blöcke mit Vorschau im Editor",
  "4 Shortcodes für den Classic Editor",
  "Verbindung per OAuth-Login oder API-Key aus dem platzeo-Dashboard",
  "Übernahme Ihrer Primärfarbe, Light/Dark/Auto-Theme",
  "Natives Buchungsformular ohne iframe, mobile-optimiert",
  "Individuelle Formularfelder und Newsletter-Opt-in aus Ihrem Dashboard",
  "Deutsch und Englisch",
  "Open Source - GPL-2.0-or-later",
];

const PLUGIN_VERSION = "1.1.0";
const PLUGIN_UPDATED = "26. August 2026";

const blocks = [
  {
    name: "Buchungsformular",
    shortcode: "[platzeo]",
    description: "Das komplette Reservierungsformular direkt auf Ihrer Seite.",
  },
  {
    name: "Buchungs-Button",
    shortcode: "[platzeo_button]",
    description: "Call-to-Action, der das Formular in einem Overlay öffnet.",
  },
  {
    name: "Verfügbarkeit",
    shortcode: "[platzeo_availability]",
    description: "Die nächsten freien Termine als klickbare Chips.",
  },
  {
    name: "Restaurant-Info",
    shortcode: "[platzeo_info]",
    description: "Name, Adresse, Telefon und Öffnungszeiten aus Ihrem Dashboard.",
  },
];

const steps = [
  {
    title: "Plugin installieren",
    description:
      "Suchen Sie im WordPress Plugin-Store nach „platzeo“ oder laden Sie das ZIP hier herunter und installieren Sie es manuell.",
  },
  {
    title: "Aktivieren",
    description:
      "Aktivieren Sie das Plugin über Plugins → Installiert im WordPress-Admin.",
  },
  {
    title: "Restaurant verbinden",
    description:
      "Gehen Sie zu Einstellungen → platzeo Reservations und klicken Sie auf „Mit platzeo verbinden“ (Login per OAuth) – oder erstellen Sie im platzeo-Dashboard unter Einstellungen → API / Integrationen einen API-Key und fügen Sie ihn ein. Anschließend wählen Sie Ihr Standard-Restaurant.",
  },
  {
    title: "Einbauen",
    description:
      "Fügen Sie einen der vier platzeo-Blöcke (Buchungsformular, Buchungs-Button, Verfügbarkeit, Restaurant-Info) im Gutenberg-Editor ein – oder nutzen Sie die Shortcodes [platzeo], [platzeo_button], [platzeo_availability] und [platzeo_info].",
  },
];

export default function WordPressPluginPage() {
  return (
    <MarketingPageShell>
      <PageHeader
        eyebrow="WordPress Plugin"
        title="platzeo.de für WordPress"
        subtitle="Die offizielle Integration für WordPress-Websites. In unter 5 Minuten eingerichtet."
      />

      <section className="bg-[var(--color-surface-container-lowest)] py-16">
        <div className="max-w-5xl mx-auto px-6">
          <div className="bg-[var(--color-surface-container-low)] rounded-md p-8 md:p-10 flex flex-col md:flex-row gap-10 items-center">
            <div className="flex-shrink-0">
              <div className="w-20 h-20 rounded-md gradient-primary flex items-center justify-center">
                <Puzzle className="w-10 h-10 text-white" />
              </div>
            </div>
            <div className="flex-1 space-y-4">
              <div>
                <p className="text-xs text-[var(--color-outline)] tabular-nums">
                  Version {PLUGIN_VERSION} · Aktualisiert am {PLUGIN_UPDATED}
                </p>
                <h2 className="font-display text-2xl font-bold text-[var(--color-on-surface)] mt-1">
                  platzeo.de Reservierungen
                </h2>
                <p className="text-sm text-[var(--color-on-surface-variant)] mt-1">
                  Kompatibel mit WordPress 6.0 bis 6.8 · PHP 8.0+
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-3">
                <a
                  href="/platzeo-reservations.zip"
                  download
                  className="gradient-primary text-white font-medium px-5 h-11 rounded-md flex items-center justify-center gap-2 hover:opacity-90 transition-opacity"
                >
                  <Download className="w-4 h-4" />
                  ZIP herunterladen (v{PLUGIN_VERSION})
                </a>
                <span
                  aria-disabled="true"
                  title="Die Veröffentlichung im WordPress Plugin-Verzeichnis ist in Vorbereitung."
                  className="bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)] font-medium px-5 h-11 rounded-md flex items-center justify-center gap-2 cursor-not-allowed opacity-70 select-none"
                >
                  WordPress Plugin-Store · bald verfügbar
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="bg-[var(--color-surface-container-lowest)] pb-16">
        <div className="max-w-5xl mx-auto px-6 grid md:grid-cols-2 gap-10">
          <div>
            <h2 className="font-display text-2xl font-bold text-[var(--color-on-surface)] mb-5">
              Was Sie bekommen
            </h2>
            <ul className="space-y-3">
              {features.map((f) => (
                <li
                  key={f}
                  className="flex items-start gap-3 text-sm text-[var(--color-on-surface-variant)]"
                >
                  <Check className="w-4 h-4 text-[var(--color-primary)] flex-shrink-0 mt-0.5" />
                  <span>{f}</span>
                </li>
              ))}
            </ul>

            <h3 className="font-display text-lg font-bold text-[var(--color-on-surface)] mt-10 mb-4">
              4 Blöcke, 4 Shortcodes
            </h3>
            <ul className="space-y-3">
              {blocks.map((b) => (
                <li key={b.shortcode} className="text-sm">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className="font-semibold text-[var(--color-on-surface)]">
                      {b.name}
                    </span>
                    <code className="text-xs bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)] px-1.5 py-0.5 rounded">
                      {b.shortcode}
                    </code>
                  </div>
                  <p className="text-[var(--color-on-surface-variant)] mt-0.5">
                    {b.description}
                  </p>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h2 className="font-display text-2xl font-bold text-[var(--color-on-surface)] mb-5">
              In 4 Schritten live
            </h2>
            <ol className="space-y-5">
              {steps.map((s, i) => (
                <li key={s.title} className="flex gap-4">
                  <span className="font-display text-lg font-bold text-[var(--color-outline)] tabular-nums flex-shrink-0">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-[var(--color-on-surface)]">
                      {s.title}
                    </p>
                    <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed mt-1">
                      {s.description}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      <section className="bg-[var(--color-surface-container-low)] py-16">
        <div className="max-w-3xl mx-auto px-6 text-center space-y-4">
          <h2 className="font-display text-2xl font-bold text-[var(--color-on-surface)]">
            Noch kein platzeo.de Account?
          </h2>
          <p className="text-[var(--color-on-surface-variant)]">
            Das Plugin benötigt einen aktiven platzeo.de Account. {TRIAL_DAYS} Tage
            kostenlos testen.
          </p>
          <Link
            href="/signup"
            className="inline-flex items-center gap-2 gradient-primary text-white font-medium px-6 h-11 rounded-md hover:opacity-90 transition-opacity"
          >
            Kostenlos starten
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </section>
    </MarketingPageShell>
  );
}
