import {
  MarketingPageShell,
  PageHeader,
} from "@/components/marketing/page-shell";
import { GUEST_RETENTION_MONTHS } from "@/lib/guests/retention-period";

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
          Verantwortlicher im Sinne der Datenschutz-Grundverordnung (DSGVO)
          und anderer nationaler Datenschutzgesetze der Mitgliedstaaten sowie
          sonstiger datenschutzrechtlicher Bestimmungen ist:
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
        <p className="mt-3">
          Für Datenschutzanfragen aller Art wenden Sie sich bitte an
          datenschutz@platzeo.de. Einen externen Datenschutzbeauftragten haben
          wir mangels gesetzlicher Verpflichtung nicht bestellt.
        </p>
      </>
    ),
  },
  {
    title: "2. Begriffsbestimmungen und Geltungsbereich",
    body: (
      <>
        <p>
          Diese Datenschutzerklärung gilt für die Website platzeo.de, alle
          zugehörigen Subdomains (insbesondere Buchungsseiten unter
          <em> *.platzeo.de</em>), das in der Website eingebettete
          Reservierungs-Widget sowie die Administrationsoberfläche für
          Betreiber („Platzeo Dashboard"). Für unsere Mobile-App „platzeo
          Staff" gilt eine gesonderte Datenschutzerklärung, die innerhalb der
          App unter „Menü → Datenschutz" abrufbar ist.
        </p>
        <p className="mt-3">
          Begriffe wie „personenbezogene Daten", „Verarbeitung",
          „Verantwortlicher", „Auftragsverarbeiter" und „Betroffener"
          verwenden wir im Sinne der Legaldefinitionen nach Art. 4 DSGVO.
        </p>
      </>
    ),
  },
  {
    title: "3. Rollenverteilung: Platzeo und Restaurantbetreiber",
    body: (
      <>
        <p>
          platzeo.de ist eine Software-as-a-Service-Plattform für
          Tischreservierungen. Wir unterscheiden zwei Rollen:
        </p>
        <ul className="list-disc pl-6 mt-3 space-y-2">
          <li>
            <strong>Für unsere Kunden (Restaurantbetreiber)</strong>
            {" "}sind wir <em>Verantwortlicher</em>, wenn sie unsere Website
            besuchen, einen Account anlegen, unseren Support kontaktieren oder
            die Plattform im Rahmen des Nutzungsvertrages verwenden.
          </li>
          <li>
            <strong>Für Gäste, die eine Reservierung auf einer von einem
            Restaurant betriebenen Buchungsseite vornehmen</strong>, handelt der
            Restaurantbetreiber als <em>Verantwortlicher</em>. Wir verarbeiten
            diese Daten als <em>Auftragsverarbeiter</em> im Sinne von Art. 28
            DSGVO auf Grundlage des zwischen uns und dem Betreiber
            geschlossenen Auftragsverarbeitungsvertrages (AVV). Fragen zu
            diesen Reservierungsdaten richten Sie bitte direkt an das
            jeweilige Restaurant; wir leiten sie bei Bedarf weiter.
          </li>
        </ul>
      </>
    ),
  },
  {
    title: "4. Bereitstellung der Website und Server-Logfiles",
    body: (
      <>
        <p>
          Bei jedem Aufruf unserer Website übermittelt Ihr Browser technisch
          erforderliche Daten. Diese werden in Server-Logfiles gespeichert:
        </p>
        <ul className="list-disc pl-6 mt-3 space-y-1">
          <li>IP-Adresse (gekürzt nach 7 Tagen)</li>
          <li>Datum und Uhrzeit des Zugriffs</li>
          <li>aufgerufene URL und HTTP-Statuscode</li>
          <li>übertragene Datenmenge</li>
          <li>Referrer-URL (sofern vorhanden)</li>
          <li>User-Agent (Browser, Betriebssystem, Spracheinstellung)</li>
        </ul>
        <p className="mt-3">
          Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO. Unser berechtigtes
          Interesse liegt im stabilen und sicheren Betrieb der Website, der
          Missbrauchs- und Fehleranalyse sowie der Abwehr von Angriffen. Die
          Logfiles werden nach 30 Tagen gelöscht, sofern sie nicht zur
          Aufklärung eines konkreten Sicherheitsvorfalls benötigt werden.
        </p>
        <p className="mt-3">
          Schriftarten binden wir nicht von Dritten ein: Die Schriften
          unserer Website, der Buchungsseiten und des einbettbaren
          Buchungsformulars liefern wir von unseren eigenen Servern aus.
          Dabei entsteht keine Verbindung zu Google Fonts oder anderen
          Schriftanbietern.
        </p>
      </>
    ),
  },
  {
    title: "5. Hosting und Rechenzentrum",
    body: (
      <>
        <p>
          Die Plattform wird auf dedizierten Servern unseres
          Infrastruktur-Dienstleisters in einem Rechenzentrum in der
          Bundesrepublik Deutschland (Frankfurt am Main) betrieben. Mit dem
          Dienstleister haben wir einen Vertrag zur Auftragsverarbeitung nach
          Art. 28 DSGVO abgeschlossen. Es findet keine Übermittlung
          personenbezogener Daten in Drittländer außerhalb des EWR statt,
          sofern in dieser Erklärung nichts anderes angegeben ist.
        </p>
        <p className="mt-3">
          Die Datenübertragung zwischen Ihrem Endgerät und unseren Servern
          erfolgt ausschließlich TLS-verschlüsselt (HTTPS). Passwörter werden
          ausschließlich als Hash (bcrypt) gespeichert und sind uns nicht im
          Klartext bekannt.
        </p>
      </>
    ),
  },
  {
    title: "6. Registrierung und Betreiber-Account",
    body: (
      <>
        <p>
          Für die Einrichtung eines Betreiber-Accounts erheben wir folgende
          Pflichtangaben: Vor- und Nachname, E-Mail-Adresse, Passwort,
          Restaurantname, Anschrift des Betriebs sowie – sofern gewünscht –
          Telefonnummer und Rechnungsdaten. Optional können Sie Profilfotos,
          Logos und weitere Betriebsinformationen hinterlegen.
        </p>
        <p className="mt-3">
          Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO (Vertragserfüllung
          und vorvertragliche Maßnahmen). Die Daten werden für die Dauer des
          Vertragsverhältnisses gespeichert und nach dessen Beendigung unter
          Berücksichtigung handels- und steuerrechtlicher
          Aufbewahrungspflichten (§ 147 AO, § 257 HGB: in der Regel 6 bzw. 10
          Jahre) gelöscht.
        </p>
      </>
    ),
  },
  {
    title: "7. Reservierungsdaten der Gäste",
    body: (
      <>
        <p>
          Wenn Sie als Gast eine Reservierung über eine von einem Restaurant
          betriebene Buchungsseite vornehmen, verarbeiten wir im Auftrag des
          Restaurants folgende Daten:
        </p>
        <ul className="list-disc pl-6 mt-3 space-y-1">
          <li>Vor- und Nachname</li>
          <li>E-Mail-Adresse</li>
          <li>Telefonnummer</li>
          <li>Datum, Uhrzeit und Personenzahl der Reservierung</li>
          <li>optional: Tisch- und Sonderwünsche, Allergien, Anlass</li>
          <li>
            technische Metadaten zur Missbrauchs­abwehr (z.&nbsp;B. IP-Adresse
            zum Zeitpunkt der Buchung, gekürzt nach 7 Tagen)
          </li>
        </ul>
        <p className="mt-3">
          Die Verarbeitung erfolgt auf Grundlage von Art. 6 Abs. 1 lit. b DSGVO
          (Durchführung der Reservierung) bzw. Art. 6 Abs. 1 lit. a DSGVO
          (Einwilligung für optionale Angaben wie Allergien). Die Daten werden
          vom Restaurant so lange gespeichert, wie es für die Durchführung der
          Reservierung, die Gästehistorie und die Abrechnung erforderlich ist.
          Die Plattform anonymisiert Gästedaten automatisch{" "}
          {GUEST_RETENTION_MONTHS} Monate nach dem letzten Besuch oder der
          letzten Buchung: Name, E-Mail-Adresse, Telefonnummer und Notizen
          werden entfernt, die Reservierung selbst (Datum, Uhrzeit,
          Personenzahl) bleibt ohne Personenbezug für die Statistik des
          Restaurants erhalten. Ausgenommen sind Gäste mit einer aktiven
          Treuekarte oder einem Gästekonto, solange Karte oder Konto bestehen.
          Auf Wunsch löscht das Restaurant die Daten eines Gastes früher.
        </p>
      </>
    ),
  },
  {
    title: "8. Gäste-Accounts und Bewertungen",
    body: (
      <>
        <p>
          Gäste können optional einen plattformübergreifenden platzeo-Account
          anlegen, um Reservierungen über mehrere Restaurants hinweg zu
          verwalten und Bewertungen abzugeben. Für diesen Fall sind wir selbst
          Verantwortlicher. Wir verarbeiten Name, E-Mail, Passwort (gehasht),
          Buchungshistorie und – sofern abgegeben – Bewertungstexte und
          Sterne. Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO.
        </p>
        <p className="mt-3">
          Bewertungen werden in dem jeweiligen Restaurantprofil mit
          Anzeigename veröffentlicht. Sie können die Veröffentlichung
          jederzeit widerrufen (Art. 7 Abs. 3 DSGVO) oder Ihren Account unter
          datenschutz@platzeo.de löschen lassen.
        </p>
      </>
    ),
  },
  {
    title: "9. E-Mail- und Transaktionsnachrichten",
    body: (
      <>
        <p>
          Zur Zustellung transaktionaler Nachrichten (Buchungs­bestätigungen,
          Erinnerungen, Systemmeldungen, Passwort-Rücksetzungen) setzen wir
          einen E-Mail-Versanddienstleister innerhalb der EU ein, mit dem ein
          Auftragsverarbeitungsvertrag nach Art. 28 DSGVO besteht. Versandt
          werden ausschließlich die für die Zustellung notwendigen Daten
          (Empfängeradresse, Absender, Betreff und Nachrichtentext).
        </p>
        <p className="mt-3">
          Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO (Durchführung der
          Reservierung bzw. des Nutzungsvertrages) sowie unser berechtigtes
          Interesse an zuverlässiger Zustellung (Art. 6 Abs. 1 lit. f DSGVO).
          Ein Zählpixel oder Öffnungs-Tracking findet nicht statt.
        </p>
      </>
    ),
  },
  {
    title: "10. Zahlungsabwicklung (Stripe)",
    body: (
      <>
        <p>
          Kostenpflichtige Tarife und Anzahlungen für Reservierungen werden
          über den Zahlungsdienstleister Stripe Payments Europe, Ltd., 1
          Grand Canal Street Lower, Grand Canal Dock, Dublin, Irland,
          abgewickelt. Dabei werden an Stripe folgende Daten übermittelt:
          Name, E-Mail, Rechnungsanschrift, ausgewählter Tarif bzw.
          Reservierungsbetrag sowie die eingegebenen Zahlungsmittel-Daten.
          Die Zahlungsmittel-Daten geben Sie direkt bei Stripe ein; wir haben
          zu keinem Zeitpunkt Zugriff auf vollständige Kartendaten.
        </p>
        <p className="mt-3">
          Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO. Weitere Informationen
          zur Verarbeitung durch Stripe finden Sie unter
          {" "}
          <a
            href="https://stripe.com/de/privacy"
            className="text-[var(--color-primary)] underline underline-offset-2"
            target="_blank"
            rel="noopener noreferrer"
          >
            stripe.com/de/privacy
          </a>
          . Soweit Stripe Daten in Drittländer (insbesondere in die USA)
          überträgt, stützt sich Stripe auf Standardvertragsklauseln der
          EU-Kommission und weitere geeignete Garantien nach Art. 46 DSGVO.
        </p>
      </>
    ),
  },
  {
    title: "11. Cookies und lokale Speicherung",
    body: (
      <>
        <p>
          Wir verwenden ausschließlich technisch notwendige Cookies und
          ähnliche Technologien (z.&nbsp;B. LocalStorage), um Sie während
          einer Sitzung wiederzuerkennen und Sicherheitsfunktionen zu
          gewährleisten. Konkret setzen wir ein:
        </p>
        <ul className="list-disc pl-6 mt-3 space-y-1">
          <li>
            <strong>Session-Cookie</strong> (HttpOnly, Secure, SameSite=Lax):
            hält Sie im Dashboard angemeldet; Laufzeit bis zum Logout, maximal
            30 Tage.
          </li>
          <li>
            <strong>CSRF-Token</strong>: schützt Formulare vor
            Cross-Site-Request-Forgery.
          </li>
          <li>
            <strong>Sprach- und UI-Einstellungen</strong> im LocalStorage:
            merken Ihre Oberflächen-Präferenzen.
          </li>
        </ul>
        <p className="mt-3">
          Ein Einwilligungsbanner setzen wir nicht ein, da wir keine nicht
          erforderlichen Cookies und keine Tracking- oder Werbetechnologien
          von Drittanbietern verwenden. Rechtsgrundlage für die technisch
          notwendigen Cookies ist § 25 Abs. 2 Nr. 2 TDDDG in Verbindung mit
          Art. 6 Abs. 1 lit. f DSGVO.
        </p>
      </>
    ),
  },
  {
    title: "12. Reichweitenmessung",
    body: (
      <>
        <p>
          Zur Verbesserung unseres Angebotes erheben wir aggregierte,
          anonymisierte Nutzungsstatistiken (Seitenaufrufe, verwendete
          Sprache, grobe Geolokalisierung auf Länderebene auf Basis der
          IP-Adresse). Diese Auswertung findet serverseitig statt und lässt
          keinen Rückschluss auf einzelne Personen zu. Dienste wie Google
          Analytics, Meta-Pixel o.&nbsp;ä. setzen wir nicht ein.
          Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO.
        </p>
      </>
    ),
  },
  {
    title: "13. Reservierungs-Widget und WordPress-Plugin",
    body: (
      <>
        <p>
          Restaurantbetreiber können unser Reservierungs-Widget oder das
          offizielle WordPress-Plugin in ihre eigene Website einbinden. In
          diesem Fall werden beim Laden des Widgets IP-Adresse, User-Agent
          sowie die aufgerufene Restaurantseite an unsere Server übermittelt,
          um das Buchungsformular anzuzeigen. Ein Tracking über die Website
          des Restaurants hinaus findet nicht statt. Die weitere Verarbeitung
          bei einer konkreten Buchung richtet sich nach Abschnitt 7.
        </p>
      </>
    ),
  },
  {
    title: "14. Support, Kontakt und Newsletter",
    body: (
      <>
        <p>
          Wenn Sie uns per E-Mail, Telefon oder Kontaktformular kontaktieren,
          verarbeiten wir die übermittelten Angaben (Name, Kontaktdaten,
          Nachricht) zur Bearbeitung Ihres Anliegens. Rechtsgrundlage ist
          Art. 6 Abs. 1 lit. b DSGVO bei vertragsbezogenen Anfragen, im
          Übrigen Art. 6 Abs. 1 lit. f DSGVO. Wir löschen die Daten, sobald
          sie nicht mehr erforderlich sind; gesetzliche
          Aufbewahrungspflichten bleiben unberührt.
        </p>
        <p className="mt-3">
          Einen werblichen Newsletter versenden wir nur an Empfänger, die
          zuvor ausdrücklich eingewilligt haben (Art. 6 Abs. 1 lit. a DSGVO
          in Verbindung mit § 7 Abs. 2 UWG). Die Einwilligung kann jederzeit
          über den Abmeldelink in jeder E-Mail oder formlos per Nachricht an
          datenschutz@platzeo.de widerrufen werden.
        </p>
      </>
    ),
  },
  {
    title: "15. Empfänger der Daten",
    body: (
      <>
        <p>
          Innerhalb unseres Unternehmens erhalten nur diejenigen Personen
          Zugriff auf Ihre Daten, die diese für die in dieser Erklärung
          genannten Zwecke benötigen. Externe Empfänger sind ausschließlich
          sorgfältig ausgewählte Auftragsverarbeiter, die auf unsere Weisung
          handeln und mit denen entsprechende Verträge nach Art. 28 DSGVO
          bestehen, insbesondere:
        </p>
        <ul className="list-disc pl-6 mt-3 space-y-1">
          <li>Hosting- und Infrastruktur-Dienstleister (Deutschland)</li>
          <li>Transaktions-E-Mail-Dienstleister (EU)</li>
          <li>
            Zahlungsdienstleister Stripe (Irland, ggf. Übermittlung in
            Drittländer auf Basis von Standardvertragsklauseln)
          </li>
          <li>Steuerberatung und ggf. Wirtschaftsprüfung</li>
        </ul>
        <p className="mt-3">
          Eine Weitergabe an Behörden erfolgt nur, soweit wir gesetzlich dazu
          verpflichtet sind.
        </p>
      </>
    ),
  },
  {
    title: "16. Speicherdauer im Überblick",
    body: (
      <>
        <ul className="list-disc pl-6 space-y-1">
          <li>Server-Logfiles: 30 Tage</li>
          <li>
            Betreiber-Account: Vertragsdauer + gesetzliche
            Aufbewahrungspflichten
          </li>
          <li>
            Rechnungen und Zahlungsbelege: 10 Jahre (§ 147 Abs. 3 AO)
          </li>
          <li>
            Gästedaten zu Reservierungen: {GUEST_RETENTION_MONTHS} Monate nach
            dem letzten Besuch oder der letzten Buchung, danach anonymisiert
            (mit aktiver Treuekarte oder Gästekonto: solange diese bestehen)
          </li>
          <li>Support-Kommunikation: bis zu 24 Monate nach Abschluss</li>
          <li>
            Newsletter-Einwilligungen: bis zum Widerruf, Widerruf-Protokoll
            für 3 Jahre
          </li>
        </ul>
      </>
    ),
  },
  {
    title: "17. Ihre Rechte als betroffene Person",
    body: (
      <>
        <p>Ihnen stehen jederzeit folgende Rechte zu:</p>
        <ul className="list-disc pl-6 mt-3 space-y-1">
          <li>Auskunft über die von uns verarbeiteten Daten (Art. 15 DSGVO)</li>
          <li>Berichtigung unrichtiger Daten (Art. 16 DSGVO)</li>
          <li>Löschung / „Recht auf Vergessenwerden" (Art. 17 DSGVO)</li>
          <li>Einschränkung der Verarbeitung (Art. 18 DSGVO)</li>
          <li>Datenübertragbarkeit (Art. 20 DSGVO)</li>
          <li>
            Widerspruch gegen die Verarbeitung auf Grundlage berechtigter
            Interessen (Art. 21 DSGVO)
          </li>
          <li>
            Widerruf einer erteilten Einwilligung mit Wirkung für die Zukunft
            (Art. 7 Abs. 3 DSGVO)
          </li>
        </ul>
        <p className="mt-3">
          Zur Ausübung Ihrer Rechte genügt eine formlose Nachricht an
          datenschutz@platzeo.de. Unabhängig davon haben Sie das Recht, sich
          bei einer Datenschutz-Aufsichtsbehörde zu beschweren. Für uns
          zuständig ist die Landesbeauftragte für den Datenschutz
          Niedersachsen, Prinzenstraße 5, 30159 Hannover
          ({" "}
          <a
            href="https://lfd.niedersachsen.de"
            className="text-[var(--color-primary)] underline underline-offset-2"
            target="_blank"
            rel="noopener noreferrer"
          >
            lfd.niedersachsen.de
          </a>
          ).
        </p>
      </>
    ),
  },
  {
    title: "18. Widerspruchsrecht",
    body: (
      <>
        <p>
          Soweit wir personenbezogene Daten auf Grundlage von Art. 6 Abs. 1
          lit. f DSGVO verarbeiten, können Sie dieser Verarbeitung jederzeit
          widersprechen. Nach einem Widerspruch verarbeiten wir die Daten
          nicht mehr, es sei denn, wir können zwingende schutzwürdige Gründe
          nachweisen oder die Verarbeitung dient der Geltendmachung, Ausübung
          oder Verteidigung von Rechtsansprüchen.
        </p>
      </>
    ),
  },
  {
    title: "19. Pflicht zur Bereitstellung der Daten",
    body: (
      <>
        <p>
          Die Bereitstellung der in dieser Erklärung genannten
          personenbezogenen Daten ist weder gesetzlich noch vertraglich
          vorgeschrieben. Für den Abschluss eines Nutzungsvertrages oder die
          Durchführung einer Reservierung sind bestimmte Angaben (z.&nbsp;B.
          Name, E-Mail) jedoch erforderlich; ohne diese Angaben können wir den
          jeweiligen Dienst nicht oder nicht vollständig erbringen.
        </p>
      </>
    ),
  },
  {
    title: "20. Automatisierte Entscheidungsfindung",
    body: (
      <>
        <p>
          Eine automatisierte Entscheidungsfindung im Sinne von Art. 22 DSGVO
          einschließlich Profiling findet nicht statt.
        </p>
      </>
    ),
  },
  {
    title: "21. Minderjährige",
    body: (
      <>
        <p>
          Unser Angebot richtet sich an Personen ab 16 Jahren. Jüngere
          Personen dürfen die Plattform nur mit Einwilligung ihrer
          Erziehungsberechtigten nutzen. Werden wir auf die Verarbeitung von
          Daten Minderjähriger ohne erforderliche Einwilligung aufmerksam,
          löschen wir die betreffenden Daten unverzüglich.
        </p>
      </>
    ),
  },
  {
    title: "22. Änderungen dieser Datenschutzerklärung",
    body: (
      <>
        <p>
          Wir passen diese Datenschutzerklärung an, wenn sich unsere
          Datenverarbeitung oder die rechtlichen Rahmenbedingungen ändern.
          Die jeweils aktuelle Fassung ist unter
          {" "}
          <a
            href="https://www.platzeo.de/datenschutz"
            className="text-[var(--color-primary)] underline underline-offset-2"
          >
            platzeo.de/datenschutz
          </a>
          {" "}abrufbar.
        </p>
        <p className="mt-3 text-xs text-[var(--color-outline)]">
          Stand: 17. April 2026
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
