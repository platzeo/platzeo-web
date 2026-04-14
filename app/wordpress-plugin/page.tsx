import Link from "next/link";
import { Puzzle, Check, Download, ArrowRight } from "lucide-react";
import {
  MarketingPageShell,
  PageHeader,
} from "@/components/marketing/page-shell";

export const metadata = {
  title: "WordPress Plugin - platzeo.de",
  description:
    "Das offizielle platzeo.de Plugin für WordPress. Gutenberg Block und Shortcode für jede Seite.",
};

const features = [
  "Gutenberg Block mit Live-Vorschau im Editor",
  "Shortcode [platzeo] für den Classic Editor",
  "1-Klick-Setup mit Ihrer Restaurant-URL",
  "Übernahme Ihrer Farben und Ihres Logos",
  "Mobile-optimiert und Accessibility-konform",
  "Vollständig auf Deutsch",
  "Automatische Updates",
  "Open Source - MIT-Lizenz",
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
      "Gehen Sie zu Einstellungen → platzeo und geben Sie Ihren Restaurant-Slug ein.",
  },
  {
    title: "Einbauen",
    description:
      "Fügen Sie den platzeo-Block auf einer beliebigen Seite ein oder verwenden Sie den Shortcode [platzeo].",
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
                  Version 1.0.3 · Aktualisiert am 14. April 2026
                </p>
                <h2 className="font-display text-2xl font-bold text-[var(--color-on-surface)] mt-1">
                  platzeo.de Reservierungen
                </h2>
                <p className="text-sm text-[var(--color-on-surface-variant)] mt-1">
                  Kompatibel mit WordPress 6.0+
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-3">
                <a
                  href="#"
                  className="gradient-primary text-white font-medium px-5 h-11 rounded-md flex items-center justify-center gap-2 hover:opacity-90 transition-opacity"
                >
                  <Download className="w-4 h-4" />
                  ZIP herunterladen
                </a>
                <a
                  href="#"
                  className="bg-[var(--color-surface-container)] text-[var(--color-on-surface)] font-medium px-5 h-11 rounded-md flex items-center justify-center gap-2 hover:bg-[var(--color-surface-container-high)] transition-colors"
                >
                  WordPress Plugin-Store
                </a>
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
            Das Plugin benötigt einen aktiven platzeo.de Account. 14 Tage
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
