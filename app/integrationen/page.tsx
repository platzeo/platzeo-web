import Link from "next/link";
import {
  Globe,
  Wallet,
  Smartphone,
  Puzzle,
  Code2,
  Zap,
  ShieldCheck,
  LayoutTemplate,
  ArrowRight,
} from "lucide-react";
import {
  MarketingPageShell,
  PageHeader,
} from "@/components/marketing/page-shell";

export const metadata = {
  title: "Integrationen - platzeo.de",
  description:
    "Alle Integrationen und Buchungskanäle von platzeo.de auf einen Blick.",
};

const integrations = [
  {
    icon: Globe,
    name: "Reserve with Google",
    description:
      "Gäste buchen direkt aus Google Maps und der Google Suche. Echtzeit-Verfügbarkeit und bidirektionale Synchronisation.",
    tag: "Coming Soon",
    href: "#",
  },
  {
    icon: Wallet,
    name: "Apple Wallet",
    description:
      "Signierte .pkpass-Treuekarten direkt aufs iPhone. Stempel und Punkte werden live aktualisiert.",
    tag: "Wallet",
    href: "#",
  },
  {
    icon: Smartphone,
    name: "Google Wallet",
    description:
      "Treuekarten per Save-Link für Android-Geräte. Push-Benachrichtigungen bei neuen Stempeln.",
    tag: "Wallet",
    href: "#",
  },
  {
    icon: Puzzle,
    name: "WordPress Plugin",
    description:
      "Gutenberg Block, Classic Editor Shortcode und 1-Klick-Setup. Kompatibel mit allen modernen Themes.",
    tag: "Plugin",
    href: "/wordpress-plugin",
  },
  {
    icon: Code2,
    name: "JavaScript Widget",
    description:
      "Zwei Zeilen HTML, fertig: widget.js lädt Ihre Buchungsseite in die eigene Website, passt die Höhe automatisch an und meldet Buchungen als Events.",
    tag: "Embed",
    href: "/api-referenz#embed",
  },
  {
    icon: Zap,
    name: "REST API",
    description:
      "Vollständige API für eigene Integrationen, POS-Systeme und Reporting. OpenAPI-Spezifikation verfügbar.",
    tag: "API",
    href: "/api-referenz",
  },
  {
    icon: ShieldCheck,
    name: "Webhooks",
    description:
      "Echtzeit-Events bei Buchung, Änderung, Stornierung. Mit Signatur-Verifikation.",
    tag: "Events",
    href: "/api-referenz",
  },
  {
    icon: LayoutTemplate,
    name: "iFrame Embed",
    description:
      "Universell einsetzbar: die Buchungsseite unter /embed, per URL-Parameter konfigurierbar (Theme, Farbe, Sprache, kompakt). Höhe passt sich mit widget.js automatisch an.",
    tag: "Embed",
    href: "/api-referenz#embed",
  },
];

export default function IntegrationenPage() {
  return (
    <MarketingPageShell>
      <PageHeader
        eyebrow="Integrationen"
        title="Überall erreichbar"
        subtitle="Von Google bis WordPress - platzeo.de integriert sich in die Tools, die Sie bereits nutzen."
      />

      <section className="bg-[var(--color-surface-container-lowest)] py-20">
        <div className="max-w-6xl mx-auto px-6">
          <div className="grid md:grid-cols-2 md:gap-x-16">
            {integrations.map(({ icon: Icon, name, description, tag, href }) => (
              <Link
                key={name}
                href={href}
                className="group flex items-start gap-4 py-7 border-b border-[var(--color-outline-variant)]/15 hover:bg-[var(--color-surface-container-low)] -mx-4 px-4 transition-colors"
              >
                <Icon className="w-5 h-5 text-[var(--color-primary)] flex-shrink-0 mt-0.5" />
                <div className="flex-1">
                  <div className="flex items-baseline gap-2.5 mb-1">
                    <span className="text-base font-semibold text-[var(--color-on-surface)]">
                      {name}
                    </span>
                    <span className="text-[9px] font-bold uppercase tracking-[0.07em] text-[var(--color-outline)]">
                      {tag}
                    </span>
                  </div>
                  <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed">
                    {description}
                  </p>
                </div>
                <ArrowRight className="w-4 h-4 text-[var(--color-outline)] opacity-0 group-hover:opacity-100 transition-opacity mt-1" />
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-[var(--color-surface-container-low)] py-16">
        <div className="max-w-3xl mx-auto px-6 text-center space-y-4">
          <h2 className="font-display text-2xl font-bold text-[var(--color-on-surface)]">
            Integration fehlt?
          </h2>
          <p className="text-[var(--color-on-surface-variant)]">
            Schreiben Sie uns - wir bauen ständig neue Anbindungen auf Anfrage.
          </p>
          <Link
            href="/support"
            className="inline-flex items-center gap-2 text-sm font-medium text-[var(--color-primary)] hover:opacity-80 transition-opacity"
          >
            Integration vorschlagen
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </section>
    </MarketingPageShell>
  );
}
