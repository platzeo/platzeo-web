import Link from "next/link";
import { MarketingPageShell } from "@/components/marketing/marketing-page";
import { PageHeader } from "@/components/marketing/page-shell";
import { LegalSections } from "@/components/marketing/legal";
import { marketingMetadata } from "@/components/marketing/site";
import {
  LOYALTY_REDEEM_GRACE_DAYS,
  PAST_DUE_GRACE_DAYS,
  PLANS,
  RESERVATION_PACK,
  STAFF_ENTRY_GRACE_DAYS,
  VAT_PERCENT,
} from "@/lib/billing/plans";
import { GRACE_BY_PLAN, PLAN_NAMES } from "@/lib/billing/plan-texts";
import { LEGAL_TEXTS_DATE_LABEL } from "@/lib/legal-texts-date";

// Plan names and every number about quota, packs and deadlines come from
// lib/billing/plans.ts, so the terms cannot drift from what the product does.

export const metadata = marketingMetadata({
  title: "AGB | platzeo.de",
  description:
    "Allgemeine Geschäftsbedingungen für die Nutzung der platzeo.de Plattform.",
  path: "/agb",
});

const sections = [
  {
    title: "1. Geltungsbereich und Vertragspartner",
    body: (
      <>
        <p>
          Diese Allgemeinen Geschäftsbedingungen (nachfolgend „AGB“) gelten
          für alle Verträge zwischen der Rath &amp; Blume GbR, Weingärten 22,
          31134 Hildesheim (nachfolgend „Anbieter“ oder „platzeo“) als
          Betreiberin des Dienstes platzeo.de und ihren gewerblichen Kunden
          (nachfolgend „Kunde“) über die Nutzung der platzeo.de
          Reservierungsplattform einschließlich aller zugehörigen Dienste
          (Webanwendung, Reservierungs-Widget, WordPress-Plugin, Verzeichnis,
          Team-App sowie alle APIs).
        </p>
        <p className="mt-3">
          Das Angebot richtet sich ausschließlich an Unternehmerinnen und
          Unternehmer im Sinne des § 14 BGB, juristische Personen des
          öffentlichen Rechts sowie öffentlich-rechtliche Sondervermögen. Der
          Kunde versichert bei Vertragsschluss, in dieser Eigenschaft zu
          handeln.
        </p>
        <p className="mt-3">
          Abweichende, entgegenstehende oder ergänzende Geschäftsbedingungen
          des Kunden werden nicht Vertragsbestandteil, es sei denn, der
          Anbieter stimmt ihrer Geltung ausdrücklich in Textform zu.
        </p>
      </>
    ),
  },
  {
    title: "2. Vertragsgegenstand",
    body: (
      <>
        <p>
          Gegenstand des Vertrages ist die entgeltliche Bereitstellung der
          Software-as-a-Service-Lösung „platzeo“ zur Onlineannahme,
          Verwaltung und Abwicklung von Tischreservierungen,
          Gästekommunikation und damit verbundenen Funktionen. Der konkrete
          Funktionsumfang ergibt sich aus der zum Zeitpunkt des
          Vertragsschlusses gültigen Leistungsbeschreibung auf
          {" "}
          <Link
            href="/preise"
            className="text-[var(--color-primary)] underline underline-offset-2"
          >
            platzeo.de/preise
          </Link>
          {" "}und der jeweiligen Produktseite sowie dem vom Kunden gewählten
          Tarif ({PLAN_NAMES}).
        </p>
        <p className="mt-3">
          Der Anbieter schuldet keinen bestimmten wirtschaftlichen Erfolg,
          insbesondere keine Mindestzahl an Reservierungen, Gästen oder
          Umsätzen.
        </p>
        <p className="mt-3">
          Der Kunde kann sein Restaurant kostenlos im Verzeichnis unter
          platzeo.de/restaurants zeigen lassen und die Anzeige jederzeit
          ausschalten. Die Restaurants stehen dort in der Reihenfolge ihrer
          Namen; eine bessere Position kann nicht gekauft werden. Gezeigt wird
          ein Restaurant nur, solange online bei ihm reserviert werden kann.
        </p>
      </>
    ),
  },
  {
    title: "3. Vertragsschluss",
    body: (
      <>
        <p>
          Die Darstellung der Tarife auf der Plattform stellt kein bindendes
          Angebot dar. Durch die Registrierung eines Accounts und Auswahl
          eines Tarifs gibt der Kunde ein verbindliches Angebot zum Abschluss
          eines Nutzungsvertrages ab. Der Vertrag kommt durch die
          Bestätigung per E-Mail oder die Freischaltung des Accounts durch
          den Anbieter zustande, spätestens jedoch mit Beginn der tatsächlichen
          Nutzung.
        </p>
        <p className="mt-3">
          Vertragssprache ist Deutsch. Der Vertragstext wird vom Anbieter
          nicht gesondert gespeichert und ist nach Vertragsschluss nicht mehr
          abrufbar; die jeweils gültigen AGB können jederzeit unter
          platzeo.de/agb eingesehen werden.
        </p>
      </>
    ),
  },
  {
    title: "4. Testphase",
    body: (
      <>
        <p>
          Sofern der Anbieter eine kostenlose Testphase anbietet, ist die
          Nutzung während dieser Phase unentgeltlich. Die Testphase endet
          automatisch mit Ablauf des angegebenen Zeitraums und erfordert
          keine Kündigung. Wird nach Ablauf der Testphase kein kostenpflichtiger
          Tarif gewählt, wird die Online-Reservierung des Kunden pausiert
          (Ziffer&nbsp;10). Der Zugang des Kunden und seine Daten bleiben
          erhalten; der Kunde kann jederzeit einen kostenpflichtigen Tarif
          buchen.
        </p>
      </>
    ),
  },
  {
    title: "5. Zugangsdaten und Nutzerkonten",
    body: (
      <>
        <p>
          Der Kunde erhält einen administrativen Zugang und kann zusätzliche
          Nutzer (Mitarbeiter) mit abgestuften Rollen anlegen. Der Kunde ist
          verpflichtet,
        </p>
        <ul className="list-disc pl-6 mt-3 space-y-1">
          <li>Zugangsdaten geheim zu halten und vor unbefugtem Zugriff zu schützen,</li>
          <li>starke Passwörter zu verwenden und bei Verdacht auf Missbrauch unverzüglich zu ändern,</li>
          <li>den Anbieter unverzüglich zu informieren, wenn Anhaltspunkte für eine missbräuchliche Nutzung bestehen.</li>
        </ul>
        <p className="mt-3">
          Der Kunde haftet für Handlungen, die über seine Accounts erfolgen,
          wie für eigenes Handeln, sofern ihn ein Verschulden an der
          Preisgabe oder Nutzung der Zugangsdaten trifft.
        </p>
      </>
    ),
  },
  {
    title: "6. Leistungsumfang und Weiterentwicklung",
    body: (
      <>
        <p>
          Der Anbieter stellt die Plattform nach dem Grundsatz „as a service“
          über das Internet bereit. Der Kunde ist für eine geeignete
          Internetverbindung, einen aktuellen Browser sowie kompatible
          Endgeräte eigenverantwortlich zuständig.
        </p>
        <p className="mt-3">
          Der Anbieter ist berechtigt, die Plattform im Rahmen der technischen
          und wirtschaftlichen Entwicklung weiterzuentwickeln und zu
          aktualisieren. Wesentliche Änderungen des Leistungsumfangs,
          insbesondere die Abkündigung einzelner Funktionen, werden dem
          Kunden rechtzeitig, mindestens 30 Tage im Voraus, in Textform
          angekündigt. Erhebliche Einschränkungen berechtigen den Kunden zur
          außerordentlichen Kündigung zum Zeitpunkt des Inkrafttretens der
          Änderung.
        </p>
      </>
    ),
  },
  {
    title: "7. Verfügbarkeit und Wartung",
    body: (
      <>
        <p>
          Der Anbieter strebt eine Verfügbarkeit der produktiven Plattform
          von 99,5&nbsp;% im Jahresmittel an, gemessen am Zugangspunkt des
          Rechenzentrums. Nicht auf die Verfügbarkeit angerechnet werden
          Zeiten
        </p>
        <ul className="list-disc pl-6 mt-3 space-y-1">
          <li>
            angekündigter Wartungsarbeiten, die der Anbieter nach Möglichkeit
            außerhalb der üblichen Geschäftszeiten deutscher Gastronomie
            (11:00–23:00 Uhr) durchführt,
          </li>
          <li>
            kurzfristiger Notfallwartungen zur Abwehr akuter Risiken,
          </li>
          <li>
            Störungen, die auf höhere Gewalt, Handlungen Dritter oder
            Ausfälle von Vorleistungen (z.&nbsp;B. Internet-Backbone) zurückgehen.
          </li>
        </ul>
        <p className="mt-3">
          Für Kunden im Tarif „{PLANS.kette.name}“ können abweichende Service-Level in
          einer gesonderten Vereinbarung geregelt werden.
        </p>
      </>
    ),
  },
  {
    title: "8. Nutzungsrechte",
    body: (
      <>
        <p>
          Der Anbieter räumt dem Kunden für die Dauer des Vertrages ein
          einfaches, nicht übertragbares und nicht unterlizenzierbares Recht
          ein, die Plattform im vereinbarten Umfang zu nutzen. Eine
          Weitergabe der Zugangsdaten an Dritte oder die Nutzung durch Dritte
          außerhalb des eigenen Betriebs des Kunden ist nicht gestattet.
        </p>
        <p className="mt-3">
          Inhalte, Texte, Bilder, Reservierungs- und Gästedaten, die der
          Kunde in die Plattform einstellt (nachfolgend „Kundendaten“),
          verbleiben im Eigentum bzw. in der Verantwortung des Kunden. Der
          Kunde räumt dem Anbieter an den Kundendaten ein zeitlich auf die
          Vertragslaufzeit beschränktes, räumlich auf die Bereitstellung der
          Dienste beschränktes, einfaches Nutzungsrecht ein, soweit dies zur
          vertragsgemäßen Erbringung der Leistungen erforderlich ist
          (insbesondere Speicherung, Vervielfältigung und Anzeige gegenüber
          berechtigten Nutzern und Endgästen).
        </p>
      </>
    ),
  },
  {
    title: "9. Pflichten und Verantwortlichkeit des Kunden",
    body: (
      <>
        <p>
          Der Kunde ist allein verantwortlich für die Inhalte, die er über
          die Plattform einstellt oder verarbeitet. Er stellt sicher, dass
          die Nutzung der Plattform im Einklang mit allen anwendbaren
          Gesetzen steht, insbesondere dem Datenschutz-, Wettbewerbs-,
          Marken-, Urheber- und Lebensmittelrecht.
        </p>
        <p className="mt-3">Der Kunde verpflichtet sich insbesondere,</p>
        <ul className="list-disc pl-6 mt-3 space-y-1">
          <li>
            keine rechtswidrigen, irreführenden, jugendgefährdenden oder
            rechte Dritter verletzenden Inhalte einzustellen,
          </li>
          <li>
            keine Schadsoftware oder automatisierten Abrufe (Scraping, Bots)
            gegen die Plattform einzusetzen,
          </li>
          <li>
            keine Sicherheitslücken auszunutzen oder die Plattform oberhalb
            der im Tarif vorgesehenen Grenzen zu belasten,
          </li>
          <li>
            die notwendigen Informationen und Einwilligungen seiner Gäste
            einzuholen, bevor er deren Daten in die Plattform einstellt,
          </li>
          <li>
            Stornierungs-, Anzahlungs- und No-Show-Bedingungen gegenüber
            seinen Gästen transparent zu kommunizieren.
          </li>
        </ul>
        <p className="mt-3">
          Der Kunde stellt den Anbieter von sämtlichen Ansprüchen Dritter
          frei, die aus einer schuldhaft rechtswidrigen Nutzung der
          Plattform oder aus rechtswidrigen Inhalten des Kunden resultieren.
          Dies gilt einschließlich angemessener Kosten der Rechtsverteidigung.
        </p>
        <p className="mt-3">
          Verkauft der Kunde über die Plattform Gutscheine, ist er allein
          Aussteller und Verkäufer. Er löst sie ein und verantwortet die
          Angaben zum Verkäufer und die steuerliche Behandlung. Solange auf
          Gutscheinen noch Guthaben ist, werden die Daten des Kunden nach
          Ziffer&nbsp;18 erst gelöscht, wenn die Guthaben eingelöst oder
          ausgezahlt oder die Gutscheine abgelaufen sind.
        </p>
      </>
    ),
  },
  {
    title: "10. Vergütung, Abrechnung und Zahlungsverzug",
    body: (
      <>
        <p>
          Die Nutzung der Plattform ist kostenpflichtig nach den zum
          Zeitpunkt des Vertragsschlusses unter platzeo.de/preise
          veröffentlichten Preisen. Alle Preise sind Bruttopreise in Euro und
          enthalten die gesetzliche Umsatzsteuer, derzeit {VAT_PERCENT}&nbsp;%.
        </p>
        <p className="mt-3">
          Die Abrechnung erfolgt monatlich im Voraus. Der Rechnungsbetrag ist mit
          Zugang der Rechnung ohne Abzug zur Zahlung fällig. Die Zahlung
          erfolgt über den Zahlungsdienstleister Stripe per SEPA-Lastschrift,
          Kreditkarte oder über andere vom Anbieter freigegebene
          Zahlungsmittel.
        </p>
        <p className="mt-3">
          Die Tarife unterscheiden sich in der Zahl der Restaurants und im
          monatlichen Kontingent an Online-Reservierungen. Auf das Kontingent
          werden Reservierungen angerechnet, die Gäste selbst online
          vornehmen (Buchungsseite, Verzeichnis, eingebettetes Widget,
          WordPress-Plugin), auch Anfragen für größere Gruppen, sowie
          Reservierungen über die API und Tische, die Gästen von der
          Warteliste angeboten werden. Reservierungen, die der Kunde oder
          seine Mitarbeiter eintragen, Anmeldungen zu Veranstaltungen und
          Buchungen von Aktivitäten werden nicht angerechnet. Das Kontingent
          gilt je Kalendermonat
          (Zeitzone Europe/Berlin) für alle Restaurants des Kunden gemeinsam;
          maßgeblich ist der Zeitpunkt, zu dem die Reservierung eingeht. Wird
          eine Reservierung vor ihrem Beginn storniert, wird sie dem
          Kontingent wieder gutgeschrieben, ebenso ein angebotener Tisch, den
          der Gast nicht annimmt. Reservierungen, zu denen der Gast nicht
          erscheint, bleiben angerechnet.
        </p>
        <p className="mt-3">
          Ist das Kontingent eines Monats ausgeschöpft, werden zunächst vom
          Kunden erworbene Zusatzreservierungen verbraucht. Darüber hinaus nimmt
          die Plattform weitere Online-Reservierungen ohne Berechnung an. Gehen
          in zwei aufeinanderfolgenden Kalendermonaten mehr
          Online-Reservierungen ein, als Kontingent und Zusatzreservierungen
          abdecken, gilt ab dem folgenden Monat eine Grenze: Sind Kontingent
          und Zusatzreservierungen ausgeschöpft, nimmt die Plattform in diesem
          Monat nur noch eine begrenzte Zahl weiterer Online-Reservierungen
          ohne Berechnung an (je Monat: {GRACE_BY_PLAN}). Danach wird die
          Online-Reservierung bis zum Monatsende geschlossen, es sei denn, der
          Kunde wechselt in einen höheren Tarif oder erwirbt
          Zusatzreservierungen. Gäste sehen dann anstelle des Buchungsformulars
          den Hinweis, dass derzeit nicht online gebucht werden kann, sowie die
          Telefonnummer des Restaurants. Der Kunde kann weiterhin selbst
          Reservierungen eintragen. Die Zählung beginnt neu, sobald Kontingent
          und Zusatzreservierungen in einem Kalendermonat ausreichen oder der
          Kunde in einen höheren Tarif wechselt.
        </p>
        <p className="mt-3">
          Zusatzreservierungen können Kunden mit laufendem Abonnement in
          Paketen zu je {RESERVATION_PACK.size} Reservierungen gegen eine
          einmalige Zahlung erwerben, höchstens{" "}
          {RESERVATION_PACK.maxQuantity} Pakete je Kauf. Sie verfallen nicht
          und bleiben bei Tarifwechsel, Pausierung und Kündigung erhalten.
          Wird die Zahlung für ein Paket erstattet oder zurückgebucht,
          entfallen die damit erworbenen, noch nicht verbrauchten
          Zusatzreservierungen.
        </p>
        <p className="mt-3">
          Das Treueprogramm ist ein kostenpflichtiges Zusatzmodul, das zu
          jedem Tarif hinzugebucht und zum Ende des laufenden
          Abrechnungszeitraums abbestellt werden kann. Nach dem Ende werden
          keine neuen Karten, Stempel oder Punkte vergeben; bestehende Karten
          bleiben einsehbar, und bereits verdiente Belohnungen können noch{" "}
          {LOYALTY_REDEEM_GRACE_DAYS} Tage eingelöst werden. Die Daten des
          Treueprogramms werden dabei nicht gelöscht.
        </p>
        <p className="mt-3">
          Der Kunde kann den Tarif jederzeit wechseln. Der Wechsel in einen
          höheren Tarif wird sofort wirksam; das Entgelt für den laufenden
          Abrechnungszeitraum wird anteilig berechnet und dem Kunden vor dem
          Wechsel angezeigt. Der Wechsel in einen niedrigeren Tarif wird zum
          Beginn des nächsten Abrechnungszeitraums wirksam. Umfasst der neue
          Tarif weniger Restaurants, als der Kunde betreibt, bestimmt der
          Kunde, für welche Restaurants die Online-Reservierung bestehen
          bleibt; trifft er keine Auswahl, bleiben die am längsten
          bestehenden Restaurants online. Für die übrigen Restaurants wird
          die Online-Reservierung pausiert; ihre Daten bleiben erhalten.
        </p>
        <p className="mt-3">
          Schlägt der Einzug einer Zahlung fehl, bleibt der volle
          Leistungsumfang für {PAST_DUE_GRACE_DAYS} Tage erhalten. Der
          Anbieter weist den Kunden in dieser Zeit per E-Mail auf die offene
          Zahlung und auf den Tag hin, an dem die Online-Reservierung
          pausiert wird. Ist die Zahlung bis dahin nicht ausgeglichen, ist
          der Anbieter berechtigt, die Online-Reservierung des Kunden zu
          pausieren; der Zugang des Kunden und seine Daten bleiben
          erhalten. Die Zahlungspflicht für den laufenden Abrechnungszeitraum
          bleibt hiervon unberührt. Verzugszinsen in gesetzlicher Höhe
          (§ 288 Abs. 2 BGB) und eine Verzugspauschale nach § 288 Abs. 5 BGB
          können geltend gemacht werden.
        </p>
        <p className="mt-3">
          Wird die Online-Reservierung pausiert, weil die Testphase ohne Tarif
          geendet hat, eine Zahlung offen geblieben ist oder der Vertrag
          beendet ist, kann der Kunde noch {STAFF_ENTRY_GRACE_DAYS} Tage lang
          selbst Reservierungen eintragen, danach erst wieder mit einem
          laufenden Tarif. Bestehende Reservierungen kann er weiter
          bearbeiten.
        </p>
        <p className="mt-3">
          Eine Aufrechnung mit Forderungen des Kunden gegen den Anbieter ist
          nur mit unbestrittenen oder rechtskräftig festgestellten
          Forderungen zulässig. Ein Zurückbehaltungsrecht kann der Kunde nur
          geltend machen, wenn der Gegenanspruch aus demselben
          Vertragsverhältnis resultiert.
        </p>
      </>
    ),
  },
  {
    title: "11. Preisanpassung",
    body: (
      <>
        <p>
          Der Anbieter ist berechtigt, die Preise mit einer Ankündigungsfrist
          von mindestens acht Wochen in Textform anzupassen, um Änderungen
          der Kostenlage (z.&nbsp;B. Energie, Personal, Infrastruktur) sowie
          gesetzlicher Abgaben angemessen abzubilden. Erhöhen sich die
          Preise um mehr als 10&nbsp;% innerhalb von zwölf Monaten, hat der
          Kunde ein Sonderkündigungsrecht zum Wirksamwerden der Erhöhung.
          Dies ist in der Ankündigung gesondert hervorzuheben. Widerspricht
          der Kunde nicht innerhalb von vier Wochen nach Zugang der
          Ankündigung oder nutzt er die Plattform nach Inkrafttreten der
          Erhöhung weiter, gilt die Anpassung als genehmigt.
        </p>
      </>
    ),
  },
  {
    title: "12. Datenschutz und Auftragsverarbeitung",
    body: (
      <>
        <p>
          Die Verarbeitung personenbezogener Daten im Rahmen der Plattform
          richtet sich nach der Datenschutzerklärung unter
          {" "}
          <Link
            href="/datenschutz"
            className="text-[var(--color-primary)] underline underline-offset-2"
          >
            platzeo.de/datenschutz
          </Link>
          . Soweit der Anbieter personenbezogene Daten im Auftrag des Kunden
          (insbesondere Gäste- und Reservierungsdaten) verarbeitet, schließen
          die Parteien einen Auftragsverarbeitungsvertrag nach Art. 28 DSGVO.
          Der Kunde erhält ihn auf Anfrage an datenschutz@platzeo.de.
        </p>
        <p className="mt-3">
          Der Kunde ist für die rechtmäßige Erhebung, Verarbeitung und
          Übermittlung der durch ihn in die Plattform eingestellten
          personenbezogenen Daten allein verantwortlich.
        </p>
      </>
    ),
  },
  {
    title: "13. Vertraulichkeit",
    body: (
      <>
        <p>
          Die Parteien werden alle ihnen im Rahmen der Vertragsdurchführung
          bekannt werdenden vertraulichen Informationen der jeweils anderen
          Partei geheim halten und nur für Zwecke dieses Vertrages verwenden.
          Ausgenommen sind Informationen, die allgemein bekannt sind oder
          ohne Verschulden bekannt werden, die rechtmäßig von Dritten
          erlangt wurden oder deren Offenlegung gesetzlich oder behördlich
          vorgeschrieben ist. Die Pflicht zur Vertraulichkeit bleibt drei
          Jahre über das Vertragsende hinaus bestehen.
        </p>
      </>
    ),
  },
  {
    title: "14. Gewährleistung",
    body: (
      <>
        <p>
          Der Anbieter gewährleistet, dass die Plattform bei
          vertragsgemäßer Nutzung im Wesentlichen der Leistungsbeschreibung
          entspricht. Eine unerhebliche Minderung der Tauglichkeit bleibt
          außer Betracht.
        </p>
        <p className="mt-3">
          Für Mängel, die bereits bei Vertragsschluss vorhanden waren, ist
          die verschuldensunabhängige Haftung des Anbieters ausgeschlossen
          (§ 536a Abs. 1, 1. Alt. BGB analog). Der Kunde hat Mängel
          unverzüglich in nachvollziehbarer Form an den Anbieter zu melden.
          Der Anbieter wird Mängel innerhalb angemessener Frist beheben.
        </p>
      </>
    ),
  },
  {
    title: "15. Haftung",
    body: (
      <>
        <p>
          Der Anbieter haftet unbeschränkt für Vorsatz und grobe
          Fahrlässigkeit, bei Verletzung von Leben, Körper oder Gesundheit,
          nach dem Produkthaftungsgesetz sowie im Rahmen übernommener
          Garantien.
        </p>
        <p className="mt-3">
          Bei einfacher Fahrlässigkeit haftet der Anbieter nur bei
          Verletzung einer wesentlichen Vertragspflicht (Kardinalpflicht)
          und der Höhe nach begrenzt auf den bei Vertragsschluss typischen,
          vorhersehbaren Schaden. Wesentliche Vertragspflichten sind solche,
          deren Erfüllung die ordnungsgemäße Durchführung des Vertrages
          überhaupt erst ermöglicht und auf deren Einhaltung der Kunde
          regelmäßig vertrauen darf.
        </p>
        <p className="mt-3">
          Die Haftung für Datenverlust ist auf den typischen
          Wiederherstellungsaufwand beschränkt, der bei regelmäßiger und
          gefahrentsprechender Datensicherung durch den Kunden eingetreten
          wäre. Der Kunde ist für eine Sicherung seiner Daten durch den
          bereitgestellten Exportmechanismus verantwortlich.
        </p>
        <p className="mt-3">
          Eine weitergehende Haftung des Anbieters ist ausgeschlossen. Die
          vorstehenden Haftungsbeschränkungen gelten auch zugunsten der
          gesetzlichen Vertreter, Mitarbeiter und Erfüllungsgehilfen des
          Anbieters.
        </p>
      </>
    ),
  },
  {
    title: "16. Höhere Gewalt",
    body: (
      <p>
        Der Anbieter haftet nicht für Leistungsstörungen, die auf höhere
        Gewalt zurückzuführen sind. Als höhere Gewalt gelten insbesondere
        Naturereignisse, Krieg, Terroranschläge, Pandemien, großflächige
        Ausfälle öffentlicher Kommunikationsnetze, Stromausfälle sowie
        hoheitliche Maßnahmen. Für die Dauer der höheren Gewalt sind die
        Leistungspflichten der betroffenen Partei ausgesetzt.
      </p>
    ),
  },
  {
    title: "17. Laufzeit und Kündigung",
    body: (
      <>
        <p>
          Der Vertrag beginnt mit Vertragsschluss und läuft – sofern nichts
          anderes vereinbart ist – auf unbestimmte Zeit. Der Kunde kann ihn
          jederzeit zum Ende des laufenden Abrechnungszeitraums kündigen, in
          Textform (z.&nbsp;B. per E-Mail an hallo@platzeo.de) oder über die
          Kündigungsfunktion auf der Abrechnungsseite. Der Anbieter kann ihn
          mit einer Frist von einem Monat zum Ende des laufenden
          Abrechnungszeitraums in Textform kündigen.
        </p>
        <p className="mt-3">
          Bis zum Wirksamwerden der Kündigung steht dem Kunden der volle
          Leistungsumfang zur Verfügung; der Anbieter bestätigt das
          Vertragsende per E-Mail. Danach wird die Online-Reservierung
          pausiert. Solange die Kundendaten nach Ziffer&nbsp;18 nicht
          gelöscht sind, kann der Kunde jederzeit erneut einen Tarif buchen;
          dieser gilt sofort, und nicht verbrauchte Zusatzreservierungen
          bleiben erhalten.
        </p>
        <p className="mt-3">
          Das Recht zur außerordentlichen Kündigung aus wichtigem Grund
          bleibt unberührt. Ein wichtiger Grund liegt für den Anbieter
          insbesondere vor, wenn der Kunde trotz Mahnung mit zwei aufeinander
          folgenden Zahlungen in Verzug ist oder wiederholt erheblich gegen
          seine Pflichten aus Ziffer&nbsp;9 verstößt.
        </p>
      </>
    ),
  },
  {
    title: "18. Folgen der Vertragsbeendigung",
    body: (
      <>
        <p>
          Nach Vertragsende bleiben die Kundendaten gespeichert, bis der
          Kunde ihre Löschung verlangt. Bis dahin kann sich der Kunde
          weiterhin anmelden, seine Kundendaten einsehen und jederzeit erneut
          einen Tarif buchen (Ziffer&nbsp;17). Verlangt der Kunde in Textform
          die Löschung, werden die Kundendaten innerhalb von 30 Tagen aus den
          produktiven Systemen gelöscht. Aus Backups werden die Daten im
          Rahmen der üblichen Backup-Rotation entfernt. Gesetzliche
          Aufbewahrungspflichten bleiben unberührt.
        </p>
      </>
    ),
  },
  {
    title: "19. Änderungen dieser AGB",
    body: (
      <>
        <p>
          Der Anbieter ist berechtigt, diese AGB mit Wirkung für die Zukunft
          zu ändern, soweit dies zur Anpassung an geänderte rechtliche oder
          technische Rahmenbedingungen oder zur Fortentwicklung der
          Plattform erforderlich ist und die Änderungen den Kunden nicht
          unangemessen benachteiligen. Änderungen werden dem Kunden
          mindestens sechs Wochen vor Inkrafttreten in Textform angekündigt.
        </p>
        <p className="mt-3">
          Widerspricht der Kunde nicht innerhalb von vier Wochen nach Zugang
          der Änderungsmitteilung, gelten die Änderungen als angenommen.
          Auf diese Folge wird der Anbieter in der Änderungsmitteilung
          gesondert hinweisen. Im Falle eines Widerspruchs sind beide
          Parteien berechtigt, den Vertrag zum Wirksamwerden der Änderung zu
          kündigen.
        </p>
      </>
    ),
  },
  {
    title: "20. Schlussbestimmungen",
    body: (
      <>
        <p>
          Es gilt das Recht der Bundesrepublik Deutschland unter Ausschluss
          des UN-Kaufrechts. Ausschließlicher Gerichtsstand für alle
          Streitigkeiten aus oder im Zusammenhang mit diesem Vertrag ist,
          sofern der Kunde Kaufmann, juristische Person des öffentlichen
          Rechts oder öffentlich-rechtliches Sondervermögen ist, Hildesheim.
          Der Anbieter ist berechtigt, auch am allgemeinen Gerichtsstand des
          Kunden zu klagen.
        </p>
        <p className="mt-3">
          Änderungen und Ergänzungen dieses Vertrages bedürfen der Textform.
          Dies gilt auch für eine Aufhebung dieses Formerfordernisses.
        </p>
        <p className="mt-3">
          Sollten einzelne Bestimmungen dieser AGB ganz oder teilweise
          unwirksam sein oder werden, berührt dies die Wirksamkeit der
          übrigen Bestimmungen nicht. Anstelle der unwirksamen Bestimmung
          gilt diejenige gesetzlich zulässige Regelung als vereinbart, die
          dem wirtschaftlichen Zweck der unwirksamen Bestimmung am nächsten
          kommt. Entsprechendes gilt für Regelungslücken.
        </p>
        <p className="mt-3">
          Der Anbieter ist nicht bereit und nicht verpflichtet, an
          Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle
          teilzunehmen; das Angebot richtet sich ausschließlich an
          Unternehmer.
        </p>
        <p className="mt-3 text-[0.9375rem]">
          Stand: {LEGAL_TEXTS_DATE_LABEL}
        </p>
      </>
    ),
  },
];

export default function AgbPage() {
  return (
    <MarketingPageShell>
      <PageHeader
        // Soft hyphen: the long word may break on a phone instead of
        // pushing the page wider than the screen (finding TT-018).
        title={"Allgemeine Geschäfts\u00adbedingungen"}
        subtitle="Die Spielregeln für die Nutzung der platzeo.de Plattform."
      />
      <LegalSections sections={sections} />
    </MarketingPageShell>
  );
}
