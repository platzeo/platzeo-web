import {
  ArrowLink,
  Item,
  MarketingPageShell,
  PageHeader,
  Section,
} from "@/components/marketing/page-shell";
import { marketingMetadata } from "@/components/marketing/site";

export const metadata = marketingMetadata({
  title: "Integrationen: WordPress, Widget, Wallet, API | platzeo.de",
  description:
    "So kommt platzeo.de auf Ihre Website und zu Ihren Gästen: WordPress-Plugin, JavaScript-Widget, iFrame, Apple Wallet, Google Wallet, Webhooks und REST-API.",
  path: "/integrationen",
});

// Only what exists. A link is given where there is a page that says more.
const integrations: {
  name: string;
  description: string;
  link?: { href: string; label: string };
}[] = [
  {
    name: "WordPress-Plugin",
    description:
      "Vier Gutenberg-Blöcke und vier Shortcodes für den Classic Editor. Sie verbinden Ihr Restaurant per Login oder API-Schlüssel.",
    link: { href: "/wordpress-plugin", label: "Zum Plugin" },
  },
  {
    name: "JavaScript-Widget",
    description:
      "Zwei Zeilen HTML: widget.js lädt Ihre Buchungsseite in die eigene Website, passt die Höhe automatisch an und meldet Buchungen als Events.",
    link: { href: "/api-referenz#embed", label: "Zum Widget" },
  },
  {
    name: "iFrame-Embed",
    description:
      "Die Buchungsseite unter /embed, per URL-Parameter konfigurierbar (Theme, Farbe, Sprache, kompakt). Mit widget.js passt sich die Höhe automatisch an.",
    link: { href: "/api-referenz#embed", label: "Zur Einbettung" },
  },
  {
    name: "Apple Wallet",
    description:
      "Signierte Treuekarten direkt aufs iPhone. Stempel und Punkte aktualisieren sich auf der Karte von selbst.",
  },
  {
    name: "Google Wallet",
    description:
      "Treuekarten per Save-Link für Android-Geräte. Der Stand der Karte wird nach jedem Stempel aktualisiert.",
  },
  {
    name: "Webhooks",
    description:
      "Echtzeit-Events bei Buchung, Änderung und Stornierung, jede Zustellung mit Signatur zum Prüfen.",
    link: { href: "/api-referenz#webhooks", label: "Zu den Webhooks" },
  },
  {
    name: "REST-API",
    description:
      "Eine API für Reservierungen, Gäste, freie Zeiten und Restaurantdaten, mit API-Schlüssel oder OAuth.",
    link: { href: "/api-referenz", label: "Zur API-Referenz" },
  },
];

export default function IntegrationenPage() {
  return (
    <MarketingPageShell>
      <PageHeader
        title="Überall erreichbar"
        subtitle="Von WordPress bis zur Wallet-App: platzeo.de fügt sich in die Werkzeuge ein, die Sie und Ihre Gäste bereits nutzen."
      />

      <section className="marketing-gutter grid grid-cols-1 gap-x-8 gap-y-10 pb-[72px] sm:grid-cols-2 lg:grid-cols-3 lg:gap-y-14 lg:pb-32">
        {integrations.map(({ name, description, link }) => (
          <Item key={name} title={name} as="h2">
            <p>{description}</p>
            {link && <ArrowLink href={link.href}>{link.label}</ArrowLink>}
          </Item>
        ))}
      </section>

      <Section
        tinted
        title="Integration fehlt?"
      >
        <div className="flex flex-col items-start gap-3">
          <p className="max-w-[640px] lg:text-lg">
            Schreiben Sie uns, welche Anbindung Sie für Ihr Restaurant
            brauchen.
          </p>
          <ArrowLink href="/support">Integration vorschlagen</ArrowLink>
        </div>
      </Section>
    </MarketingPageShell>
  );
}
