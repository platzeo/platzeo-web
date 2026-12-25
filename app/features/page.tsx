import { MarketingPageShell } from "@/components/marketing/marketing-page";
import {
  ArrowLink,
  Item,
  ItemGrid,
  PageHeader,
  Section,
  TrialCta,
} from "@/components/marketing/page-shell";
import { marketingMetadata } from "@/components/marketing/site";
import { siteFacts } from "@/components/marketing/site-facts";
import { LOYALTY_PRICE, MAX_RESTAURANTS } from "@/lib/billing/plan-texts";
import { VAT_INCLUDED_SHORT } from "@/lib/billing/plans";

export const metadata = marketingMetadata({
  title: "Funktionen: Reservierungen, Tische, Buchungsseite | platzeo.de",
  description:
    "Was platzeo.de kann: Online-Reservierungen, Warteliste, Raumplan, Gästeliste, eine eigene Buchungsseite, Team-App, Veranstaltungen und Treueprogramm.",
  path: "/features",
});

type Feature = { title: string; description: string };
type Group = { title: string; items: Feature[]; link?: { href: string; label: string } };

// Only what exists, by what an owner wants to do. What a restaurant needs
// first stands first. What depends on the server comes from siteFacts().
const groups = ({ noShowProtection, directory }: { noShowProtection: boolean; directory: boolean }): Group[] => [
  {
    title: "Reservierungen annehmen",
    items: [
      {
        title: "Gäste ändern selbst",
        description: "Über den Link in der Bestätigung ändern Ihre Gäste Tag, Uhrzeit und Personenzahl oder sagen ab.",
      },
      {
        title: "Warteliste",
        description: "Ist der Abend voll, tragen sich Gäste ein. Wird ein Tisch frei, bieten Sie ihn mit einem Klick an.",
      },
      {
        title: "Anfragen von Gruppen",
        description: "Ab wie vielen Personen Sie erst gefragt werden möchten, legen Sie fest.",
      },
      {
        title: "Feiertage und besondere Tage",
        description: "Tage mit eigenen Öffnungszeiten, Betriebsferien und Feiertage tragen Sie einmal ein.",
      },
      {
        title: "Telefon und Laufkundschaft",
        description: "Name, Uhrzeit, Personen, fertig. Den passenden Tisch wählt platzeo.",
      },
      {
        title: "Stammtische",
        description: "Eine Reservierung wiederholt sich jede Woche, alle zwei oder alle vier Wochen.",
      },
    ],
  },
  {
    title: "Zu platzeo wechseln",
    items: [
      {
        title: "Gäste und Reservierungen mitnehmen",
        description: "Aus einer Excel- oder CSV-Datei. Vor dem Import sehen Sie, was dazukommt.",
      },
      {
        title: "Einrichten lassen",
        description: "Ein KI-Assistent wie Claude oder ChatGPT fragt nach Öffnungszeiten und Tischen und trägt sie ein.",
      },
    ],
    link: { href: "/wechseln", label: "So läuft der Umzug" },
  },
  {
    title: "Weniger leere Tische",
    items: [
      ...(noShowProtection
        ? [
            {
              title: "Schutz vor No-Shows",
              description: "Gäste hinterlegen eine Karte oder zahlen an. Ab wie vielen Personen und wie viel, legen Sie fest.",
            },
          ]
        : []),
      {
        title: "Erinnerung vor dem Besuch",
        description: "Eine E-Mail erinnert Ihre Gäste. Sie sagen darin mit einem Klick zu oder ab.",
      },
    ],
  },
  {
    title: "Gefunden werden",
    items: [
      {
        title: "Eigene Buchungsseite",
        description: "Mit Ihrem Logo, Ihren Farben und Bildern, auf Deutsch oder Englisch. Auf Wunsch unter Ihrer eigenen Domain.",
      },
      {
        title: "Formular auf Ihrer Website",
        description: "Für WordPress, Wix, Jimdo und jede andere Website.",
      },
      {
        title: "QR-Code für den Tisch",
        description: "Einen Tischaufsteller mit Ihrem Logo drucken Sie selbst.",
      },
      ...(directory
        ? [
            {
              title: "Verzeichnis",
              description: "Auf Wunsch finden Gäste freie Tische bei Ihnen auch auf platzeo.de, ohne Provision.",
            },
          ]
        : []),
    ],
    link: { href: "/integrationen", label: "Alle Integrationen ansehen" },
  },
  {
    title: "Durch den Abend",
    items: [
      {
        title: "Raumplan",
        description: "Tische nach Bereichen, wie sie stehen. Sie sehen, wo Gäste sitzen und wer als Nächstes kommt.",
      },
      {
        title: "Team-App",
        description: "Reservierungen, Tische und Treuekarten auf Handys und Tablets mit Android.",
      },
      {
        title: "Tagesplan zum Drucken",
        description: "Alle Reservierungen eines Tages auf einem Blatt, mit Tisch und Notizen.",
      },
      {
        title: "Veranstaltungen und Aktivitäten",
        description: "Gäste melden sich zum Weinabend an oder buchen die Kegelbahn, auf derselben Seite wie den Tisch.",
      },
    ],
  },
  {
    title: "Gäste, die wiederkommen",
    items: [
      {
        title: "Gästeliste",
        description: "Besuche, Notizen und Allergien zu jedem Gast. Doppelte Einträge führen Sie zusammen.",
      },
      {
        title: "Eigene Worte",
        description: "Die E-Mails an Ihre Gäste ergänzen Sie mit eigenem Text. Nach dem Besuch bitten Sie um eine Bewertung.",
      },
      {
        title: "Treueprogramm",
        description: `Stempel oder Punkte, auch in Apple Wallet und Google Wallet. In der Testphase enthalten, danach als Add-on für ${LOYALTY_PRICE} im Monat ${VAT_INCLUDED_SHORT}`,
      },
      {
        title: "Gutscheine",
        description: "Sie verkaufen und drucken sie im Restaurant. Eingelöst werden sie auch in Teilen.",
      },
    ],
  },
  {
    title: "Den Überblick behalten",
    items: [
      {
        title: "Mehrere Restaurants",
        description: `Bis zu ${MAX_RESTAURANTS} in einem Konto, je nach Tarif.`,
      },
      {
        title: "Rollen für Ihr Team",
        description: "Wer was sehen und ändern darf, bestimmen Sie. Die Anmeldung sichern Sie mit einem zweiten Faktor.",
      },
      {
        title: "Auswertung",
        description: "Wie viele Gäste kommen, wann, und an welcher Stelle Besucher Ihrer Buchungsseite abbrechen.",
      },
      {
        title: "Server in Deutschland",
        description: "Gäste und Reservierungen exportieren Sie jederzeit selbst.",
      },
    ],
  },
];

export default async function FeaturesPage() {
  return (
    <MarketingPageShell>
      <PageHeader
        title="Funktionen"
      />

      {groups(await siteFacts()).map(({ title, items, link }) => (
        <Section key={title} title={title} intro={link && <ArrowLink href={link.href}>{link.label}</ArrowLink>}>
          <ItemGrid>
            {items.map(({ title, description }) => (
              <Item key={title} title={title}>
                <p>{description}</p>
              </Item>
            ))}
          </ItemGrid>
        </Section>
      ))}

      <TrialCta title="Probieren Sie es mit Ihrem Restaurant aus" />
    </MarketingPageShell>
  );
}
