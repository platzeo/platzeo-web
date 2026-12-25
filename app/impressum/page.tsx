import { MarketingPageShell } from "@/components/marketing/marketing-page";
import { PageHeader } from "@/components/marketing/page-shell";
import { LegalSections, type LegalSection } from "@/components/marketing/legal";
import { marketingMetadata } from "@/components/marketing/site";

export const metadata = marketingMetadata({
  title: "Impressum | platzeo.de",
  description: "Impressum und Anbieterkennzeichnung der platzeo.de Plattform.",
  path: "/impressum",
});

const sections: LegalSection[] = [
  {
    title: "Anbieter",
    body: (
      <p>
        platzeo.de – ein Service der Rath &amp; Blume GbR
        <br />
        <br />
        Rath &amp; Blume GbR
        <br />
        Weingärten 22
        <br />
        31134 Hildesheim
        <br />
        Deutschland
        <br />
        <br />
        Vertreten durch die Gesellschafter Linus Rath und Leon Blume.
      </p>
    ),
  },
  {
    title: "Zweigstelle",
    body: (
      <p>
        Rath &amp; Blume GbR
        <br />
        Am Dornbusch 23
        <br />
        23730 Altenkrempe
        <br />
        Deutschland
      </p>
    ),
  },
  {
    title: "Kontakt",
    body: (
      <p>
        Telefon: +49 5121 9570705
        <br />
        E-Mail: hallo@platzeo.de
      </p>
    ),
  },
  {
    title: "Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV",
    body: (
      <p>
        Linus Rath
        <br />
        Weingärten 22, 31134 Hildesheim
      </p>
    ),
  },
  {
    title: "Registereintrag",
    body: (
      <p>
        Die Rath &amp; Blume GbR ist nicht im Gesellschaftsregister
        eingetragen.
      </p>
    ),
  },
  {
    title: "Umsatzsteuer-Identifikationsnummer",
    body: (
      <p>
        Eine Umsatzsteuer-Identifikationsnummer nach § 27a UStG haben wir
        beantragt; sie ist uns noch nicht zugeteilt. Sobald sie vorliegt,
        nennen wir sie hier.
      </p>
    ),
  },
  {
    title: "Streitschlichtung",
    body: (
      <p>
        Wir sind nicht bereit und nicht verpflichtet, an
        Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle
        teilzunehmen.
      </p>
    ),
  },
  {
    title: "Haftungsausschluss",
    body: (
      <p>
        Inhalte externer Links wurden vor ihrer Verknüpfung geprüft. Eine
        fortlaufende Kontrolle ohne konkrete Anhaltspunkte einer
        Rechtsverletzung ist nicht zumutbar. Bei Bekanntwerden von
        Rechtsverletzungen werden entsprechende Links umgehend entfernt.
      </p>
    ),
  },
];

export default function ImpressumPage() {
  return (
    <MarketingPageShell>
      <PageHeader
        // Soft hyphen, so the word can break on a phone (finding TT-018).
        title={"Anbieter\u00adkennzeichnung"}
        subtitle="Angaben gemäß § 5 DDG (Digitale-Dienste-Gesetz)."
      />
      <LegalSections sections={sections} />
    </MarketingPageShell>
  );
}
