import Link from "next/link";
import {
  BookOpen,
  Rocket,
  Code2,
  Puzzle,
  Webhook,
  Wallet,
  ShieldCheck,
  ArrowRight,
} from "lucide-react";
import {
  MarketingPageShell,
  PageHeader,
} from "@/components/marketing/page-shell";

export const metadata = {
  title: "Dokumentation - platzeo.de",
  description:
    "Einrichtung, Integration und Best Practices für platzeo.de. Alles, was Sie zum Start brauchen.",
};

const sections = [
  {
    icon: Rocket,
    title: "Erste Schritte",
    description: "Restaurant einrichten, Öffnungszeiten und Tische konfigurieren.",
    articles: [
      "Account anlegen & erstes Restaurant",
      "Öffnungszeiten und Schichten einrichten",
      "Tische und Bereiche definieren",
      "Buchungsseite aktivieren",
    ],
  },
  {
    icon: BookOpen,
    title: "Reservierungen",
    description: "Buchungen annehmen, verwalten und Gäste betreuen.",
    articles: [
      "Reservierungsfluss verstehen",
      "Manuelle Buchungen anlegen",
      "Gästeprofile und Notizen",
      "No-Shows und Stornierungen",
    ],
  },
  {
    icon: Code2,
    title: "Embed & Widget",
    description: "Die Buchung auf Ihrer eigenen Website integrieren.",
    articles: [
      "iFrame Embed einbauen",
      "JavaScript-Widget konfigurieren",
      "Styling und Anpassungen",
      "Events abonnieren",
    ],
    href: "/api-referenz",
  },
  {
    icon: Puzzle,
    title: "WordPress Plugin",
    description: "Installation, Gutenberg Block und Shortcode-Nutzung.",
    articles: [
      "Plugin installieren",
      "Gutenberg Block einsetzen",
      "Shortcode Parameter",
      "Fehlerbehebung",
    ],
    href: "/wordpress-plugin",
  },
  {
    icon: Webhook,
    title: "API & Webhooks",
    description: "Eigene Integrationen auf Basis der REST API.",
    articles: [
      "Authentifizierung",
      "Ressourcen und Endpunkte",
      "Webhook Events",
      "Rate Limits",
    ],
    href: "/api-referenz",
  },
  {
    icon: Wallet,
    title: "Treueprogramm",
    description: "Stempelkarten und Punktesystem mit Wallet-Pässen.",
    articles: [
      "Programm konfigurieren",
      "Apple Wallet Pässe",
      "Google Wallet Pässe",
      "Einlöse-Flow für das Personal",
    ],
  },
  {
    icon: ShieldCheck,
    title: "Sicherheit & DSGVO",
    description: "Datenverarbeitung, Hosting und Datenschutz.",
    articles: [
      "Auftragsverarbeitungsvertrag",
      "Backups und Datenresidenz",
      "Zwei-Faktor-Authentifizierung",
      "Datenexport und Löschung",
    ],
  },
];

export default function DokumentationPage() {
  return (
    <MarketingPageShell>
      <PageHeader
        eyebrow="Dokumentation"
        title="Hilfe & Anleitungen"
        subtitle="Alles, was Sie brauchen, um platzeo.de optimal zu nutzen. Von der Einrichtung bis zur API-Integration."
      />

      <section className="bg-[var(--color-surface-container-lowest)] py-16">
        <div className="max-w-6xl mx-auto px-6">
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {sections.map(({ icon: Icon, title, description, articles, href }) => (
              <div
                key={title}
                className="bg-[var(--color-surface-container-low)] rounded-md p-6 space-y-4"
              >
                <Icon className="w-5 h-5 text-[var(--color-primary)]" />
                <div>
                  <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)] mb-1">
                    {title}
                  </h2>
                  <p className="text-sm text-[var(--color-on-surface-variant)]">
                    {description}
                  </p>
                </div>
                <ul className="space-y-2 pt-2 border-t border-[var(--color-outline-variant)]/20">
                  {articles.map((a) => (
                    <li key={a}>
                      <span className="text-sm text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] transition-colors cursor-pointer">
                        {a}
                      </span>
                    </li>
                  ))}
                </ul>
                {href && (
                  <Link
                    href={href}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--color-primary)] hover:opacity-80 transition-opacity pt-1"
                  >
                    Mehr anzeigen
                    <ArrowRight className="w-3 h-3" />
                  </Link>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-[var(--color-surface-container-low)] py-16">
        <div className="max-w-3xl mx-auto px-6 text-center space-y-4">
          <h2 className="font-display text-2xl font-bold text-[var(--color-on-surface)]">
            Ihre Frage nicht dabei?
          </h2>
          <p className="text-[var(--color-on-surface-variant)]">
            Unser Support-Team antwortet in der Regel innerhalb weniger Stunden.
          </p>
          <Link
            href="/support"
            className="inline-flex items-center gap-2 gradient-primary text-white font-medium px-6 h-11 rounded-md hover:opacity-90 transition-opacity"
          >
            Support kontaktieren
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </section>
    </MarketingPageShell>
  );
}
