import {
  MarketingPageShell,
  PageHeader,
} from "@/components/marketing/page-shell";

export const metadata = {
  title: "Impressum - platzeo.de",
  description: "Impressum und Anbieterkennzeichnung der platzeo.de Plattform.",
};

export default function ImpressumPage() {
  return (
    <MarketingPageShell>
      <PageHeader
        eyebrow="Impressum"
        title="Anbieterkennzeichnung"
        subtitle="Angaben gemäß § 5 DDG (Digitale-Dienste-Gesetz)."
      />

      <section className="bg-[var(--color-surface-container-lowest)] py-16">
        <div className="max-w-3xl mx-auto px-6 space-y-10 text-sm text-[var(--color-on-surface-variant)] leading-relaxed">
          <div>
            <h2 className="font-display text-xl font-bold text-[var(--color-on-surface)] mb-3">
              Anbieter
            </h2>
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
            </p>
          </div>

          <div>
            <h2 className="font-display text-xl font-bold text-[var(--color-on-surface)] mb-3">
              Kontakt
            </h2>
            <p>
              Telefon: +49 5121 9570704
              <br />
              E-Mail: hallo@platzeo.de
            </p>
          </div>

          <div>
            <h2 className="font-display text-xl font-bold text-[var(--color-on-surface)] mb-3">
              Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV
            </h2>
            <p>
              Rath &amp; Blume GbR
              <br />
              Weingärten 22, 31134 Hildesheim
            </p>
          </div>

          <div>
            <h2 className="font-display text-xl font-bold text-[var(--color-on-surface)] mb-3">
              Streitschlichtung
            </h2>
            <p>
              Die Europäische Kommission stellt eine Plattform zur
              Online-Streitbeilegung (OS) bereit:{" "}
              <a
                href="https://ec.europa.eu/consumers/odr"
                className="text-[var(--color-primary)] underline underline-offset-2"
                target="_blank"
                rel="noopener noreferrer"
              >
                https://ec.europa.eu/consumers/odr
              </a>
              .
            </p>
            <p className="mt-3">
              Wir sind nicht bereit und nicht verpflichtet, an
              Streitbeilegungsverfahren vor einer
              Verbraucherschlichtungsstelle teilzunehmen.
            </p>
          </div>

          <div>
            <h2 className="font-display text-xl font-bold text-[var(--color-on-surface)] mb-3">
              Haftungsausschluss
            </h2>
            <p>
              Inhalte externer Links wurden vor ihrer Verknüpfung geprüft.
              Eine fortlaufende Kontrolle ohne konkrete Anhaltspunkte einer
              Rechtsverletzung ist nicht zumutbar. Bei Bekanntwerden von
              Rechtsverletzungen werden entsprechende Links umgehend entfernt.
            </p>
          </div>
        </div>
      </section>
    </MarketingPageShell>
  );
}
