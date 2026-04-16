import { Clock } from "lucide-react";
import {
  MarketingPageShell,
  PageHeader,
} from "@/components/marketing/page-shell";

export const metadata = {
  title: "Status - platzeo.de",
  description: "Die Statusseite von platzeo.de ist bald verfügbar.",
};

export default function StatusPage() {
  return (
    <MarketingPageShell>
      <PageHeader
        eyebrow="Status"
        title="Demnächst verfügbar"
        subtitle="Unsere öffentliche Statusseite mit Live-Übersicht aller Dienste und Vorfälle ist in Vorbereitung."
      />

      <section className="bg-[var(--color-surface-container-lowest)] py-16">
        <div className="max-w-2xl mx-auto px-6">
          <div className="rounded-md p-8 flex items-center gap-5 bg-[var(--color-surface-container-low)] border border-[var(--color-outline-variant)]/20">
            <Clock className="w-7 h-7 text-[var(--color-primary)] shrink-0" />
            <div>
              <p className="font-display text-lg font-semibold text-[var(--color-on-surface)]">
                Coming soon
              </p>
              <p className="text-sm text-[var(--color-on-surface-variant)] mt-1 leading-relaxed">
                Wir arbeiten an einer transparenten Statusseite mit Echtzeitdaten zu allen platzeo.de Diensten. Bei Störungen informieren wir betroffene Kunden zwischenzeitlich direkt per E-Mail.
              </p>
            </div>
          </div>
        </div>
      </section>
    </MarketingPageShell>
  );
}
