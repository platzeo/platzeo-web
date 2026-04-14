import {
  MarketingPageShell,
  PageHeader,
} from "@/components/marketing/page-shell";

export const metadata = {
  title: "AGB - platzeo.de",
  description:
    "Allgemeine Geschäftsbedingungen für die Nutzung der platzeo.de Plattform.",
};

const sections = [
  {
    title: "1. Geltungsbereich",
    body: (
      <p>
        Diese Allgemeinen Geschäftsbedingungen (AGB) gelten für alle Verträge
        zwischen der Rath &amp; Blume GbR, Weingärten 22, 31134 Hildesheim
        („Anbieter“), Betreiberin des Dienstes platzeo.de, und ihren Kunden
        („Kunde“) über die Nutzung der platzeo.de Reservierungsplattform.
      </p>
    ),
  },
  {
    title: "2. Vertragsschluss",
    body: (
      <p>
        Der Vertrag kommt mit der Registrierung eines Accounts auf
        platzeo.de und Bestätigung der AGB zustande. Der Kunde versichert, als
        Unternehmer im Sinne des § 14 BGB zu handeln.
      </p>
    ),
  },
  {
    title: "3. Leistungsumfang",
    body: (
      <>
        <p>
          Der Anbieter stellt eine Software-as-a-Service-Lösung für
          Reservierungen und Gästeverwaltung zur Verfügung. Der konkrete
          Leistungsumfang richtet sich nach dem gewählten Paket (Starter, Pro
          oder Kette) und der zum Zeitpunkt des Vertragsschlusses aktuellen
          Produktbeschreibung.
        </p>
        <p className="mt-3">
          Der Anbieter ist berechtigt, die Plattform zur Verbesserung
          weiterzuentwickeln. Wesentliche Änderungen werden mit angemessener
          Vorankündigung bekannt gemacht.
        </p>
      </>
    ),
  },
  {
    title: "4. Verfügbarkeit",
    body: (
      <p>
        Der Anbieter strebt eine Verfügbarkeit von 99,5 % im Jahresmittel an.
        Ausgenommen sind angekündigte Wartungsfenster. Für Kunden im
        Kette-Tarif können abweichende Service-Level vereinbart werden.
      </p>
    ),
  },
  {
    title: "5. Vergütung",
    body: (
      <p>
        Die Nutzung der Plattform ist kostenpflichtig gemäß den auf
        platzeo.de/preise veröffentlichten Preisen. Die Abrechnung erfolgt
        monatlich im Voraus. Alle Preise verstehen sich zzgl. der gesetzlichen
        Umsatzsteuer.
      </p>
    ),
  },
  {
    title: "6. Laufzeit und Kündigung",
    body: (
      <p>
        Der Vertrag läuft auf unbestimmte Zeit und kann von beiden Seiten
        monatlich zum Ende des laufenden Abrechnungszeitraums in Textform
        gekündigt werden. Das Recht zur außerordentlichen Kündigung aus
        wichtigem Grund bleibt unberührt.
      </p>
    ),
  },
  {
    title: "7. Pflichten des Kunden",
    body: (
      <p>
        Der Kunde ist verpflichtet, seine Zugangsdaten sicher aufzubewahren,
        unzulässige Nutzungen zu unterlassen und sicherzustellen, dass die
        über die Plattform verarbeiteten Daten rechtskonform erhoben und
        gespeichert werden.
      </p>
    ),
  },
  {
    title: "8. Haftung",
    body: (
      <>
        <p>
          Der Anbieter haftet unbeschränkt für Vorsatz und grobe Fahrlässigkeit
          sowie bei Verletzung von Leben, Körper oder Gesundheit. Bei einfacher
          Fahrlässigkeit haftet der Anbieter nur bei Verletzung wesentlicher
          Vertragspflichten und begrenzt auf den vertragstypischen,
          vorhersehbaren Schaden.
        </p>
      </>
    ),
  },
  {
    title: "9. Datenschutz",
    body: (
      <p>
        Die Datenverarbeitung erfolgt gemäß der Datenschutzerklärung unter
        platzeo.de/datenschutz sowie dem separat abzuschließenden
        Auftragsverarbeitungsvertrag nach Art. 28 DSGVO.
      </p>
    ),
  },
  {
    title: "10. Schlussbestimmungen",
    body: (
      <>
        <p>
          Es gilt deutsches Recht unter Ausschluss des UN-Kaufrechts.
          Gerichtsstand ist, sofern zulässig, Hildesheim.
        </p>
        <p className="mt-3">
          Sollten einzelne Bestimmungen dieser AGB unwirksam sein, bleibt die
          Wirksamkeit der übrigen Bestimmungen unberührt.
        </p>
        <p className="mt-3 text-xs text-[var(--color-outline)]">
          Stand: 15. April 2026
        </p>
      </>
    ),
  },
];

export default function AgbPage() {
  return (
    <MarketingPageShell>
      <PageHeader
        eyebrow="AGB"
        title="Allgemeine Geschäftsbedingungen"
        subtitle="Die Spielregeln für die Nutzung der platzeo.de Plattform."
      />

      <section className="bg-[var(--color-surface-container-lowest)] py-16">
        <div className="max-w-3xl mx-auto px-6 space-y-10">
          {sections.map(({ title, body }) => (
            <div key={title}>
              <h2 className="font-display text-xl font-bold text-[var(--color-on-surface)] mb-3">
                {title}
              </h2>
              <div className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed">
                {body}
              </div>
            </div>
          ))}
        </div>
      </section>
    </MarketingPageShell>
  );
}
