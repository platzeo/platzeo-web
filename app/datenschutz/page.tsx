import Link from "next/link";
import { MarketingPageShell } from "@/components/marketing/marketing-page";
import { PageHeader } from "@/components/marketing/page-shell";
import { LegalSections, legalLinkClass, type LegalSection } from "@/components/marketing/legal";
import {
  AUDIT_BUSINESS_MONTHS,
  AUDIT_GUEST_MONTHS,
  AUDIT_SIGNIN_DAYS,
  BOOKING_EVENTS_MONTHS,
  PUSH_LOG_DAYS,
  SESSION_DAYS,
  STRIPE_EVENT_DAYS,
  WEBHOOK_LOG_DAYS,
} from "@/components/marketing/privacy-facts";
import { marketingMetadata } from "@/components/marketing/site";
import { GUEST_RETENTION_MONTHS } from "@/lib/guests/retention-period";
import { LEGAL_TEXTS_DATE_LABEL } from "@/lib/legal-texts-date";

// What this page says about storage periods comes from the constants the
// code enforces (lib/guests/retention-period.ts, privacy-facts.ts). Every
// sentence that was changed on 2026-10-08 is listed with its old wording in
// .full-pass/reports/legal-text-changes.md.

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
          <em> *.platzeo.de</em>), das in der Website eingebettete
          Reservierungs-Widget, das Gäste-Konto unter platzeo.de/my sowie die
          Administrationsoberfläche für Betreiber („platzeo Dashboard“). Für
          unsere Mobile-App „platzeo Staff“ gilt ergänzend eine gesonderte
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
            Restaurant betriebenen Buchungsseite vornehmen, sich dort zu einer
            Veranstaltung anmelden, eine Aktivität buchen oder am
            Treueprogramm eines Restaurants teilnehmen</strong>, handelt der
            Restaurantbetreiber als <em>Verantwortlicher</em>. Wir verarbeiten
            diese Daten als <em>Auftragsverarbeiter</em> im Sinne von Art. 28
            DSGVO auf Grundlage des zwischen uns und dem Betreiber
            geschlossenen Auftragsverarbeitungsvertrages (AVV). Fragen zu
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
          Zur Abwehr von Missbrauch begrenzen wir außerdem, wie oft ein
          Formular (z.&nbsp;B. Anmeldung, Registrierung, Reservierung) in
          kurzer Zeit abgesendet werden kann. Dazu führen wir Zähler, die
          anhand der IP-Adresse oder der eingegebenen E-Mail-Adresse gebildet
          werden. Diese Zähler gelten für wenige Minuten bis zu einer Stunde
          und werden spätestens am folgenden Tag gelöscht.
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
    title: "6. Registrierung, Betreiber-Account und Team",
    body: (
      <>
        <p>
          Für die Einrichtung eines Betreiber-Accounts erheben wir folgende
          Pflichtangaben: Vor- und Nachname, E-Mail-Adresse, Restaurantname
          und die gewünschte Adresse der Buchungsseite. Ihr Passwort legen Sie
          selbst fest, nachdem Sie Ihre E-Mail-Adresse über den Link in
          unserer Aktivierungs-E-Mail bestätigt haben. Freiwillig sind Ort und
          Telefonnummer. Optional können Sie im Dashboard die Anschrift des
          Betriebs, Logos, Bilder und weitere Betriebsinformationen
          hinterlegen. Rechnungsdaten geben Sie bei unserem
          Zahlungsdienstleister an (Abschnitt 12).
        </p>
        <p className="mt-3">
          Laden Sie Mitarbeitende in Ihr Restaurant ein, verarbeiten wir deren
          Vor- und Nachnamen, E-Mail-Adresse, Rolle und Passwort (als Hash)
          sowie den Zeitpunkt der letzten Anmeldung.
        </p>
        <p className="mt-3">
          Das Dashboard führt ein Aktivitätsprotokoll: Es hält fest, welches
          Konto wann welche Änderung vorgenommen hat (z.&nbsp;B. eine
          Reservierung bestätigt, eine Einstellung geändert, sich angemeldet).
          Einträge zu Reservierungen nennen den Gast in abgekürzter Form
          (z.&nbsp;B. „A. Müller“). IP-Adressen werden im Aktivitätsprotokoll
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
          steuerrechtlicher Aufbewahrungspflichten (§ 147 AO, § 257 HGB: in
          der Regel 6 bzw. 10 Jahre).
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
          <li>
            optional: Anlass, Anmerkungen (Freitext, z.&nbsp;B. Tisch- und
            Sonderwünsche oder Hinweise auf Allergien) und Antworten auf
            Zusatzfragen, die das Restaurant festgelegt hat
          </li>
          <li>
            sofern das Restaurant diese Auswahl anbietet: ob Sie seinen
            Newsletter erhalten möchten
          </li>
        </ul>
        <p className="mt-3">
          Dasselbe gilt, wenn Sie sich auf einer Buchungsseite zu einer
          Veranstaltung anmelden oder eine Aktivität buchen: Wir verarbeiten
          dann Ihren Namen, Ihre E-Mail-Adresse, Ihre Telefonnummer, die
          Personenzahl, den Termin und Ihre Anmerkungen. Die IP-Adresse wird
          mit einer Reservierung nicht gespeichert; sie wird nur kurzzeitig
          für die in Abschnitt 4 beschriebene Missbrauchsabwehr verwendet.
        </p>
        <p className="mt-3">
          Sie erhalten zu Ihrer Reservierung E-Mails (Bestätigung, bei Bedarf
          die Bitte, Ihre E-Mail-Adresse zu bestätigen, Änderung, Stornierung
          und eine Erinnerung am Vortag). Diese E-Mails enthalten einen
          persönlichen Link, über den Sie die Reservierung ohne Anmeldung
          einsehen und stornieren können.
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
          die Daten nicht länger. Auf Wunsch löscht das Restaurant die Daten eines Gastes früher.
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
          Treuekarten bei mehreren Restaurants an einem Ort einzusehen. Für
          diesen Fall sind wir selbst Verantwortlicher. Wir verarbeiten Name,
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
          derselben E-Mail-Adresse führen. Reservierungen werden im
          Gäste-Konto nicht angezeigt.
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
          Restaurant, Ihre Reservierungen, Treuekarten mit Verlauf,
          Anmeldungen zu Veranstaltungen und gebuchten Aktivitäten. Interne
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
          Restaurants. Im Aktivitätsprotokoll des Restaurants steht danach,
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
          Treuekarte mit ihrem Verlauf und den gespeicherten Gerätekennungen.
          Löscht das Restaurant Ihr Gästeprofil oder löschen Sie Ihre Karten
          selbst, teilen wir Google außerdem mit, dass die Karte nicht mehr
          gültig ist, sofern für sie ein Kartenobjekt bei Google besteht.
          Pässe, die bereits in Apple Wallet oder Google Wallet gespeichert
          sind, werden dabei nicht automatisch entfernt; bitte löschen Sie
          sie dort selbst.
        </p>
      </>
    ),
  },
  {
    title: "10. Staff-App, Geräte und Push-Benachrichtigungen",
    body: (
      <>
        <p>
          Meldet sich ein Mitglied des Restaurant-Teams mit der App „platzeo
          Staff“ an, speichern wir zu dem Gerät: eine von der App erzeugte
          zufällige Kennung, den Gerätenamen, das Betriebssystem, die
          App-Version, die erteilten Berechtigungen, den Zeitpunkt der ersten
          und der letzten Nutzung sowie gegebenenfalls eine Sperre des Geräts.
          Die Anmeldung eines Geräts gilt bis zu 365 Tage. Rechtsgrundlage ist
          Art. 6 Abs. 1 lit. b DSGVO sowie unser berechtigtes Interesse an der
          Sicherheit der Konten (Art. 6 Abs. 1 lit. f DSGVO).
        </p>
        <p className="mt-3">
          Die Staff-App kann Push-Benachrichtigungen empfangen. Nach der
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
          Abrechnung, Konto-Aktivierung und Passwort-Rücksetzungen) setzen wir
          einen E-Mail-Versanddienstleister innerhalb der EU ein, mit dem ein
          Auftragsverarbeitungsvertrag nach Art. 28 DSGVO besteht. Versandt
          werden ausschließlich die für die Zustellung notwendigen Daten
          (Empfängeradresse, Absender, Betreff und Nachrichtentext). Versand
          und Zustellfehler werden mit der Empfängeradresse im Serverprotokoll
          vermerkt (Abschnitt 4).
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
            <strong>Session-Cookie des Dashboards</strong> (HttpOnly, Secure,
            SameSite=Lax): hält Sie im Dashboard angemeldet; Laufzeit bis zum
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
          dem Schließen des Tabs. Im Dashboard merkt sich Ihr Browser im
          LocalStorage, ob Sie die Einrichtungshilfe ausgeblendet haben.
        </p>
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
          Dashboard Auswertungen wie die Abschlussquote, beliebte Zeiten und
          die Herkunft der Besucher. Dienste wie Google Analytics, Meta-Pixel
          o.&nbsp;ä. setzen wir nicht ein. Rechtsgrundlage ist Art. 6 Abs. 1
          lit. f DSGVO. Die Ereignisse werden nach {BOOKING_EVENTS_MONTHS}{" "}
          Monaten automatisch gelöscht.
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
          Wenn Sie uns per E-Mail oder Telefon kontaktieren, verarbeiten wir
          die übermittelten Angaben (Name, Kontaktdaten, Nachricht) zur
          Bearbeitung Ihres Anliegens. Rechtsgrundlage ist
          Art. 6 Abs. 1 lit. b DSGVO bei vertragsbezogenen Anfragen, im
          Übrigen Art. 6 Abs. 1 lit. f DSGVO. Wir löschen die Daten, sobald
          sie nicht mehr erforderlich sind; gesetzliche
          Aufbewahrungspflichten bleiben unberührt.
        </p>
        <p className="mt-3">
          Einen eigenen werblichen Newsletter versenden wir nicht. Bietet ein
          Restaurant in seinem Buchungsformular eine Newsletter-Anmeldung an,
          speichern wir Ihre Auswahl für das Restaurant; den Versand und Ihre
          Abmeldung verantwortet das Restaurant.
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
          Hinzu kommen, jeweils nur in den dort beschriebenen Fällen, Apple
          und Google für Wallet-Pässe (Abschnitt 9) und Google für
          Push-Benachrichtigungen der Staff-App (Abschnitt 10). Restaurants
          können außerdem eigene Systeme anbinden: Über Webhooks und über
          unsere API erhalten die vom Restaurant festgelegten Empfänger Daten
          zu Reservierungen, Gästen und Treuekarten dieses Restaurants. Für
          diese Weitergabe ist das Restaurant verantwortlich.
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
          <li>Server-Logfiles: 30 Tage</li>
          <li>
            Zähler zur Missbrauchsabwehr (IP-Adresse oder E-Mail-Adresse):
            höchstens etwa ein Tag
          </li>
          <li>
            Betreiber-Account: Vertragsdauer, danach bis Sie die Löschung
            verlangen (Löschung dann innerhalb von 30 Tagen) + gesetzliche
            Aufbewahrungspflichten
          </li>
          <li>
            Rechnungen und Zahlungsbelege: 10 Jahre (§ 147 Abs. 3 AO)
          </li>
          <li>
            Gästedaten zu Reservierungen: {GUEST_RETENTION_MONTHS} Monate nach
            dem letzten Besuch oder der letzten Buchung, danach anonymisiert
            (mit Gästekonto: solange es besteht; die Nutzung einer Treuekarte
            zählt als Besuch)
          </li>
          <li>
            Treuekarten: bis zur Löschung oder Anonymisierung des
            Gästeprofils oder bis Sie sie zusammen mit Ihrem Gäste-Konto
            löschen
          </li>
          <li>Gäste-Konto: bis Sie es löschen oder löschen lassen</li>
          <li>
            Aktivitätsprotokoll des Dashboards: {AUDIT_GUEST_MONTHS} Monate
            für Einträge zu Reservierungen, Gästen, Veranstaltungen,
            Aktivitäten und Treueprogramm; {AUDIT_BUSINESS_MONTHS} Monate für
            Einträge zu Tischen, Einstellungen, Team, Geräten, Schnittstellen,
            Abrechnung und Zugriffsrechten; {AUDIT_SIGNIN_DAYS} Tage für
            Anmeldungen und fehlgeschlagene Anmeldeversuche
          </li>
          <li>
            Protokoll der Webhook-Zustellungen eines Restaurants (mit den
            gesendeten Daten): {WEBHOOK_LOG_DAYS} Tage
          </li>
          <li>
            Push-Benachrichtigungen der Staff-App (Warteschlange und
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
          Eine automatisierte Entscheidungsfindung im Sinne von Art. 22 DSGVO
          einschließlich Profiling findet nicht statt.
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
