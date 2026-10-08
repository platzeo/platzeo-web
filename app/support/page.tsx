import Link from "next/link";
import { Mail, MessageCircle, BookOpen, LifeBuoy } from "lucide-react";
import {
  MarketingPageShell,
  PageHeader,
} from "@/components/marketing/page-shell";
import { PLANS } from "@/lib/billing/plans";

export const metadata = {
  title: "Support - platzeo.de",
  description:
    "Kontakt, Hilfe und Dokumentation für platzeo.de. Wir sind für Sie da.",
};

const channels = [
  {
    icon: Mail,
    title: "E-Mail",
    description: "Antwort in der Regel innerhalb von 24 Stunden (Mo-Fr).",
    href: "mailto:support@platzeo.de",
    cta: "support@platzeo.de",
  },
  {
    icon: MessageCircle,
    title: "Live-Chat",
    description:
      "Direkter Chat mit unserem Support-Team - in Kürze verfügbar.",
    href: "#",
    cta: "Coming Soon",
    disabled: true,
  },
  {
    icon: BookOpen,
    title: "Dokumentation",
    description: "Die häufigsten Fragen finden Sie in unserer Hilfe.",
    href: "/dokumentation",
    cta: "Zur Dokumentation",
  },
  {
    icon: LifeBuoy,
    title: "Status",
    description: "Aktueller Systemstatus und aktuelle Vorfälle im Überblick.",
    href: "/status",
    cta: "Status prüfen",
  },
];

const topics = [
  "Mein Restaurant ist nicht erreichbar",
  "Wie ändere ich meinen Tarif?",
  "E-Mails an Gäste kommen nicht an",
  "WordPress-Plugin zeigt leere Seite",
  "Ich kann mich nicht einloggen",
  "Wie exportiere ich meine Daten?",
];

export default function SupportPage() {
  return (
    <MarketingPageShell>
      <PageHeader
        eyebrow="Support"
        title="Wir helfen gern"
        subtitle="Vier Wege, um schnell eine Antwort zu bekommen. Wählen Sie, was für Sie am besten passt."
      />

      <section className="bg-[var(--color-surface-container-lowest)] py-16">
        <div className="max-w-5xl mx-auto px-6">
          <div className="grid md:grid-cols-2 gap-6">
            {channels.map(({ icon: Icon, title, description, href, cta, disabled }) => {
              const content = (
                <>
                  <Icon className="w-5 h-5 text-[var(--color-primary)]" />
                  <div>
                    <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)] mb-1">
                      {title}
                    </h2>
                    <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed">
                      {description}
                    </p>
                  </div>
                  {disabled ? (
                    <span className="inline-block text-[10px] font-bold uppercase tracking-[0.08em] px-2 py-0.5 rounded-full bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)]">
                      {cta}
                    </span>
                  ) : (
                    <span className="text-sm font-medium text-[var(--color-primary)] group-hover:underline underline-offset-4">
                      {cta} →
                    </span>
                  )}
                </>
              );

              if (disabled) {
                return (
                  <div
                    key={title}
                    className="bg-[var(--color-surface-container-low)] rounded-md p-6 space-y-4 opacity-60 cursor-not-allowed"
                  >
                    {content}
                  </div>
                );
              }

              return (
                <Link
                  key={title}
                  href={href}
                  className="group bg-[var(--color-surface-container-low)] rounded-md p-6 space-y-4 hover:bg-[var(--color-surface-container)] transition-colors"
                >
                  {content}
                </Link>
              );
            })}
          </div>
        </div>
      </section>

      <section className="bg-[var(--color-surface-container-low)] py-16">
        <div className="max-w-3xl mx-auto px-6">
          <h2 className="font-display text-2xl font-bold text-[var(--color-on-surface)] mb-6">
            Häufige Themen
          </h2>
          <div className="bg-[var(--color-surface-container-lowest)] rounded-md divide-y divide-[var(--color-outline-variant)]/15">
            {topics.map((t) => (
              <Link
                key={t}
                href="/dokumentation"
                className="flex items-center justify-between px-5 py-4 hover:bg-[var(--color-surface-container-low)] transition-colors"
              >
                <span className="text-sm text-[var(--color-on-surface)]">
                  {t}
                </span>
                <span className="text-sm text-[var(--color-outline)]">→</span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-[var(--color-surface-container-lowest)] py-16">
        <div className="max-w-3xl mx-auto px-6 text-center space-y-3">
          <h2 className="font-display text-xl font-bold text-[var(--color-on-surface)]">
            Priorisierter Support im {PLANS.kette.name}-Tarif
          </h2>
          <p className="text-sm text-[var(--color-on-surface-variant)]">
            Anfragen von Kunden im {PLANS.kette.name}-Tarif beantworten wir
            bevorzugt. Schreiben Sie uns von der E-Mail-Adresse Ihres Kontos
            an{" "}
            <a
              href="mailto:support@platzeo.de"
              className="text-[var(--color-primary)] underline underline-offset-2"
            >
              support@platzeo.de
            </a>
            .
          </p>
        </div>
      </section>
    </MarketingPageShell>
  );
}
