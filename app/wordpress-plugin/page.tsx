import { Download } from "lucide-react";
import { MarketingPageShell } from "@/components/marketing/marketing-page";
import {
  Item,
  PageHeader,
  Section,
  TrialCta,
} from "@/components/marketing/page-shell";
import { marketingMetadata } from "@/components/marketing/site";
import { TRIAL_DAYS } from "@/lib/billing/plans";

export const metadata = marketingMetadata({
  title: "WordPress-Plugin für Tischreservierungen | platzeo.de",
  description:
    "Das offizielle platzeo.de Plugin für WordPress: vier Gutenberg-Blöcke und vier Shortcodes, verbunden per Login oder API-Schlüssel.",
  path: "/wordpress-plugin",
});

const features = [
  "4 Gutenberg-Blöcke mit Vorschau im Editor",
  "4 Shortcodes für den Classic Editor",
  "Verbindung per OAuth-Login oder API-Schlüssel aus platzeo, je Verbindung ein Restaurant",
  "Farben, Theme und Sprache wie in platzeo eingestellt, auf Wunsch je Website oder je Block anders",
  "Buchungsformular als iFrame Ihrer Buchungsseite oder nativ im HTML Ihrer Seite",
  "Aktivitäten und Veranstaltungen unter dem Formular (Attribut sections, nur im iFrame)",
  "Individuelle Formularfelder und Newsletter-Opt-in aus platzeo",
  "Deutsch und Englisch",
  "Open Source, GPL-2.0-or-later",
];

// The version of public/platzeo-reservations.zip, as its plugin header says
// (wordpress-plugin/platzeo-reservations/platzeo-reservations.php). Change
// both lines when a new zip is put into public/.
const PLUGIN_VERSION = "1.3.3";
const PLUGIN_REQUIREMENTS = "WordPress 6.3 bis 7.1, PHP ab 8.0";

const blocks = [
  {
    name: "Buchungsformular",
    shortcode: "[platzeo]",
    description:
      "Das komplette Reservierungsformular direkt auf Ihrer Seite. Als iFrame sieht es aus wie Ihre Buchungsseite; nativ übernimmt es die Schrift Ihrer Website, aber weder eigenes CSS noch die Schrift aus platzeo.",
  },
  {
    name: "Buchungs-Button",
    shortcode: "[platzeo_button]",
    description: "Ein Button, der das Formular in einem Overlay öffnet. Er braucht keine Verbindung.",
  },
  {
    name: "Verfügbarkeit",
    shortcode: "[platzeo_availability]",
    description:
      "Die nächsten freien Termine zum Anklicken. Ein Klick öffnet das Formular mit diesem Termin, auf der Seite oder im Overlay.",
  },
  {
    name: "Restaurant-Info",
    shortcode: "[platzeo_info]",
    description: "Name, Adresse, Telefon und Öffnungszeiten aus platzeo.",
  },
];

const steps = [
  {
    title: "Plugin installieren",
    description:
      "Laden Sie das ZIP auf dieser Seite herunter und installieren Sie es in WordPress unter Plugins → Neues Plugin hinzufügen → Plugin hochladen.",
  },
  {
    title: "Aktivieren",
    description:
      "Aktivieren Sie das Plugin über Plugins → Installierte Plugins im WordPress-Admin.",
  },
  {
    title: "Restaurant verbinden",
    description:
      "Gehen Sie zu Einstellungen → platzeo Reservations und klicken Sie auf „Mit platzeo verbinden“ (Login per OAuth). Oder erstellen Sie in platzeo unter Einstellungen → Verbindungen → API-Schlüssel einen Schlüssel und fügen Sie ihn ein. Verbinden können Inhaberinnen, Inhaber und die Restaurantleitung. Eine Verbindung gilt für genau ein Restaurant; es wird als Standard-Restaurant eingetragen. Theme, Sprache, Primärfarbe und Kompakt-Modus stellen Sie dort für alle Blöcke und Shortcodes ein. Ohne Angabe gilt, was Sie in platzeo eingestellt haben.",
  },
  {
    title: "Einbauen",
    description:
      "Fügen Sie einen der vier platzeo-Blöcke (Buchungsformular, Buchungs-Button, Verfügbarkeit, Restaurant-Info) im Gutenberg-Editor ein. Oder nutzen Sie die Shortcodes [platzeo], [platzeo_button], [platzeo_availability] und [platzeo_info].",
  },
];

const codeClass =
  "rounded bg-[var(--color-surface-container-low)] px-1.5 py-0.5 font-mono text-[0.875em] text-[var(--color-on-surface)]";

export default function WordPressPluginPage() {
  return (
    <MarketingPageShell>
      <PageHeader
        title="platzeo.de für WordPress"
        subtitle="Die offizielle Integration für WordPress-Websites. In unter 5 Minuten eingerichtet."
        action={
          <div className="flex flex-col items-start gap-1">
            <a
              href="/platzeo-reservations.zip"
              download
              className="group inline-flex min-h-12 items-center gap-2.5 text-lg font-bold text-[var(--color-primary)] xl:text-[1.1875rem]"
            >
              <Download className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
              ZIP herunterladen
            </a>
            <p className="text-[0.9375rem]">
              Version {PLUGIN_VERSION}, {PLUGIN_REQUIREMENTS}
            </p>
          </div>
        }
      />

      <Section title="Was Sie bekommen">
        <ul className="grid max-w-[720px] list-disc grid-cols-1 gap-x-8 gap-y-2 pl-5 marker:text-[var(--color-outline-variant)]">
          {features.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      </Section>

      <Section title="Vier Blöcke, vier Shortcodes">
        <div className="grid grid-cols-1 gap-x-8 gap-y-9 sm:grid-cols-2">
          {blocks.map((b) => (
            <Item key={b.shortcode} title={b.name}>
              <p>{b.description}</p>
              <code className={codeClass}>{b.shortcode}</code>
            </Item>
          ))}
        </div>
      </Section>

      <Section title="In vier Schritten live">
        <ol className="flex max-w-[720px] flex-col gap-7 lg:gap-9">
          {steps.map((s) => (
            <li key={s.title}>
              <Item title={s.title}>
                <p>{s.description}</p>
              </Item>
            </li>
          ))}
        </ol>
      </Section>

      <TrialCta title="Noch kein Konto bei platzeo.de?">
        Das Plugin benötigt ein Konto bei platzeo.de. Die Testphase dauert{" "}
        {TRIAL_DAYS} Tage und braucht keine Kreditkarte.
      </TrialCta>
    </MarketingPageShell>
  );
}
