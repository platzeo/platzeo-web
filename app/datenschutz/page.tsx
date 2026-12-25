import Link from "next/link";
import { MarketingPageShell } from "@/components/marketing/marketing-page";
import { PageHeader } from "@/components/marketing/page-shell";
import { LegalSections, legalLinkClass, type LegalSection } from "@/components/marketing/legal";
import {
  ACCOUNT_LINK_DAYS,
  AUDIT_BUSINESS_MONTHS,
  AUDIT_GUEST_MONTHS,
  AUDIT_SIGNIN_DAYS,
  BOOKING_EVENTS_MONTHS,
  ERROR_REPORT_DAYS,
  IMPORT_UNDO_DAYS,
  KNOWN_ADDRESS_DAYS,
  MAIL_LOG_DAYS,
  PUSH_LOG_DAYS,
  REVIEW_PAUSE_DAYS,
  SERVER_LOG_DAYS,
  SESSION_DAYS,
  STRIPE_EVENT_DAYS,
  UNCONFIRMED_DAYS,
  WALLET_PASS_DAYS,
  WEBHOOK_LOG_DAYS,
} from "@/components/marketing/privacy-facts";
import { marketingMetadata } from "@/components/marketing/site";
import { GUEST_RETENTION_MONTHS } from "@/lib/guests/retention-period";
import { LEGAL_TEXTS_DATE_LABEL } from "@/lib/legal-texts-date";

// What this page says about storage periods comes from the constants the
// code enforces (lib/guests/retention-period.ts, privacy-facts.ts).

export const metadata = marketingMetadata({
  title: "Datenschutzerklärung | platzeo.de",
  description: "Datenschutzerklärung der platzeo.de Reservierungsplattform.",
  path: "/datenschutz",
});

const sections: LegalSection[] = [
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
          Telefon: +49 5121 9570705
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
          zugehörigen Subdomains (insbesondere Buchungsseiten und Seiten des
          Treueprogramms unter
          <em> *.platzeo.de</em>), eigene Internetadressen, unter denen
          Restaurants ihre platzeo-Buchungsseite betreiben, das
          Restaurantverzeichnis unter platzeo.de/restaurants, das in der
          Website eingebettete Reservierungs-Widget, das Gäste-Konto unter
          platzeo.de/my sowie die Administrationsoberfläche für Betreiber
          („Admin-Bereich“). Für unsere Mobile-App „platzeo Staff“
          („Team-App“) gilt ergänzend eine gesonderte
          Datenschutzerklärung, die innerhalb der App unter „Mehr →
          Datenschutz“ abrufbar ist.
        </p>
        <p className="mt-3">
          Begriffe wie „personenbezogene Daten“, „Verarbeitung“,
          „Verantwortlicher“, „Auftragsverarbeiter“ und „Betroffener“
          verwenden wir im Sinne der Legaldefinitionen nach Art. 4 DSGVO.
        </p>
      </>
    ),
  },
  {
    title: "3. Rollenverteilung: platzeo und Restaurantbetreiber",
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
            Restaurant betriebenen Buchungsseite vornehmen, sich dort auf eine
            Warteliste setzen, sich zu einer Veranstaltung anmelden, eine
            Aktivität buchen, bei einem Restaurant einen Gutschein kaufen
            oder am
            Treueprogramm eines Restaurants teilnehmen</strong>, handelt der
            Restaurantbetreiber als <em>Verantwortlicher</em>. Wir verarbeiten
            diese Daten als <em>Auftragsverarbeiter</em> im Sinne von Art. 28
            DSGVO, nur im Auftrag und nach Weisung des Restaurants. Fragen zu
            diesen Daten richten Sie bitte direkt an das jeweilige Restaurant;
            wir leiten sie bei Bedarf weiter.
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
          <li>IP-Adresse</li>
          <li>Datum und Uhrzeit des Zugriffs</li>
          <li>aufgerufene URL und HTTP-Statuscode</li>
          <li>übertragene Datenmenge</li>
          <li>Referrer-URL (sofern vorhanden)</li>
          <li>User-Agent (Browser und Betriebssystem)</li>
        </ul>
        <p className="mt-3">
          Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO. Unser berechtigtes
          Interesse liegt im stabilen und sicheren Betrieb der Website, der
          Missbrauchs- und Fehleranalyse sowie der Abwehr von Angriffen. Wir
          werten die Logfiles auf unseren eigenen Servern automatisch auf
          Angriffe aus und sperren auffällige IP-Adressen für einige Stunden.
          Die Logfiles werden nach {SERVER_LOG_DAYS} Tagen gelöscht, sofern
          sie nicht zur Aufklärung eines konkreten Sicherheitsvorfalls
          benötigt werden.
        </p>
        <p className="mt-3">
          Zur Abwehr von Missbrauch begrenzen wir außerdem, wie oft ein
          Formular (z.&nbsp;B. Anmeldung, Registrierung, Reservierung) in
          kurzer Zeit abgesendet werden kann. Dazu führen wir Zähler, die
          anhand der IP-Adresse oder der eingegebenen E-Mail-Adresse gebildet
          werden. Diese Zähler gelten für wenige Minuten bis zu einer Stunde
          und werden spätestens am folgenden Tag gelöscht.
        </p>
        <p className="mt-3">
          Melden Sie sich in einem Konto an, merken wir uns{" "}
          {KNOWN_ADDRESS_DAYS} Tage lang, von welcher IP-Adresse aus das
          gelungen ist. Gespeichert wird nur ein Hash aus Konto und
          IP-Adresse. So können wir Sie auch dann anmelden, wenn jemand
          anderes Passwörter für Ihr Konto ausprobiert.
        </p>
        <p className="mt-3">
          Tritt auf unserer Website ein technischer Fehler auf, speichern wir
          auf einem eigenen Server einen Fehlerbericht: Art und Stelle des
          Fehlers, die Art der aufgerufenen Seite, das Restaurant und bei
          angemeldeten Personen deren Rolle. Namen, Kontaktdaten, IP-Adressen
          und Eingaben enthält der Bericht nicht. Nach {ERROR_REPORT_DAYS}{" "}
          Tagen wird er gelöscht. Rechtsgrundlage ist für beides Art. 6 Abs. 1
          lit. f DSGVO (sicherer Betrieb).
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
          Die Plattform läuft auf unserem eigenen Server in einem
          Rechenzentrum in der Bundesrepublik Deutschland. Das Rechenzentrum
          stellt uns Stellplatz, Strom und Netzanbindung bereit. Jede Nacht
          sichern wir die Daten auf einen eigenen Speicher an einem zweiten
          Standort in Deutschland. Diese nächtlichen Sicherungen werden nach
          spätestens vier Monaten gelöscht; bis dahin können sie auch Daten
          enthalten, die auf der Plattform schon gelöscht sind. Vor einer
          Aktualisierung der Plattform legen wir zusätzlich eine Kopie der
          Datenbank an und löschen sie nach etwa zwei Wochen. Es findet
          keine Übermittlung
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
    title: "6. Registrierung, Betreiber-Account und Team",
    body: (
      <>
        <p>
          Für die Einrichtung eines Betreiber-Accounts erheben wir folgende
          Pflichtangaben: Vor- und Nachname, E-Mail-Adresse, Restaurantname
          und die gewünschte Adresse der Buchungsseite. Ihr Passwort legen Sie
          bei der Registrierung fest; Ihre E-Mail-Adresse bestätigen Sie
          danach über einen Link, den wir Ihnen senden. Bestätigen Sie sie
          nicht innerhalb von {UNCONFIRMED_DAYS} Tagen, löschen wir die
          Registrierung wieder, sofern das Restaurant noch nicht online ist.
          Optional können Sie im Admin-Bereich die Anschrift des Betriebs,
          Telefonnummer, Angaben für Ihr Impressum, Logos, Bilder, eine
          Speisekarte und weitere Betriebsinformationen hinterlegen. Rechnungsdaten geben Sie bei unserem
          Zahlungsdienstleister an (Abschnitt 12).
        </p>
        <p className="mt-3">
          Wählen Sie „Mit Google fortfahren“, melden Sie sich bei Google an.
          Google teilt uns dann Ihren Namen und Ihre bestätigte E-Mail-Adresse
          mit und erfährt, dass Sie sich bei platzeo anmelden. Ein Passwort
          brauchen Sie in diesem Fall nicht.
        </p>
        <p className="mt-3">
          Wenn Sie die Zwei-Faktor-Anmeldung einschalten, speichern wir dafür
          einen verschlüsselten Schlüssel und Prüfwerte Ihrer Ersatzcodes, bis
          Sie sie ausschalten oder Ihr Konto gelöscht wird.
        </p>
        <p className="mt-3">
          Auf Ihren Wunsch zeigen wir Ihr Restaurant im Verzeichnis unter
          platzeo.de/restaurants: Name, Anschrift, Telefonnummer, Küche,
          Beschreibung, Bilder, Speisekarte und freie Zeiten. Den Eintrag
          können Sie jederzeit wieder ausschalten.
        </p>
        <p className="mt-3">
          Laden Sie Mitarbeitende in Ihr Restaurant ein, verarbeiten wir deren
          Vor- und Nachnamen, E-Mail-Adresse, Rolle und Passwort (als Hash)
          sowie den Zeitpunkt der letzten Anmeldung. Links, Einladungen und
          abgelaufene Anmeldungen löschen wir {ACCOUNT_LINK_DAYS} Tage,
          nachdem sie benutzt wurden oder abgelaufen sind.
        </p>
        <p className="mt-3">
          Der Admin-Bereich führt ein Protokoll: Es hält fest, welches
          Konto wann welche Änderung vorgenommen hat (z.&nbsp;B. eine
          Reservierung bestätigt, eine Einstellung geändert, sich angemeldet).
          Einträge zu Reservierungen nennen den Gast in abgekürzter Form
          (z.&nbsp;B. „A. Müller“). IP-Adressen werden im Protokoll
          nicht gespeichert. Zugriffe unseres Supports auf ein
          Restaurant-Konto werden ebenfalls dort festgehalten. Das Protokoll
          dient der Nachvollziehbarkeit und der Sicherheit des Kontos
          (Art. 6 Abs. 1 lit. f DSGVO); die Löschfristen stehen in
          Abschnitt 18.
        </p>
        <p className="mt-3">
          Rechtsgrundlage ist im Übrigen Art. 6 Abs. 1 lit. b DSGVO
          (Vertragserfüllung und vorvertragliche Maßnahmen). Die Daten werden
          für die Dauer des Vertragsverhältnisses gespeichert. Nach dessen
          Beendigung bleiben sie gespeichert, damit Sie Ihr Konto jederzeit
          wieder nutzen können, bis Sie die Löschung verlangen; dann löschen
          wir sie innerhalb von 30 Tagen, unter Berücksichtigung handels- und
          steuerrechtlicher Aufbewahrungspflichten (§ 147 AO, § 257 HGB: je
          nach Unterlage 6, 8 oder 10 Jahre).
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
          <li>Telefonnummer; ob sie Pflicht ist, legt das Restaurant fest</li>
          <li>Datum, Uhrzeit und Personenzahl der Reservierung</li>
          <li>
            optional: Anlass, Anmerkungen (Freitext, z.&nbsp;B. Tisch- und
            Sonderwünsche oder Hinweise auf Allergien) und Antworten auf
            Zusatzfragen, die das Restaurant festgelegt hat
          </li>
          <li>
            sofern das Restaurant diese Auswahl anbietet: ob Sie seinen
            Newsletter erhalten möchten, mit Zeitpunkt und Wortlaut Ihrer
            Einwilligung (Abschnitt 16)
          </li>
        </ul>
        <p className="mt-3">
          Das Restaurant kann diese Angaben selbst eintragen, etwa wenn Sie
          telefonisch reservieren, oder aus einer Datei übernehmen. Eine
          solche Datei löschen wir nach dem Import, eine nicht importierte
          nach spätestens zwei Tagen. Das Restaurant kann zu Ihrem
          Gästeprofil außerdem Notizen, Allergien und eine Kennzeichnung als
          VIP vermerken und sieht, wie oft Sie zu einer Reservierung
          nicht erschienen sind. Allergien sind Gesundheitsdaten; sie sehen
          nur Mitarbeitende mit Zugriff auf Gästedaten.
        </p>
        <p className="mt-3">
          Wenn Sie sich auf eine Warteliste setzen, verarbeiten wir Name,
          E-Mail-Adresse, Telefonnummer, Personenzahl und Wunschzeit. Der
          Eintrag wird spätestens in der Nacht nach dem gewünschten Tag
          gelöscht. Nehmen Sie einen angebotenen Tisch an, wird daraus eine
          Reservierung.
        </p>
        <p className="mt-3">
          Dasselbe gilt, wenn Sie sich auf einer Buchungsseite zu einer
          Veranstaltung anmelden oder eine Aktivität buchen: Wir verarbeiten
          dann Ihren Namen, Ihre E-Mail-Adresse, Ihre Telefonnummer, die
          Personenzahl, den Termin und Ihre Anmerkungen. Die IP-Adresse wird
          mit einer Reservierung nicht gespeichert; sie wird nur kurzzeitig
          für die in Abschnitt 4 beschriebene Missbrauchsabwehr verwendet.
        </p>
        <p className="mt-3">
          Kaufen Sie bei einem Restaurant einen Gutschein, verarbeiten wir in
          seinem Auftrag den Betrag, die Zahlungsart und, wenn sie angegeben
          werden, Ihre E-Mail-Adresse, den Namen auf dem Gutschein und eine
          Widmung. An die E-Mail-Adresse senden wir den Gutschein. Außerdem
          speichern wir, wann und in welcher Höhe er eingelöst wurde.
          E-Mail-Adresse, Name und Widmung löschen wir, wenn der Gutschein
          abgelaufen ist oder ein Jahr nach der vollständigen Einlösung, auf
          Wunsch früher. Code, Betrag und Einlösungen bleiben ohne Namen für
          die Buchhaltung des Restaurants erhalten. Rechtsgrundlage ist
          Art. 6 Abs. 1 lit. b und c DSGVO, für die beschenkte Person Art. 6
          Abs. 1 lit. f DSGVO.
        </p>
        <p className="mt-3">
          Sie erhalten zu Ihrer Reservierung E-Mails (Bestätigung, bei Bedarf
          die Bitte, Ihre E-Mail-Adresse zu bestätigen, Änderung, Stornierung
          und eine Erinnerung vor dem Besuch) und, wenn Sie warten,
          Nachrichten zur Warteliste. Diese E-Mails enthalten einen
          persönlichen Link, über den Sie die Reservierung ohne Anmeldung
          einsehen, ändern, zusagen, in Ihren Kalender übernehmen und
          stornieren können. Geben Sie den Link daher nicht weiter. Haben Sie
          die E-Mail verloren, können Sie auf der Buchungsseite Ihre Adresse
          eingeben; stehen dort Buchungen bevor, senden wir die Links erneut
          an diese Adresse.
        </p>
        <p className="mt-3">
          Restaurants können Gäste nach dem Besuch per E-Mail um eine
          Bewertung bitten. Darauf weist das Buchungsformular hin. Eine solche
          E-Mail erhalten Sie je Restaurant höchstens einmal in{" "}
          {REVIEW_PAUSE_DAYS} Tagen. Sie können ihr jederzeit widersprechen,
          auch über den Link in der E-Mail. Rechtsgrundlage ist Art. 6 Abs. 1
          lit. f DSGVO in Verbindung mit § 7 Abs. 3 UWG.
        </p>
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
          Restaurants erhalten. Ausgenommen sind Gäste mit einem Gästekonto,
          solange das Konto besteht. Eine Treuekarte zählt wie ein Besuch,
          wenn sie ausgegeben, gestempelt oder eingelöst wurde; eine Karte,
          die {GUEST_RETENTION_MONTHS} Monate lang nicht genutzt wurde, hält
          die Daten nicht länger. Als letzter Kontakt zählen auch ein Platz auf
          der Warteliste, eine regelmäßige Reservierung und ein gekaufter
          Gutschein. Bekommen Sie den Newsletter eines Restaurants, bleiben
          danach nur Name, E-Mail-Adresse und Einwilligung gespeichert, bis
          Sie ihn abbestellen (Abschnitt 16). Auf Wunsch löscht das Restaurant die Daten eines
          Gastes früher.
        </p>
      </>
    ),
  },
  {
    title: "8. Gäste-Konten",
    body: (
      <>
        <p>
          Gäste können optional ein platzeo-Konto anlegen, um ihre
          Reservierungen und Treuekarten bei mehreren Restaurants an einem Ort
          einzusehen. Für diesen Fall sind wir selbst Verantwortlicher. Wir
          verarbeiten Name,
          E-Mail-Adresse, optional Telefonnummer, die gewählte Sprache, den
          Zeitpunkt der letzten Anmeldung und – sofern Sie eines vergeben –
          Ihr Passwort (als Hash). Die Anmeldung ist auch ohne Passwort über
          einen Link möglich, den wir Ihnen per E-Mail senden. Zu jeder
          Anmeldung speichern wir eine Sitzung mit dem User-Agent Ihres
          Browsers. Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO.
        </p>
        <p className="mt-3">
          Sobald Sie Ihre E-Mail-Adresse bestätigt haben, verknüpfen wir das
          Konto mit den Treuekarten und Gästeprofilen, die Restaurants unter
          derselben E-Mail-Adresse führen. Im Gäste-Konto sehen Sie Ihre
          kommenden und früheren Reservierungen, öffnen kommende
          Reservierungen zum Ändern oder Absagen und widerrufen Einwilligungen
          in Newsletter.
        </p>
        <p className="mt-3">
          Name, Telefonnummer und Sprache können Sie im Konto selbst ändern.
          In den Einstellungen des Kontos können Sie außerdem Ihre Daten
          herunterladen und das Konto löschen. Ihre Treuekarten bleiben dabei
          bestehen, sofern Sie nicht auch deren Löschung wählen. Auf Wunsch
          löschen wir das Konto für Sie: Eine Nachricht an
          datenschutz@platzeo.de genügt.
        </p>
        <p className="mt-3">
          Die heruntergeladene Datei enthält Ihre Kontodaten und, je
          Restaurant, Ihre Reservierungen, Plätze auf Wartelisten,
          Treuekarten mit Verlauf, Anmeldungen zu Veranstaltungen, gebuchten
          Aktivitäten und gekauften Gutscheine. Interne
          Vermerke der Restaurants sind nicht enthalten; darüber gibt Ihnen
          das jeweilige Restaurant Auskunft.
        </p>
        <p className="mt-3">
          Wenn Sie das Konto löschen, löschen wir Ihre Anmeldedaten und alle
          Sitzungen. Was Restaurants zu Ihnen gespeichert haben (Gästeprofil,
          Reservierungen, Anmeldungen und Ihre Treuekarten, sofern Sie diese
          nicht mitlöschen), bleibt beim jeweiligen Restaurant und ist danach
          mit keinem Konto mehr verknüpft. Diese Daten werden nach Abschnitt 7
          anonymisiert oder vom Restaurant auf Ihren Wunsch früher gelöscht.
          Wählen Sie beim Löschen des Kontos auch die Löschung Ihrer
          Treuekarten, löschen wir die Karten mit ihrem Verlauf bei allen
          Restaurants. Im Protokoll des Restaurants steht danach,
          dass Sie die Karte gelöscht haben, mit Ihrem abgekürzten Namen
          (Abschnitt 18).
        </p>
      </>
    ),
  },
  {
    title: "9. Treueprogramm und Wallet-Pässe",
    body: (
      <>
        <p>
          Restaurants können auf der Plattform ein Treueprogramm
          (Stempelkarte oder Punkte) anbieten. Wenn Sie daran teilnehmen,
          verarbeiten wir im Auftrag des Restaurants Ihren Vor- und Nachnamen,
          Ihre E-Mail-Adresse, optional Ihre Telefonnummer, die Kartennummer,
          den Stand Ihrer Stempel oder Punkte, die einzelnen Gutschriften und
          Einlösungen mit Zeitpunkt sowie interne Vermerke des Restaurants zur
          Karte. Die Teilnahme ist freiwillig. Rechtsgrundlage ist Ihre
          Einwilligung bei der Anmeldung zum Treueprogramm (Art. 6 Abs. 1
          lit. a DSGVO) bzw. die Durchführung der Teilnahme (Art. 6 Abs. 1
          lit. b DSGVO).
        </p>
        <p className="mt-3">
          Ihre Karte erhalten Sie per E-Mail. Die E-Mail enthält einen
          persönlichen, nicht erratbaren Link zu Ihrer Kartenseite. Diese
          Seite ist ohne Anmeldung erreichbar: Wer den Link kennt, sieht Ihren
          Namen, die Kartennummer, den QR-Code der Karte und Ihren Stand.
          Geben Sie den Link daher nicht weiter.
        </p>
        <p className="mt-3">
          Bietet das Restaurant Wallet-Pässe an, gilt zusätzlich:
        </p>
        <ul className="list-disc pl-6 mt-3 space-y-2">
          <li>
            <strong>Apple Wallet:</strong> Den Pass erzeugen und signieren wir
            auf unseren Servern; er enthält den Namen des Restaurants, die
            Kartennummer, Ihren Vornamen, Ihren Stand und die Belohnung. Wenn Sie
            den Pass zu Apple Wallet hinzufügen, meldet sich Ihr Gerät bei
            unseren Servern an. Wir speichern dazu eine Gerätekennung und ein
            Push-Token. Ändert sich Ihre Karte, senden wir über den
            Push-Dienst von Apple (Apple Push Notification service) eine
            Benachrichtigung ohne Inhalt an Ihr Gerät, das den aktuellen Pass
            daraufhin bei uns abruft. Name und Kartendaten übermitteln wir
            dabei nicht an Apple.
          </li>
          <li>
            <strong>Google Wallet:</strong> Wählen Sie „Zu Google Wallet
            hinzufügen“, übermitteln wir ein Kartenobjekt an Google (Google
            Wallet API) und leiten Sie zu Google weiter. Es enthält Ihren Vor-
            und Nachnamen, die Kartennummer, den QR-Code der Karte, Ihren
            Stand, die Belohnung und die Gültigkeit. Danach übermitteln wir
            Änderungen der Karte (Stand, Status, Gültigkeit) an Google, damit
            der Pass aktuell bleibt. Solange Sie diese Schaltfläche nicht
            wählen, erhält Google keine Daten Ihrer Karte. E-Mail-Adresse und
            Telefonnummer übermitteln wir nicht.
          </li>
        </ul>
        <p className="mt-3">
          Apple und Google verarbeiten diese Daten auch außerhalb des EWR,
          insbesondere in den USA. Wird Ihr Gästeprofil gelöscht oder
          anonymisiert (Abschnitt 7) oder löschen Sie Ihre Treuekarten
          zusammen mit Ihrem Gäste-Konto (Abschnitt 8), löschen wir auch die
          Treuekarte mit ihrem Verlauf. Liegt die Karte in Apple Wallet oder
          Google Wallet, entfernen wir anschließend Ihren Namen aus dem Pass
          und machen ihn ungültig. Dafür speichern wir die Kennung des Passes
          und bei Apple Wallet die Gerätekennung, das Push-Token und das
          Zugriffstoken des Passes, bis das erledigt ist, höchstens{" "}
          {WALLET_PASS_DAYS} Tage. Ist Ihr Gerät so lange nicht erreichbar,
          bleibt Ihr Name in dem Pass stehen, bis Sie ihn löschen. Auch den
          leeren Pass löschen Sie bitte selbst.
        </p>
      </>
    ),
  },
  {
    title: "10. Team-App, Geräte und Push-Benachrichtigungen",
    body: (
      <>
        <p>
          Meldet sich ein Mitglied des Restaurant-Teams mit der App „platzeo
          Staff“ an, speichern wir zu dem Gerät: eine von der App erzeugte
          zufällige Kennung, den Gerätenamen, das Modell, das Betriebssystem,
          die App-Version, die erteilten Berechtigungen, den Zeitpunkt der ersten
          und der letzten Nutzung sowie gegebenenfalls eine Sperre des Geräts.
          Die Anmeldung eines Geräts gilt bis zu 365 Tage. Rechtsgrundlage ist
          Art. 6 Abs. 1 lit. b DSGVO sowie unser berechtigtes Interesse an der
          Sicherheit der Konten (Art. 6 Abs. 1 lit. f DSGVO).
        </p>
        <p className="mt-3">
          Damit der Tag auch ohne Verbindung lesbar bleibt, speichert die App
          (ab Version 1.2.0) auf dem Gerät die zuletzt geladenen Reservierungen
          von heute: Name, Telefonnummer, Uhrzeit, Personenzahl, Tisch,
          Anmerkungen und, soweit das Gerät sie sehen darf, die Angaben des
          Restaurants zum Gast. E-Mail-Adressen sind nicht dabei. Sie werden
          höchstens 24 Stunden angezeigt und beim Abmelden oder Sperren des
          Geräts gelöscht, sobald die App davon erfährt.
        </p>
        <p className="mt-3">
          Die Team-App kann Push-Benachrichtigungen empfangen. Nach der
          Anmeldung erhält die App vom Dienst Firebase Cloud Messaging von
          Google ein Push-Token für das Gerät, auch wenn Benachrichtigungen auf
          dem Gerät nicht erlaubt sind. Wir speichern dieses Push-Token je
          Gerät und senden Benachrichtigungen über Firebase Cloud Messaging an
          das Gerät; ob das Gerät sie anzeigt, hängt von seinen Einstellungen
          ab. Eine Benachrichtigung
          über eine neue, stornierte oder eingetroffene Reservierung enthält
          den abgekürzten Namen des Gastes (z.&nbsp;B. „A. Müller“), Datum,
          Uhrzeit und Personenzahl. Google verarbeitet diese Daten auch
          außerhalb des EWR, insbesondere in den USA. Melden Sie sich in der
          App ab oder schalten Sie die Benachrichtigungen in der App aus,
          löschen wir das Push-Token. Ohne Push-Token übermitteln wir keine
          Benachrichtigungen an Google.
        </p>
      </>
    ),
  },
  {
    title: "11. E-Mail- und Transaktionsnachrichten",
    body: (
      <>
        <p>
          Zur Zustellung transaktionaler Nachrichten (Buchungs­bestätigungen,
          Erinnerungen, Nachrichten zu Veranstaltungen, Aktivitäten und
          Treuekarten, Systemmeldungen, Nachrichten zu Testphase und
          Abrechnung, Konto-Aktivierung und Passwort-Rücksetzungen) betreiben
          wir einen eigenen Mailserver in Deutschland. Versandt werden
          ausschließlich die für die Zustellung notwendigen Daten
          (Empfängeradresse, Absender, Betreff und Nachrichtentext). Ob eine
          E-Mail versandt wurde oder nicht zugestellt werden konnte, vermerken
          wir auf der Plattform {MAIL_LOG_DAYS} Tage lang, ohne ihren Inhalt.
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
    title: "12. Zahlungsabwicklung (Stripe)",
    body: (
      <>
        <p>
          Kostenpflichtige Tarife, das Zusatzmodul Treueprogramm und
          Reservierungspakete werden über den Zahlungsdienstleister Stripe
          Payments Europe, Ltd., 1 Grand Canal Street Lower, Grand Canal Dock,
          Dublin, Irland, abgewickelt. Dabei übermitteln wir an Stripe
          folgende Daten: den Namen Ihrer Organisation (in der Regel der
          Restaurantname), die E-Mail-Adresse für die Abrechnung, eine interne
          Kennung Ihrer Organisation sowie den ausgewählten Tarif bzw. das
          gebuchte Paket. Rechnungsanschrift, gegebenenfalls
          Umsatzsteuer-Identifikationsnummer und Zahlungsmittel-Daten geben
          Sie direkt bei Stripe ein; wir haben zu keinem Zeitpunkt Zugriff auf
          vollständige Kartendaten. Rechnungen werden bei Stripe geführt und
          von uns dort abgerufen. Daten der Gäste eines Restaurants
          übermitteln wir nicht an Stripe.
        </p>
        <p className="mt-3">
          Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO. Weitere Informationen
          zur Verarbeitung durch Stripe finden Sie unter
          {" "}
          <a
            href="https://stripe.com/de/privacy"
            className={legalLinkClass}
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
    title: "13. Cookies und lokale Speicherung",
    body: (
      <>
        <p>
          Wir verwenden ausschließlich technisch notwendige Cookies, um Sie
          während einer Sitzung wiederzuerkennen und Sicherheitsfunktionen zu
          gewährleisten. Konkret setzen wir ein:
        </p>
        <ul className="list-disc pl-6 mt-3 space-y-1">
          <li>
            <strong>Session-Cookie des Admin-Bereichs</strong> (HttpOnly,
            Secure, SameSite=Lax): hält Sie dort angemeldet; Laufzeit bis zum
            Logout, maximal {SESSION_DAYS} Tage.
          </li>
          <li>
            <strong>CSRF-Token und Rücksprungadresse der Anmeldung</strong>:
            schützen Formulare vor Cross-Site-Request-Forgery und führen Sie
            nach der Anmeldung zur gewünschten Seite; beide gelten bis zum
            Schließen des Browsers.
          </li>
          <li>
            <strong>Gewähltes Restaurant</strong>: merkt sich bei Konten mit
            mehreren Restaurants, welches zuletzt geöffnet war; Laufzeit 180
            Tage.
          </li>
          <li>
            <strong>Session-Cookie des Gäste-Kontos</strong> (HttpOnly,
            Secure, SameSite=Lax): hält Sie im Gäste-Konto angemeldet;
            Laufzeit maximal {SESSION_DAYS} Tage. Bei der Registrierung mit
            Passwort kommt für 24 Stunden ein Cookie hinzu, das den Browser
            der Registrierung ausweist.
          </li>
          <li>
            <strong>Sicherheits-Cookie bei der Freigabe einer Anwendung</strong>
            {" "}(z.&nbsp;B. des WordPress-Plugins): Laufzeit 10 Minuten.
          </li>
          <li>
            <strong>Kurzlebige Cookies der Anmeldung</strong>: führen Sie zum
            zweiten Schritt der Zwei-Faktor-Anmeldung und übernehmen bei der
            Anmeldung mit Google Name und E-Mail-Adresse in das Formular zur
            Registrierung; Laufzeit höchstens 30 Minuten.
          </li>
        </ul>
        <p className="mt-3">
          Die Anmelde-Cookies gelten für platzeo.de und seine Subdomains. Auf
          den Buchungsseiten, im eingebetteten Buchungsformular und auf den
          Seiten des Treueprogramms setzen wir keine Cookies. Dort legen wir
          im SessionStorage Ihres Browsers eine zufällige Sitzungskennung für
          die Nutzungsstatistik des Restaurants ab (Abschnitt 14) sowie einen
          technischen Merker, der ein wiederholtes Neuladen der Seite
          verhindert; beides verfällt mit dem Schließen des Tabs. Damit Ihre
          Angaben beim Neuladen der Seite oder beim Zurückblättern nicht
          verloren gehen, speichert das Buchungsformular dort außerdem einen
          Entwurf Ihrer Eingaben (Datum, Uhrzeit, Personenzahl, Name,
          E-Mail-Adresse, Telefonnummer, Anmerkungen, Anlass und Antworten
          auf Zusatzfragen des Restaurants). Der Entwurf verlässt Ihren
          Browser nicht, wird nach dem Absenden der Buchung gelöscht, nach
          zwei Stunden nicht mehr verwendet und verfällt spätestens mit dem
          Schließen des Tabs. Ihre Einwilligungen werden nicht
          zwischengespeichert. Auch das Formular zur Registrierung eines
          Restaurants speichert im SessionStorage einen Entwurf Ihrer
          Eingaben (Vor- und Nachname, E-Mail-Adresse, Name des Restaurants
          und Adresse der Buchungsseite, nicht aber das Passwort). Er
          verlässt Ihren Browser nicht, wird nach der Registrierung gelöscht,
          nach zwei Stunden nicht mehr verwendet und verfällt spätestens mit
          dem Schließen des Tabs. Im Admin-Bereich merkt sich Ihr Browser im
          LocalStorage, ob Sie die Einrichtungshilfe ausgeblendet haben.
        </p>
        <p className="mt-3">
          Hat ein Restaurant auf seiner Buchungsseite einen Statistikdienst
          eingeschaltet (Abschnitt 14), fragen wir Sie dort nach Ihrer
          Einwilligung. Ihre Antwort speichert Ihr Browser im LocalStorage;
          nach einem Jahr fragen wir erneut. Nur wenn Sie zustimmen und das
          Restaurant Google Analytics nutzt, legen wir dort auch eine
          zufällige Besucherkennung ab. Lehnen Sie später ab, wird sie
          gelöscht.
        </p>
        <p className="mt-3">
          Auf unserer eigenen Website setzen wir kein Einwilligungsbanner ein,
          da wir dort keine nicht erforderlichen Cookies und keine Tracking-
          oder Werbetechnologien von Drittanbietern verwenden.
          Rechtsgrundlage für die technisch notwendigen Cookies ist § 25
          Abs. 2 Nr. 2 TDDDG in Verbindung mit Art. 6 Abs. 1 lit. f DSGVO.
        </p>
      </>
    ),
  },
  {
    title: "14. Nutzungsstatistik der Buchungsseiten",
    body: (
      <>
        <p>
          Auf unserer eigenen Website (platzeo.de) findet keine
          Reichweitenmessung statt. Auf den Buchungsseiten der Restaurants,
          im eingebetteten Buchungsformular und im WordPress-Plugin erfassen
          wir für das jeweilige Restaurant, wie das Buchungsformular genutzt
          wird: den Aufruf, die gewählte Personenzahl, das gewählte Datum und
          die gewählte Uhrzeit, den Wechsel zwischen den Schritten sowie
          Absenden, Erfolg oder Fehler der Buchung. Dazu speichern wir eine
          zufällige Sitzungskennung (Abschnitt 13), beim Aufruf die
          verweisende Seite bzw. die Adresse der einbettenden Seite, den
          User-Agent Ihres Browsers und den Zeitpunkt.
        </p>
        <p className="mt-3">
          IP-Adresse, Name und Kontaktdaten werden in diesen Ereignissen nicht
          gespeichert, und die Ereignisse werden nicht mit einem Gästeprofil
          oder einer Reservierung verknüpft. Das Restaurant sieht daraus im
          Admin-Bereich Auswertungen wie die Abschlussquote, beliebte Zeiten und
          die Herkunft der Besucher. Rechtsgrundlage ist Art. 6 Abs. 1
          lit. f DSGVO. Die Ereignisse werden nach {BOOKING_EVENTS_MONTHS}{" "}
          Monaten automatisch gelöscht.
        </p>
        <p className="mt-3">
          Für uns selbst setzen wir Dienste wie Google Analytics oder das
          Meta-Pixel nicht ein. Ein Restaurant kann auf seiner Buchungsseite
          aber Google Analytics, Matomo oder das Meta-Pixel einschalten. Diese
          Dienste werden erst angesprochen, wenn Sie zugestimmt haben. Sie
          erfahren dann, dass die Seite aufgerufen, eine Uhrzeit gewählt und
          reserviert wurde, dazu die Personenzahl, den Status der
          Reservierung, die Adresse der Buchungsseite und die Website, von der
          Sie kommen, sowie technisch bedingt Ihre IP-Adresse und Ihren
          User-Agent. Name, Kontaktdaten und Anmerkungen erhalten sie nicht.
          Google und Meta verarbeiten diese Daten auch außerhalb des EWR,
          insbesondere in den USA. Verantwortlich ist das Restaurant.
          Rechtsgrundlage ist Ihre Einwilligung (Art. 6 Abs. 1 lit. a DSGVO,
          § 25 Abs. 1 TDDDG). Widerrufen können Sie sie jederzeit am Ende der
          Buchungsseite unter „Statistik“.
        </p>
      </>
    ),
  },
  {
    title: "15. Reservierungs-Widget und WordPress-Plugin",
    body: (
      <>
        <p>
          Restaurantbetreiber können unser Reservierungs-Widget oder das
          offizielle WordPress-Plugin in ihre eigene Website einbinden. In
          diesem Fall werden beim Laden des Widgets IP-Adresse, User-Agent
          sowie die aufgerufene Restaurantseite an unsere Server übermittelt,
          um das Buchungsformular anzuzeigen. Ein Tracking über die Website
          des Restaurants hinaus findet nicht statt. Die weitere Verarbeitung
          bei einer konkreten Buchung richtet sich nach Abschnitt 7, die
          Nutzungsstatistik nach Abschnitt 14.
        </p>
      </>
    ),
  },
  {
    title: "16. Support und Kontakt",
    body: (
      <>
        <p>
          Wenn Sie uns per E-Mail, Telefon, Kontaktformular oder über den
          Support im Admin-Bereich kontaktieren, verarbeiten wir die übermittelten
          Angaben (Name, Kontaktdaten, Nachricht) zur Bearbeitung Ihres
          Anliegens. Anfragen verwalten wir in einem Support-System auf
          unserem eigenen Server. Anrufe laufen über die Telefonanlage der
          fonial GmbH (Deutschland); Rufnummer und Zeitpunkt übernehmen wir
          in das Support-System. Rechtsgrundlage ist
          Art. 6 Abs. 1 lit. b DSGVO bei vertragsbezogenen Anfragen, im
          Übrigen Art. 6 Abs. 1 lit. f DSGVO. Wir löschen die Daten, sobald
          sie nicht mehr erforderlich sind; gesetzliche
          Aufbewahrungspflichten bleiben unberührt.
        </p>
        <p className="mt-3">
          Einen eigenen werblichen Newsletter versenden wir nicht. Bietet ein
          Restaurant in seinem Buchungsformular eine Newsletter-Anmeldung an
          und kreuzen Sie sie an, übermitteln wir Name und E-Mail-Adresse an
          den Newsletter-Dienst, den das Restaurant verbunden hat (Brevo,
          Mailchimp oder CleverReach). Der Dienst bittet Sie per E-Mail um
          eine Bestätigung. Verantwortlich ist das Restaurant.
          Rechtsgrundlage ist Ihre Einwilligung (Art. 6 Abs. 1 lit. a DSGVO).
        </p>
        <p className="mt-3">
          Ihre Einwilligung können Sie jederzeit über den Link im Newsletter,
          im Gäste-Konto oder beim Restaurant widerrufen. Melden Sie sich im
          Gäste-Konto oder beim Restaurant ab, melden wir Sie auch bei dem
          Dienst ab. Nutzen Sie den Link im Newsletter, erfahren wir es von
          dem Dienst: Solange er verbunden ist, fragen wir ihn jede Nacht nach
          Abmeldungen und löschen die Einwilligung dann auch bei uns.
        </p>
      </>
    ),
  },
  {
    title: "17. Empfänger der Daten",
    body: (
      <>
        <p>
          Innerhalb unseres Unternehmens erhalten nur diejenigen Personen
          Zugriff auf Ihre Daten, die diese für die in dieser Erklärung
          genannten Zwecke benötigen. Datenbank, Mailserver, Support-System
          und Fehlerberichte betreiben wir selbst. Externe Empfänger sind:
        </p>
        <ul className="list-disc pl-6 mt-3 space-y-1">
          <li>
            Rechenzentrum, in dem unser Server steht (Deutschland): Stellplatz,
            Strom und Netzanbindung
          </li>
          <li>
            Zahlungsdienstleister Stripe (Irland, ggf. Übermittlung in
            Drittländer auf Basis von Standardvertragsklauseln)
          </li>
          <li>Telefonanlage: fonial GmbH (Deutschland)</li>
          <li>Steuerberatung und ggf. Wirtschaftsprüfung</li>
        </ul>
        <p className="mt-3">
          Hinzu kommen, jeweils nur in den dort beschriebenen Fällen, Apple
          und Google für Wallet-Pässe (Abschnitt 9), Google für
          Push-Benachrichtigungen der Team-App (Abschnitt 10) und für die
          Anmeldung mit Google (Abschnitt 6).
        </p>
        <p className="mt-3">
          Restaurants können außerdem eigene Systeme anbinden. Über Webhooks
          und über unsere API, auch über damit verbundene Anwendungen und
          KI-Assistenten, erhalten die vom Restaurant festgelegten Empfänger
          Daten zu Reservierungen, Gästen und Treuekarten dieses Restaurants.
          Verbindet das Restaurant Slack oder Microsoft Teams, senden wir
          dorthin Nachrichten über Reservierungen mit Datum, Uhrzeit,
          Personenzahl und, wenn das Restaurant es so eingestellt hat, dem
          abgekürzten Namen des Gastes. Einen Kalender, den ein Mitglied des
          Teams abonniert, füllen wir mit Uhrzeit, Personenzahl, Tisch und auf
          Wunsch dem Namen. Dazu kommen die Newsletter-Dienste (Abschnitt 16)
          und Statistikdienste (Abschnitt 14). Für diese Weitergabe ist das
          Restaurant verantwortlich.
        </p>
        <p className="mt-3">
          Eine Weitergabe an Behörden erfolgt nur, soweit wir gesetzlich dazu
          verpflichtet sind.
        </p>
      </>
    ),
  },
  {
    title: "18. Speicherdauer im Überblick",
    body: (
      <>
        <ul className="list-disc pl-6 space-y-1">
          <li>Server-Logfiles: {SERVER_LOG_DAYS} Tage</li>
          <li>Fehlerberichte: {ERROR_REPORT_DAYS} Tage</li>
          <li>
            Nächtliche Sicherungen: höchstens vier Monate; Kopien vor einer
            Aktualisierung: etwa zwei Wochen
          </li>
          <li>
            Zähler zur Missbrauchsabwehr (IP-Adresse oder E-Mail-Adresse):
            höchstens etwa ein Tag; Hash aus Konto und IP-Adresse nach einer
            gelungenen Anmeldung: {KNOWN_ADDRESS_DAYS} Tage
          </li>
          <li>
            Registrierung ohne bestätigte E-Mail-Adresse: {UNCONFIRMED_DAYS}{" "}
            Tage
          </li>
          <li>
            Links, Einladungen und Anmeldungen: {ACCOUNT_LINK_DAYS} Tage,
            nachdem sie benutzt wurden oder abgelaufen sind
          </li>
          <li>
            Zwei-Faktor-Anmeldung: bis Sie sie ausschalten oder das Konto
            gelöscht wird
          </li>
          <li>
            Betreiber-Account: Vertragsdauer, danach bis Sie die Löschung
            verlangen (Löschung dann innerhalb von 30 Tagen) + gesetzliche
            Aufbewahrungspflichten
          </li>
          <li>
            Rechnungen und Zahlungsbelege: 8 Jahre (§ 147 Abs. 3 AO)
          </li>
          <li>
            Gästedaten zu Reservierungen: {GUEST_RETENTION_MONTHS} Monate nach
            dem letzten Besuch oder der letzten Buchung, danach anonymisiert
            (mit Gästekonto: solange es besteht; die Nutzung einer Treuekarte
            zählt als Besuch)
          </li>
          <li>
            Newsletter eines Restaurants: Name, E-Mail-Adresse und
            Einwilligung, bis Sie ihn abbestellen
          </li>
          <li>Wartelisten: bis zur Nacht nach dem gewünschten Tag</li>
          <li>
            Gutscheine: E-Mail-Adresse, Name und Widmung bis zum Ablauf oder
            ein Jahr nach der vollständigen Einlösung
          </li>
          <li>
            Importdateien: bis zum Import, sonst höchstens zwei Tage; das
            Protokoll zum Rückgängigmachen {IMPORT_UNDO_DAYS} Tage
          </li>
          <li>
            Versandvermerke zu E-Mails (ohne Inhalt): {MAIL_LOG_DAYS} Tage
          </li>
          <li>
            Treuekarten: bis zur Löschung oder Anonymisierung des
            Gästeprofils oder bis Sie sie zusammen mit Ihrem Gäste-Konto
            löschen; Kennungen von Wallet-Pässen danach höchstens{" "}
            {WALLET_PASS_DAYS} Tage
          </li>
          <li>Gäste-Konto: bis Sie es löschen oder löschen lassen</li>
          <li>
            Protokoll im Admin-Bereich: {AUDIT_GUEST_MONTHS} Monate
            für Einträge zu Reservierungen, Gästen, Veranstaltungen,
            Aktivitäten und Treueprogramm; {AUDIT_BUSINESS_MONTHS} Monate für
            Einträge zu Gutscheinen (ohne Namen), Tischen, Einstellungen,
            Team, Geräten, Schnittstellen,
            Abrechnung und Zugriffsrechten; {AUDIT_SIGNIN_DAYS} Tage für
            Anmeldungen und fehlgeschlagene Anmeldeversuche
          </li>
          <li>
            Protokoll der Webhook-Zustellungen eines Restaurants (mit den
            gesendeten Daten): {WEBHOOK_LOG_DAYS} Tage
          </li>
          <li>
            Push-Benachrichtigungen der Team-App (Warteschlange und
            Versandprotokoll): {PUSH_LOG_DAYS} Tage
          </li>
          <li>
            Ereignisse der Nutzungsstatistik (Abschnitt 14):{" "}
            {BOOKING_EVENTS_MONTHS} Monate, danach werden sie automatisch
            gelöscht
          </li>
          <li>
            Protokoll der Ereignisse unseres Zahlungsdienstleisters:{" "}
            {STRIPE_EVENT_DAYS} Tage
          </li>
          <li>Support-Kommunikation: bis zu 24 Monate nach Abschluss</li>
        </ul>
      </>
    ),
  },
  {
    title: "19. Ihre Rechte als betroffene Person",
    body: (
      <>
        <p>Ihnen stehen jederzeit folgende Rechte zu:</p>
        <ul className="list-disc pl-6 mt-3 space-y-1">
          <li>Auskunft über die von uns verarbeiteten Daten (Art. 15 DSGVO)</li>
          <li>Berichtigung unrichtiger Daten (Art. 16 DSGVO)</li>
          <li>Löschung / „Recht auf Vergessenwerden“ (Art. 17 DSGVO)</li>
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
            className={legalLinkClass}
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
    title: "20. Widerspruchsrecht",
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
    title: "21. Pflicht zur Bereitstellung der Daten",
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
    title: "22. Automatisierte Entscheidungsfindung",
    body: (
      <>
        <p>
          Eine ausschließlich automatisierte Entscheidung im Sinne von Art. 22
          DSGVO findet nicht statt. Restaurants können einstellen, dass eine
          Online-Reservierung von Gästen, die mehrmals nicht erschienen sind,
          zunächst als Anfrage eingeht. Über die Anfrage entscheidet das
          Restaurant selbst.
        </p>
      </>
    ),
  },
  {
    title: "23. Minderjährige",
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
    title: "24. Änderungen dieser Datenschutzerklärung",
    body: (
      <>
        <p>
          Wir passen diese Datenschutzerklärung an, wenn sich unsere
          Datenverarbeitung oder die rechtlichen Rahmenbedingungen ändern.
          Die jeweils aktuelle Fassung ist unter
          {" "}
          <Link href="/datenschutz" className={legalLinkClass}>
            platzeo.de/datenschutz
          </Link>
          {" "}abrufbar.
        </p>
        <p className="mt-3 text-[0.9375rem]">
          Stand: {LEGAL_TEXTS_DATE_LABEL}
        </p>
      </>
    ),
  },
];

export default function DatenschutzPage() {
  return (
    <MarketingPageShell>
      <PageHeader
        // Soft hyphen, so the word can break on a phone (finding TT-018).
        title={"Datenschutz­erklärung"}
        subtitle="Wie wir mit Ihren Daten umgehen: kurz, klar und DSGVO-konform."
      />
      <LegalSections sections={sections} />
    </MarketingPageShell>
  );
}
