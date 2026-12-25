import Link from "next/link";
import { MarketingPageShell } from "@/components/marketing/marketing-page";
import {
  Item,
  ItemGrid,
  PageHeader,
  Section,
  TrialButton,
  TrialCta,
  textLinkClass,
} from "@/components/marketing/page-shell";
import { marketingMetadata } from "@/components/marketing/site";
import { siteFacts } from "@/components/marketing/site-facts";
import { VAT_INCLUDED } from "@/lib/billing/plans";
import { Calculator } from "./calculator";

export const metadata = marketingMetadata({
  title: "Zu platzeo wechseln: Kosten, Umzug, alte Buchungen | platzeo.de",
  description:
    "Von Quandoo, resmio, TheFork oder dem Reservierungsbuch zu platzeo: was es kostet, was mitkommt und was mit bestehenden Buchungen geschieht.",
  path: "/wechseln",
});

// Read on this day, from their own pages where there is one. A provider whose
// price could not be read has no number here. Check the page before you change a line.
const READ_ON = "24. Dezember 2026";
const OTHERS = [
  {
    name: "resmio",
    text: "Premium 69,90 €, Ultimate 129,90 € im Monat, jeweils zzgl. MwSt., Mindestlaufzeit 12 Monate. Reservierungen ohne Provision, 6 % auf Gutscheine und Tickets. Der Tarif Basic kostet nichts.",
    source: "Preisliste von resmio",
    href: "https://www.resmio.com/preise",
  },
  {
    name: "TheFork",
    text: "Keine öffentlichen Preise. Für Reservierungen über TheFork, Tripadvisor und Partner fällt ein Anteil der durchschnittlichen Rechnung je Gast an, über die eigene Website nicht.",
    source: "Preisseite von TheFork Manager",
    href: "https://www.theforkmanager.com/en/restaurant-software-price",
  },
  {
    name: "Quandoo",
    text: "Quandoo nimmt laut Tageskarte seit dem 1. Oktober 2026 keine Reservierungen mehr an und hat angekündigt, Website und App zum 31. Dezember 2026 abzuschalten.",
    source: "Bericht der Tageskarte",
    href: "https://www.tageskarte.io/gastronomie/detail/restaurant-reservierungsplattform-quandoo-stellt-betrieb-bis-ende-2026-ein.html",
  },
];

export default async function SwitchPage() {
  const { noShowProtection: guestsCanPay } = await siteFacts();
  return (
    <MarketingPageShell>
      <PageHeader
        title="Zu platzeo wechseln"
        subtitle="Ihre Gäste und kommenden Reservierungen nehmen Sie mit. Eine Gebühr je Gast gibt es für Reservierungen nicht."
        action={<TrialButton />}
      />

      <Section
        title="Was es kostet"
        intro={
          <>
            <p>Tragen Sie ein, was auf Ihrer letzten Abrechnung steht.</p>
            <p>
              Alles zum Preis von platzeo ({VAT_INCLUDED}) steht auf der{" "}
              <Link href="/preise" className={textLinkClass}>
                Preisseite
              </Link>
              .
            </p>
          </>
        }
      >
        <Calculator />
      </Section>

      <Section title="Was andere verlangen" intro={<p>Gelesen am {READ_ON}, die Quelle steht jeweils dabei.</p>}>
        <div className="flex flex-col gap-9">
          {OTHERS.map(({ name, text, source, href }) => (
            <Item key={name} title={name}>
              <p className="max-w-[640px]">
                {text}
                {guestsCanPay && name === "resmio" &&
                  " Bei platzeo kosten online bezahlte Gutscheine und Plätze 1,5 %, dazu die Gebühren von Stripe."}
              </p>
              <a href={href} target="_blank" rel="noopener noreferrer nofollow" className={`inline-flex min-h-11 items-center ${textLinkClass}`}>
                {source}
              </a>
            </Item>
          ))}
        </div>
      </Section>

      <Section title="Was mitkommt" tinted>
        <ItemGrid>
          <Item title="Gäste">
            <p>
              Name, E-Mail-Adresse, Telefonnummer und Notizen aus einer Excel- oder CSV-Datei. Eine
              Newsletter-Einwilligung kommt mit, wenn das Datum der Zustimmung dabeisteht.
            </p>
          </Item>
          <Item title="Kommende Reservierungen">
            <p>
              Sie bekommen gleich einen freien Tisch und zählen nicht gegen Ihr Kontingent. Vergangene Reservierungen
              bleiben im alten System.
            </p>
          </Item>
          <Item title="Vorher geprüft">
            <p>
              Vor dem Import sehen Sie, was dazukommt und welche Zeilen nicht stimmen. Sieben Tage lang lässt er sich
              als Ganzes zurücknehmen.
            </p>
          </Item>
          <Item title="Aus dem Reservierungsbuch">
            <p>
              Tragen Sie die kommenden Reservierungen von Hand ein oder schreiben Sie sie in eine Tabelle und
              importieren Sie diese.
            </p>
          </Item>
        </ItemGrid>
        <Link href="/dokumentation/umzug" className={`mt-8 inline-flex min-h-11 items-center ${textLinkClass}`}>
          Anleitung zum Umzug
        </Link>
      </Section>

      <Section title="So lange dauert es" className="pt-16 lg:pt-28">
        <ItemGrid>
          <Item title="Einrichten">
            <p>Öffnungszeiten, Tische und Buchungsseite: in weniger als 10 Minuten einsatzbereit.</p>
          </Item>
          <Item title="Daten übernehmen">
            <p>Wenige Minuten, sobald Sie die Datei aus dem alten System haben.</p>
          </Item>
          <Item title="Link tauschen">
            <p>
              Ersetzen Sie den Link oder das Formular auf Ihrer Website, in Ihrem Google-Unternehmensprofil und in den
              sozialen Medien.
            </p>
          </Item>
        </ItemGrid>
      </Section>

      <Section title="Was mit alten Buchungen geschieht">
        <div className="flex max-w-[640px] flex-col gap-4 lg:text-lg">
          <p>
            Übernommene Reservierungen stehen in Ihrem Kalender wie jede andere. Ihre Gäste bekommen dazu keine E-Mail,
            auch keine Erinnerung.
          </p>
          <p>
            Die Links in den alten Bestätigungen führen weiter zum alten System. Sagt dort jemand ab, tragen Sie es bei
            platzeo nach.
          </p>
          <p>
            Schalten Sie im alten System neue Buchungen ab, sobald der neue Link online ist, und kündigen Sie es erst,
            wenn die letzte dort gebuchte Reservierung vorbei ist.
          </p>
        </div>
      </Section>

      <TrialCta title="Probieren Sie es neben Ihrem alten System aus" />
    </MarketingPageShell>
  );
}
