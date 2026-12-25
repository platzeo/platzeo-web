import { MarketingPageShell } from "@/components/marketing/marketing-page";
import {
  ArrowLink,
  Item,
  ItemGrid,
  PageHeader,
  Section,
} from "@/components/marketing/page-shell";
import { marketingMetadata } from "@/components/marketing/site";

export const metadata = marketingMetadata({
  title: "Integrationen: Website, Kalender, Newsletter, API | platzeo.de",
  description:
    "Womit platzeo.de zusammenarbeitet: WordPress, Wix, Jimdo und andere Websites, Google Kalender, Outlook, Slack, Brevo, Mailchimp, Apple Wallet, Google Wallet und eine API.",
  path: "/integrationen",
});

// Only what exists, by what an owner wants to do. A link is given where there
// is a page that says more.
type Integration = { name: string; description: string; link?: { href: string; label: string } };
const groups: { title: string; items: Integration[] }[] = [
  {
    title: "Auf Ihrer Website",
    items: [
      {
        name: "WordPress",
        description: "Ein Plugin mit Blöcken für Formular, Button, freie Zeiten und Öffnungszeiten.",
        link: { href: "/wordpress-plugin", label: "Zum Plugin" },
      },
      {
        name: "Wix, Jimdo, Squarespace und andere",
        description: "Schritt für Schritt, auch für Webflow, Shopify und IONOS.",
        link: { href: "/dokumentation", label: "Zu den Anleitungen" },
      },
      {
        name: "Joomla und TYPO3",
        description: "Ein Plugin für Joomla und eine Erweiterung für TYPO3, beide zum Herunterladen.",
        link: { href: "/dokumentation/website-joomla", label: "Zur Anleitung" },
      },
      {
        name: "Jede andere Website",
        description: "Zwei Zeilen HTML oder ein iFrame. Die Höhe passt sich von selbst an.",
        link: { href: "/api-referenz#embed", label: "Zum Widget" },
      },
    ],
  },
  {
    title: "Für Ihr Team",
    items: [
      {
        name: "Team-App",
        description: "Reservierungen, Tische und Treuekarten auf Handys und Tablets mit Android.",
        link: { href: "/dokumentation/staff-app-screens", label: "Was die App kann" },
      },
      {
        name: "Google Kalender, Outlook und Apple Kalender",
        description: "Ihre Reservierungen erscheinen im Kalender, den Sie ohnehin benutzen.",
        link: { href: "/dokumentation/verbindungen", label: "Zur Anleitung" },
      },
      {
        name: "Slack und Microsoft Teams",
        description: "Neue Reservierungen, Anfragen und Stornierungen kommen in einen Kanal Ihres Teams.",
      },
      {
        name: "Claude und ChatGPT",
        description: "Ein KI-Assistent richtet Ihr Restaurant ein und trägt Reservierungen ein.",
        link: { href: "/dokumentation/ki-assistent", label: "So verbinden Sie ihn" },
      },
    ],
  },
  {
    title: "Für Ihre Gäste",
    items: [
      {
        name: "Apple Wallet und Google Wallet",
        description: "Treuekarten auf dem Handy. Stempel und Punkte aktualisieren sich von selbst.",
      },
      {
        name: "Brevo, Mailchimp und CleverReach",
        description: "Beim Reservieren melden sich Gäste auch zu Ihrem Newsletter an.",
      },
      {
        name: "Google Analytics, Matomo und Meta-Pixel",
        description: "Sie sehen, wie viele Besucher der Buchungsseite reservieren. Gezählt wird nur, wer zustimmt.",
      },
    ],
  },
  {
    title: "Für eigene Software",
    items: [
      {
        name: "API",
        description: "Reservierungen, Gäste und freie Zeiten lesen und ändern.",
        link: { href: "/api-referenz", label: "Zur API-Referenz" },
      },
      {
        name: "Webhooks",
        description: "platzeo ruft Ihre Adresse auf, sobald sich etwas ändert.",
        link: { href: "/api-referenz#webhooks", label: "Zu den Webhooks" },
      },
    ],
  },
];

export default function IntegrationenPage() {
  return (
    <MarketingPageShell>
      <PageHeader
        title="Integrationen"
      />

      {groups.map(({ title, items }) => (
        <Section key={title} title={title}>
          <ItemGrid>
            {items.map(({ name, description, link }) => (
              <Item key={name} title={name}>
                <p>{description}</p>
                {link && <ArrowLink href={link.href}>{link.label}</ArrowLink>}
              </Item>
            ))}
          </ItemGrid>
        </Section>
      ))}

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
