import {
  MarketingPageShell,
  PageHeader,
} from "@/components/marketing/page-shell";

export const metadata = {
  title: "Datenschutz - platzeo.de",
  description: "Datenschutzerklärung der platzeo.de Reservierungsplattform.",
};

const sections = [
  {
    title: "1. Verantwortlicher",
    body: (
      <>
        <p>
          Verantwortlicher im Sinne der Datenschutz-Grundverordnung (DSGVO) ist:
        </p>
        <p className="mt-3">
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
        <p className="mt-3">
          Telefon: +49 5121 9570704
          <br />
          E-Mail: datenschutz@platzeo.de
        </p>
      </>
    ),
  },
  {
    title: "2. Erhobene Daten",
    body: (
      <>
        <p>
          Wir verarbeiten personenbezogene Daten, die Sie uns bei der Nutzung
          unserer Dienste zur Verfügung stellen. Dazu zählen insbesondere:
        </p>
        <ul className="list-disc pl-6 mt-3 space-y-1">
          <li>Account-Daten (Name, E-Mail, Organisation)</li>
          <li>
            Reservierungsdaten Ihrer Gäste (Name, Kontaktdaten, Personenzahl,
            Datum)
          </li>
          <li>
            Technische Daten (IP-Adresse, Browser, anonymisierte Nutzungsdaten)
          </li>
          <li>Zahlungsdaten (über unseren Zahlungsdienstleister Stripe)</li>
        </ul>
      </>
    ),
  },
  {
    title: "3. Zwecke der Verarbeitung",
    body: (
      <>
        <p>
          Wir verarbeiten Ihre Daten ausschließlich zur Erfüllung unserer
          vertraglichen Leistungen (Art. 6 Abs. 1 lit. b DSGVO), zur
          Wahrnehmung unserer berechtigten Interessen (Art. 6 Abs. 1 lit. f
          DSGVO) und zur Erfüllung rechtlicher Pflichten (Art. 6 Abs. 1 lit. c
          DSGVO).
        </p>
      </>
    ),
  },
  {
    title: "4. Hosting und Datenresidenz",
    body: (
      <>
        <p>
          Alle platzeo.de Dienste werden auf Servern in Deutschland
          (Rechenzentrum Frankfurt am Main) betrieben. Es findet keine
          Übermittlung personenbezogener Daten in Drittländer statt, sofern
          dies nicht für die Bereitstellung des Dienstes zwingend erforderlich
          ist.
        </p>
      </>
    ),
  },
  {
    title: "5. Auftragsverarbeitung",
    body: (
      <>
        <p>
          Sofern Sie als Restaurantbetreiber die Plattform nutzen, schließen
          wir mit Ihnen einen Auftragsverarbeitungsvertrag nach Art. 28 DSGVO.
          Den Entwurf stellen wir Ihnen auf Anfrage zur Verfügung.
        </p>
      </>
    ),
  },
  {
    title: "6. Cookies",
    body: (
      <>
        <p>
          Wir verwenden ausschließlich technisch notwendige Cookies für
          Session-Management und Sicherheit. Tracking durch Drittanbieter
          findet nicht statt.
        </p>
      </>
    ),
  },
  {
    title: "7. Ihre Rechte",
    body: (
      <>
        <p>
          Sie haben das Recht auf Auskunft, Berichtigung, Löschung,
          Einschränkung der Verarbeitung, Datenübertragbarkeit und Widerspruch.
          Wenden Sie sich hierfür an datenschutz@platzeo.de.
        </p>
        <p className="mt-3">
          Zudem haben Sie das Recht, sich bei einer Aufsichtsbehörde zu
          beschweren. Zuständig ist die Landesbeauftragte für den Datenschutz
          Niedersachsen.
        </p>
      </>
    ),
  },
  {
    title: "8. Änderungen",
    body: (
      <>
        <p>
          Wir passen diese Datenschutzerklärung gelegentlich an, um sie stets
          aktuell zu halten. Die jeweils gültige Fassung finden Sie auf dieser
          Seite.
        </p>
        <p className="mt-3 text-xs text-[var(--color-outline)]">
          Stand: 15. April 2026
        </p>
      </>
    ),
  },
];

export default function DatenschutzPage() {
  return (
    <MarketingPageShell>
      <PageHeader
        eyebrow="Datenschutz"
        title="Datenschutzerklärung"
        subtitle="Wie wir mit Ihren Daten umgehen - kurz, klar und DSGVO-konform."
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
