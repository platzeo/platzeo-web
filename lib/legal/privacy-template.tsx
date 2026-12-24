/**
 * DRAFT, NOT APPROVED. The privacy notice Platzeo generates for a
 * restaurant's booking page (M-015), shown at <slug>.platzeo.de/datenschutz
 * for a restaurant without a privacy link of its own. It is switched off
 * (lib/legal/links.ts, `privacyTemplateEnabled`) until the owner has
 * approved this wording; .full-pass/reports/privacy-template-draft.md holds
 * the same text for that review. Change the two together.
 *
 * The restaurant is the controller; Platzeo processes on its behalf. Every
 * statement about what is stored and for how long describes what the code
 * does: the periods come from the constants the code enforces.
 */
import type { NewsletterKind, TrackingKind } from "@/lib/integrations/services";
import type { ReactNode } from "react";
import { GUEST_RETENTION_MONTHS } from "@/lib/guests/retention-period";
import { AUDIT_GUEST_MONTHS, WEBHOOK_LOG_DAYS } from "@/components/marketing/privacy-facts";
import { BOOKING_EVENTS_RETENTION_MONTHS } from "@/lib/analytics/booking-events-retention";
import { LEGAL_FORMS, type ImpressumData, type LegalForm } from "./impressum";

/**
 * The date shown as "Stand" under the notice. Set it when the owner
 * approves the text; until then no date is shown.
 */
export const PRIVACY_TEMPLATE_STAND: string | null = null;

export type PrivacyTemplateContext = {
  restaurantName: string;
  /** Where the booking page is, "alte-muehle.platzeo.de" or the restaurant's own name. */
  host: string;
  /** The facts of the restaurant's Impressum: it is the controller. */
  imprint: ImpressumData;
  /** Which offers the restaurant has, so that only those are described. */
  offers: {
    events: boolean;
    activities: boolean;
    loyalty: boolean;
    newsletter: boolean;
  };
  /** The connected services that get data of guests, each with its sentence below. */
  services: { newsletter: NewsletterKind | null; statistics: TrackingKind[] };
  /** Platzeo's own privacy policy, for the parts Platzeo is responsible for. */
  platzeoPrivacyUrl: string;
};

const NEWSLETTER_SENTENCES: Record<NewsletterKind, { de: string; en: string }> = {
  brevo: {
    de: "Ihre E-Mail-Adresse und Ihr Name gehen dafür an Brevo (Sendinblue SAS, Frankreich). Sie sind erst angemeldet, wenn Sie den Link in der E-Mail von dort bestätigt haben.",
    en: "Your email address and your name go to Brevo (Sendinblue SAS, France) for this. You are subscribed only once you have confirmed the link in the email from there.",
  },
  mailchimp: {
    de: "Ihre E-Mail-Adresse und Ihr Name gehen dafür an Mailchimp (Intuit Inc., USA). Sie sind erst angemeldet, wenn Sie den Link in der E-Mail von dort bestätigt haben.",
    en: "Your email address and your name go to Mailchimp (Intuit Inc., USA) for this. You are subscribed only once you have confirmed the link in the email from there.",
  },
  cleverreach: {
    de: "Ihre E-Mail-Adresse und Ihr Name gehen dafür an CleverReach (CleverReach GmbH & Co. KG, Deutschland). Sie sind erst angemeldet, wenn Sie den Link in der E-Mail von dort bestätigt haben.",
    en: "Your email address and your name go to CleverReach (CleverReach GmbH & Co. KG, Germany) for this. You are subscribed only once you have confirmed the link in the email from there.",
  },
};

const STATISTICS_SENTENCES: Record<TrackingKind, { de: string; en: string }> = {
  ga4: {
    de: "Google Analytics (Google Ireland Limited, Irland) setzt dafür Cookies mit einer zufälligen Kennung und verarbeitet die Daten auch in den USA.",
    en: "Google Analytics (Google Ireland Limited, Ireland) sets cookies with a random id for this and processes the data in the USA as well.",
  },
  matomo: {
    de: "Matomo betreibt das Restaurant selbst oder über einen Dienstleister, ohne Cookies auf dieser Seite.",
    en: "The restaurant runs Matomo itself or through a provider, without cookies on this page.",
  },
  meta: {
    de: "Meta (Meta Platforms Ireland Limited, Irland) misst damit, ob Anzeigen bei Facebook und Instagram zu Reservierungen führen, kann den Besuch Ihrem Konto dort zuordnen und verarbeitet die Daten auch in den USA.",
    en: "Meta (Meta Platforms Ireland Limited, Ireland) uses this to measure whether ads on Facebook and Instagram lead to reservations, can link the visit to your account there and processes the data in the USA as well.",
  },
};

export type PrivacySection = { title: string; body: ReactNode };

const LINK = "text-[var(--color-primary)] underline underline-offset-2 [overflow-wrap:anywhere]";
const LIST = "mt-3 list-disc space-y-1 pl-6";

function Controller({ imprint, lang }: { imprint: ImpressumData; lang: "de" | "en" }) {
  const form = imprint.legalForm ? LEGAL_FORMS[imprint.legalForm as LegalForm] : undefined;
  return (
    <p className="mt-3">
      {imprint.legalName}
      {form && !form.person && imprint.representative && (
        <>
          <br />
          {lang === "de" ? "vertreten durch " : "represented by "}
          {imprint.representative}
        </>
      )}
      <br />
      {imprint.street}
      <br />
      {imprint.postalCode} {imprint.city}
      {imprint.country && (
        <>
          <br />
          {imprint.country}
        </>
      )}
      <br />
      <br />
      {lang === "de" ? "Telefon: " : "Phone: "}
      {imprint.phone}
      <br />
      {lang === "de" ? "E-Mail: " : "Email: "}
      <a href={`mailto:${imprint.email}`} className={LINK}>
        {imprint.email}
      </a>
    </p>
  );
}

/** The notice in German. */
function sectionsDe(c: PrivacyTemplateContext): PrivacySection[] {
  const n = c.restaurantName;
  const sections: PrivacySection[] = [
    {
      title: "Verantwortlicher",
      body: (
        <>
          <p>
            Diese Hinweise gelten für die Buchungsseite von {n} unter {c.host} und für das
            Buchungsformular, das {n} auf seiner eigenen Website einbindet. Verantwortlich für die
            Verarbeitung Ihrer Daten im Sinne der Datenschutz-Grundverordnung (DSGVO) ist:
          </p>
          <Controller imprint={c.imprint} lang="de" />
          <p className="mt-3">Für alle Fragen zu Ihren Daten wenden Sie sich bitte an diese Adresse.</p>
        </>
      ),
    },
    {
      title: "Platzeo als Auftragsverarbeiter",
      body: (
        <>
          <p>
            Die Buchungsseite und die Formulare stellt Platzeo bereit, ein Dienst der Rath &amp; Blume GbR,
            Weingärten 22, 31134 Hildesheim. Platzeo verarbeitet Ihre Angaben im Auftrag von {n} auf
            Grundlage eines Vertrags zur Auftragsverarbeitung nach Art. 28 DSGVO und nur nach dessen Weisung.
          </p>
          <p className="mt-3">
            Legen Sie bei Platzeo ein Gäste-Konto an, ist dafür Platzeo selbst verantwortlich. Es gilt dann die{" "}
            <a href={c.platzeoPrivacyUrl} className={LINK} target="_blank" rel="noopener noreferrer">
              Datenschutzerklärung von Platzeo
            </a>
            .
          </p>
        </>
      ),
    },
    {
      title: "Reservierung",
      body: (
        <>
          <p>Wenn Sie einen Tisch reservieren, verarbeiten wir:</p>
          <ul className={LIST}>
            <li>Vor- und Nachname und E-Mail-Adresse</li>
            <li>Telefonnummer, wenn das Formular danach fragt</li>
            <li>Datum, Uhrzeit und Personenzahl</li>
            <li>
              freiwillig: Anlass, Anmerkungen (zum Beispiel Wünsche zum Tisch oder Hinweise auf Allergien) und
              Antworten auf Zusatzfragen, die {n} stellt
            </li>
            <li>die Sprache, in der Sie gebucht haben</li>
          </ul>
          <p className="mt-3">
            Zweck ist die Durchführung Ihrer Reservierung. Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO.
            Angaben zu Allergien oder Unverträglichkeiten sind Gesundheitsdaten; wir verarbeiten sie nur, weil
            Sie sie freiwillig angeben, auf Grundlage Ihrer ausdrücklichen Einwilligung (Art. 9 Abs. 2 lit. a
            DSGVO), die Sie jederzeit widerrufen können.
          </p>
          <p className="mt-3">
            Sie erhalten zu Ihrer Reservierung E-Mails: die Bestätigung oder die Nachricht, dass {n} Ihre Anfrage
            prüft, falls verlangt die Bitte, Ihre E-Mail-Adresse zu bestätigen, Nachrichten zu Änderungen und
            Stornierungen sowie eine Erinnerung am Vortag. Die E-Mails enthalten einen persönlichen Link, über den
            Sie die Reservierung ohne Anmeldung ansehen und stornieren können. Ihre IP-Adresse wird mit der
            Reservierung nicht gespeichert.
          </p>
        </>
      ),
    },
  ];

  if (c.offers.events) {
    sections.push({
      title: "Anmeldung zu Veranstaltungen",
      body: (
        <p>
          Wenn Sie sich zu einer Veranstaltung von {n} anmelden, verarbeiten wir Ihren Namen, Ihre
          E-Mail-Adresse, Ihre Telefonnummer, die Personenzahl, Ihre Anmerkungen und die Veranstaltung, zu der
          Sie sich angemeldet haben. Zweck ist die Durchführung Ihrer Anmeldung, Rechtsgrundlage Art. 6 Abs. 1
          lit. b DSGVO. Sie erhalten dazu E-Mails mit einem persönlichen Link zum Stornieren.
        </p>
      ),
    });
  }

  if (c.offers.activities) {
    sections.push({
      title: "Buchung von Aktivitäten",
      body: (
        <p>
          Wenn Sie bei {n} eine Aktivität buchen (zum Beispiel eine Bahn oder einen Raum), verarbeiten wir Ihren
          Namen, Ihre E-Mail-Adresse, Ihre Telefonnummer, Termin, Dauer, Personenzahl, gegebenenfalls den Preis
          und Ihre Anmerkungen. Zweck ist die Durchführung Ihrer Buchung, Rechtsgrundlage Art. 6 Abs. 1 lit. b
          DSGVO. Sie erhalten dazu E-Mails mit einem persönlichen Link zur Buchung.
        </p>
      ),
    });
  }

  sections.push({
    title: "Gästeprofil",
    body: (
      <p>
        Zu Ihren Reservierungen und Buchungen legt {n} ein Gästeprofil an: Name, E-Mail-Adresse,
        Telefonnummer, Ihre Reservierungen und Buchungen, interne Notizen des Teams und die Zahl der
        Reservierungen, zu denen Sie nicht erschienen sind. Das Profil dient dazu, Sie bei weiteren Besuchen
        wiederzuerkennen und Reservierungen zu planen. Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO und das
        berechtigte Interesse von {n} an einer geordneten Gästeverwaltung (Art. 6 Abs. 1 lit. f DSGVO).
      </p>
    ),
  });

  if (c.offers.loyalty) {
    sections.push({
      title: "Treuekarte",
      body: (
        <>
          <p>
            Wenn Sie sich für die Treuekarte von {n} anmelden, verarbeiten wir Ihren Vor- und Nachnamen, Ihre
            E-Mail-Adresse, freiwillig Ihre Telefonnummer, die Kartennummer, Ihre Stempel oder Punkte, jede
            Gutschrift und Einlösung mit Zeitpunkt sowie interne Vermerke des Teams. Wir speichern, wann Sie der
            Teilnahme zugestimmt haben und welchen Text Sie dabei gesehen haben. Die Teilnahme ist freiwillig;
            Rechtsgrundlage ist Ihre Einwilligung (Art. 6 Abs. 1 lit. a DSGVO) und die Durchführung der
            Teilnahme (Art. 6 Abs. 1 lit. b DSGVO).
          </p>
          <p className="mt-3">
            Ihre Karte erhalten Sie per E-Mail mit einem persönlichen Link. Wer diesen Link kennt, sieht Ihren
            Namen, die Kartennummer und Ihren Stand; geben Sie ihn daher nicht weiter. Fügen Sie die Karte zu
            Apple Wallet oder Google Wallet hinzu, gelten zusätzlich die Hinweise zu Wallet-Pässen in der
            Datenschutzerklärung von Platzeo: Daten gehen an Google erst, wenn Sie „Zu Google Wallet hinzufügen“
            wählen, und Apple und Google verarbeiten sie auch außerhalb der EU, insbesondere in den USA.
          </p>
        </>
      ),
    });
  }

  if (c.offers.newsletter) {
    sections.push({
      title: "Newsletter",
      body: (
        <p>
          Im Reservierungsformular können Sie ankreuzen, dass Sie den Newsletter von {n} erhalten möchten. Nur
          dann speichern wir Ihre Einwilligung, mit Zeitpunkt und dem Text, den Sie gesehen haben.
          Rechtsgrundlage ist Ihre Einwilligung (Art. 6 Abs. 1 lit. a DSGVO). Den Newsletter versendet {n}{" "}
          selbst, nicht über Platzeo. {c.services.newsletter && <>{NEWSLETTER_SENTENCES[c.services.newsletter].de} </>}Sie können die Einwilligung jederzeit mit Wirkung für die Zukunft
          widerrufen: mit einer Nachricht an {n} oder, wenn Sie ein Gäste-Konto bei Platzeo haben, dort unter
          „Newsletter“.
        </p>
      ),
    });
  }

  if (c.services.statistics.length > 0) {
    sections.push({
      title: "Statistikdienste",
      body: (
        <p>
          Wenn Sie auf der Buchungsseite zustimmen, misst {n}, wie sie genutzt wird: dass die Seite geöffnet, eine
          Uhrzeit gewählt und reserviert wurde, mit Personenzahl und Status. Der Dienst erhält dabei auch Ihre
          IP-Adresse, Ihren Browser und die Website, von der Sie kommen, aber weder Namen noch Kontaktdaten.{" "}
          {c.services.statistics.map((s) => `${STATISTICS_SENTENCES[s].de} `)}
          Rechtsgrundlage ist Ihre Einwilligung (Art. 6 Abs. 1 lit. a DSGVO, § 25 Abs. 1 TDDDG). Ohne sie wird dort
          nichts gemessen. Ihre Antwort können Sie jederzeit unten auf der Buchungsseite unter „Statistik“ ändern; sie
          bleibt ein Jahr in Ihrem Browser gespeichert.
        </p>
      ),
    });
  }

  sections.push(
    {
      title: "Technisch notwendige Daten und Nutzungsstatistik",
      body: (
        <>
          <p>
            Beim Aufruf der Buchungsseite verarbeitet Platzeo die technisch notwendigen Daten Ihres Browsers
            (IP-Adresse, Zeitpunkt, aufgerufene Adresse, Browser) in Server-Protokollen. Um Missbrauch
            abzuwehren, zählt Platzeo, wie oft ein Formular in kurzer Zeit abgeschickt wird; diese Zähler werden
            spätestens am folgenden Tag gelöscht. Die Fristen der Server-Protokolle stehen in der
            Datenschutzerklärung von Platzeo.
          </p>
          <p className="mt-3">
            Für {n} wird erfasst, wie das Buchungsformular genutzt wird: Aufruf, gewählte Personenzahl, Datum
            und Uhrzeit, Wechsel zwischen den Schritten, Absenden und Ergebnis, dazu eine zufällige
            Sitzungskennung, die verweisende Seite und der Browser. Name, Kontaktdaten und IP-Adresse gehören
            nicht dazu, und die Angaben werden nicht mit Ihrer Reservierung verknüpft. Sie werden nach{" "}
            {BOOKING_EVENTS_RETENTION_MONTHS} Monaten gelöscht.
          </p>
          <p className="mt-3">
            {c.services.statistics.includes("ga4")
              ? "Ohne Ihre Zustimmung setzt die Buchungsseite keine Cookies."
              : "Cookies setzt die Buchungsseite nicht."}{" "}
            Im Speicher Ihres Browsers für diesen Tab liegen die
            Sitzungskennung und ein Entwurf Ihrer Eingaben, damit beim Neuladen nichts verloren geht; beides
            verlässt Ihren Browser nicht und verfällt, wenn Sie den Tab schließen. Rechtsgrundlage ist das
            berechtigte Interesse von {n} an einem sicheren und funktionierenden Buchungsformular (Art. 6 Abs. 1
            lit. f DSGVO) sowie § 25 Abs. 2 Nr. 2 TDDDG.
          </p>
        </>
      ),
    },
    {
      title: "Empfänger",
      body: (
        <>
          <p>
            Ihre Angaben erhalten {n} und sein Team. Platzeo verarbeitet sie als Auftragsverarbeiter und setzt
            dafür Unterauftragnehmer ein: einen Hosting-Dienstleister mit Rechenzentrum in Deutschland und einen
            E-Mail-Versanddienstleister in der EU. Apple und Google erhalten Daten nur in den oben genannten
            Fällen der Treuekarte. Nutzt das Team Push-Benachrichtigungen der Platzeo-App, laufen diese über
            Firebase Cloud Messaging von Google, auch außerhalb der EU; sie nennen Ihren Namen nur abgekürzt,
            dazu Datum, Uhrzeit und Personenzahl.
          </p>
          <p className="mt-3">
            Hat {n} eigene Systeme oder Anwendungen an Platzeo angebunden, zum Beispiel ein Kassensystem oder
            einen KI-Assistenten, erhalten diese Daten zu Ihren Reservierungen und Buchungen, zu Ihrem
            Gästeprofil und gegebenenfalls zu Ihrer Treuekarte. Eine Weitergabe an andere Dritte findet nicht
            statt, außer wenn eine gesetzliche Pflicht dazu besteht.
          </p>
        </>
      ),
    },
    {
      title: "Speicherdauer",
      body: (
        <>
          <p>
            Ihre Angaben werden {GUEST_RETENTION_MONTHS} Monate nach Ihrem letzten Besuch oder Ihrer letzten
            Reservierung, Buchung oder Anmeldung bei {n} automatisch anonymisiert: Name, E-Mail-Adresse,
            Telefonnummer und Notizen werden entfernt, die Reservierung selbst bleibt ohne Bezug zu Ihnen für die
            Statistik erhalten. Als Besuch zählt auch, wenn Sie eine Treuekarte erhalten haben oder auf ihr
            Stempel oder Punkte gesammelt oder eingelöst haben; eine Treuekarte, die {GUEST_RETENTION_MONTHS}{" "}
            Monate lang nicht genutzt wurde, verhindert die Anonymisierung nicht. Ausgenommen sind Gäste, deren
            Profil mit einem Gäste-Konto bei Platzeo verbunden ist, solange die Verbindung besteht. Anmeldungen zu
            Veranstaltungen ohne Gästeprofil werden {GUEST_RETENTION_MONTHS} Monate nach der Veranstaltung
            geleert.
          </p>
          <p className="mt-3">
            Das Aktivitätsprotokoll des Teams nennt Gäste nur abgekürzt (zum Beispiel „A. Müller“) und wird nach{" "}
            {AUDIT_GUEST_MONTHS} Monaten gelöscht. Was an angebundene Systeme gesendet wurde, wird {WEBHOOK_LOG_DAYS}{" "}
            Tage lang protokolliert. Auf Ihren Wunsch löscht {n} Ihre Daten früher, soweit keine gesetzliche
            Aufbewahrungspflicht entgegensteht.
          </p>
        </>
      ),
    },
    {
      title: "Ihre Rechte",
      body: (
        <>
          <p>Sie haben das Recht auf</p>
          <ul className={LIST}>
            <li>Auskunft über Ihre Daten (Art. 15 DSGVO)</li>
            <li>Berichtigung (Art. 16 DSGVO)</li>
            <li>Löschung (Art. 17 DSGVO)</li>
            <li>Einschränkung der Verarbeitung (Art. 18 DSGVO)</li>
            <li>Datenübertragbarkeit (Art. 20 DSGVO)</li>
            <li>Widerspruch gegen eine Verarbeitung auf Grundlage berechtigter Interessen (Art. 21 DSGVO)</li>
            <li>Widerruf einer Einwilligung mit Wirkung für die Zukunft (Art. 7 Abs. 3 DSGVO)</li>
          </ul>
          <p className="mt-3">
            Wenden Sie sich dafür an {n} (Kontakt oben). Sie können sich außerdem bei einer
            Datenschutz-Aufsichtsbehörde beschweren, insbesondere in dem Bundesland, in dem Sie wohnen oder in dem{" "}
            {n} seinen Sitz hat.
          </p>
        </>
      ),
    },
    {
      title: "Pflichtangaben und automatisierte Entscheidungen",
      body: (
        <p>
          Sie sind nicht verpflichtet, uns Daten zu geben. Ohne Name und E-Mail-Adresse (und die Telefonnummer,
          wenn das Formular danach fragt) können wir Ihre Reservierung oder Buchung aber nicht entgegennehmen.
          Eine automatisierte Entscheidungsfindung einschließlich Profiling nach Art. 22 DSGVO findet nicht
          statt.
        </p>
      ),
    },
  );
  return sections;
}

/** The notice in English. */
function sectionsEn(c: PrivacyTemplateContext): PrivacySection[] {
  const n = c.restaurantName;
  const sections: PrivacySection[] = [
    {
      title: "Controller",
      body: (
        <>
          <p>
            This notice applies to the booking page of {n} at {c.host} and to the booking form {n}{" "}
            embeds on its own website. The controller of your data within the meaning of the General Data
            Protection Regulation (GDPR) is:
          </p>
          <Controller imprint={c.imprint} lang="en" />
          <p className="mt-3">Please send any question about your data to this address.</p>
        </>
      ),
    },
    {
      title: "Platzeo as processor",
      body: (
        <>
          <p>
            The booking page and the forms are provided by Platzeo, a service of Rath &amp; Blume GbR,
            Weingärten 22, 31134 Hildesheim, Germany. Platzeo processes your details on behalf of {n} under a
            data processing agreement pursuant to Art. 28 GDPR and only on its instructions.
          </p>
          <p className="mt-3">
            If you create a guest account with Platzeo, Platzeo itself is responsible for it, and{" "}
            <a href={c.platzeoPrivacyUrl} className={LINK} target="_blank" rel="noopener noreferrer">
              Platzeo&apos;s privacy policy (in German)
            </a>{" "}
            applies.
          </p>
        </>
      ),
    },
    {
      title: "Reservations",
      body: (
        <>
          <p>When you reserve a table, we process:</p>
          <ul className={LIST}>
            <li>your first and last name and email address</li>
            <li>your phone number, if the form asks for it</li>
            <li>date, time and number of guests</li>
            <li>
              optional: occasion, notes (for example wishes about the table or allergies) and answers to extra
              questions {n} asks
            </li>
            <li>the language you booked in</li>
          </ul>
          <p className="mt-3">
            The purpose is to carry out your reservation; the legal basis is Art. 6(1)(b) GDPR. Information on
            allergies or intolerances is health data; we process it only because you give it voluntarily, based
            on your explicit consent (Art. 9(2)(a) GDPR), which you can withdraw at any time.
          </p>
          <p className="mt-3">
            You receive emails about your reservation: the confirmation or the message that {n} is reviewing your
            request, if required a request to confirm your email address, messages about changes and
            cancellations, and a reminder the day before. The emails contain a personal link to view and cancel
            the reservation without signing in. Your IP address is not stored with the reservation.
          </p>
        </>
      ),
    },
  ];

  if (c.offers.events) {
    sections.push({
      title: "Event sign-ups",
      body: (
        <p>
          When you sign up for an event of {n}, we process your name, email address, phone number, number of
          guests, your notes and the event you signed up for. The purpose is to carry out your sign-up; the legal
          basis is Art. 6(1)(b) GDPR. You receive emails about it with a personal link to cancel.
        </p>
      ),
    });
  }

  if (c.offers.activities) {
    sections.push({
      title: "Activity bookings",
      body: (
        <p>
          When you book an activity at {n} (for example a lane or a room), we process your name, email address,
          phone number, the time, duration, number of guests, the price where there is one, and your notes. The
          purpose is to carry out your booking; the legal basis is Art. 6(1)(b) GDPR. You receive emails about
          it with a personal link to the booking.
        </p>
      ),
    });
  }

  sections.push({
    title: "Guest profile",
    body: (
      <p>
        For your reservations and bookings {n} keeps a guest profile: name, email address, phone number, your
        reservations and bookings, internal notes of the team and the number of reservations you did not turn
        up for. The profile serves to recognise you on later visits and to plan reservations. The legal basis is
        Art. 6(1)(b) GDPR and the legitimate interest of {n} in an orderly guest management (Art. 6(1)(f) GDPR).
      </p>
    ),
  });

  if (c.offers.loyalty) {
    sections.push({
      title: "Loyalty card",
      body: (
        <>
          <p>
            When you sign up for the loyalty card of {n}, we process your first and last name, your email
            address, optionally your phone number, the card number, your stamps or points, every credit and
            redemption with its time, and internal remarks of the team. We store when you agreed to take part and
            the text you were shown. Taking part is voluntary; the legal basis is your consent (Art. 6(1)(a)
            GDPR) and carrying out your participation (Art. 6(1)(b) GDPR).
          </p>
          <p className="mt-3">
            You receive your card by email with a personal link. Anyone who knows the link sees your name, the
            card number and your balance, so please do not pass it on. If you add the card to Apple Wallet or
            Google Wallet, the section on wallet passes in Platzeo&apos;s privacy policy applies as well: data goes
            to Google only when you choose &ldquo;Add to Google Wallet&rdquo;, and Apple and Google also process it
            outside the EU, in particular in the USA.
          </p>
        </>
      ),
    });
  }

  if (c.offers.newsletter) {
    sections.push({
      title: "Newsletter",
      body: (
        <p>
          In the reservation form you can tick that you would like to receive the newsletter of {n}. Only then do
          we store your consent, with its time and the text you were shown. The legal basis is your consent
          (Art. 6(1)(a) GDPR). {n} sends the newsletter itself, not through Platzeo.{" "}
          {c.services.newsletter && <>{NEWSLETTER_SENTENCES[c.services.newsletter].en} </>}You can withdraw your consent
          at any time with effect for the future: with a message to {n} or, if you have a guest account with
          Platzeo, under &ldquo;Newsletter&rdquo; there.
        </p>
      ),
    });
  }

  if (c.services.statistics.length > 0) {
    sections.push({
      title: "Statistics services",
      body: (
        <p>
          If you agree on the booking page, {n} measures how it is used: that the page was opened, that a time was
          chosen and that a reservation was made, with the number of guests and its status. The service also receives
          your IP address, your browser and the website you came from, but no name and no contact details.{" "}
          {c.services.statistics.map((s) => `${STATISTICS_SENTENCES[s].en} `)}
          The legal basis is your consent (Art. 6(1)(a) GDPR, § 25(1) TDDDG). Without it nothing is sent there. You
          can change your answer at any time under &ldquo;Statistics&rdquo; at the bottom of the booking page; it is
          kept in your browser for a year.
        </p>
      ),
    });
  }

  sections.push(
    {
      title: "Technical data and usage statistics",
      body: (
        <>
          <p>
            When you open the booking page, Platzeo processes the technically necessary data of your browser (IP
            address, time, address opened, browser) in server logs. To prevent abuse, Platzeo counts how often a
            form is sent within a short time; these counters are deleted by the following day at the latest. The
            periods of the server logs are given in Platzeo&apos;s privacy policy.
          </p>
          <p className="mt-3">
            For {n} it is recorded how the booking form is used: opening it, the chosen number of guests, date
            and time, moving between the steps, sending and the result, together with a random session id, the
            referring page and the browser. Name, contact details and IP address are not part of it, and none of
            it is linked to your reservation. It is deleted after {BOOKING_EVENTS_RETENTION_MONTHS} months.
          </p>
          <p className="mt-3">
            {c.services.statistics.includes("ga4")
              ? "Without your consent the booking page sets no cookies."
              : "The booking page sets no cookies."}{" "}
            Your browser&apos;s storage for this tab holds the session id and a
            draft of your entries, so that nothing is lost when the page reloads; neither leaves your browser,
            and both expire when you close the tab. The legal basis is the legitimate interest of {n} in a secure
            and working booking form (Art. 6(1)(f) GDPR) and § 25(2) no. 2 TDDDG.
          </p>
        </>
      ),
    },
    {
      title: "Recipients",
      body: (
        <>
          <p>
            Your details go to {n} and its team. Platzeo processes them as processor and uses subprocessors for
            this: a hosting provider with a data centre in Germany and an email delivery provider in the EU.
            Apple and Google receive data only in the loyalty card cases named above. If the team uses push
            notifications of the Platzeo app, they go through Google&apos;s Firebase Cloud Messaging, also outside
            the EU; they name you only in short form, with date, time and number of guests.
          </p>
          <p className="mt-3">
            If {n} has connected its own systems or applications to Platzeo, for example a till system or an AI
            assistant, these receive data about your reservations and bookings, your guest profile and, where
            there is one, your loyalty card. Your data is not passed to any other third party unless the law
            requires it.
          </p>
        </>
      ),
    },
    {
      title: "How long data is kept",
      body: (
        <>
          <p>
            Your details are anonymised automatically {GUEST_RETENTION_MONTHS} months after your last visit,
            reservation, booking or sign-up at {n}: name, email address, phone number and notes are removed, and
            the reservation itself stays for the statistics without any link to you. Receiving a loyalty card and
            collecting or redeeming stamps or points on it count as a visit; a loyalty card not used for{" "}
            {GUEST_RETENTION_MONTHS} months does not prevent the anonymisation. Excepted are guests whose profile is
            linked to a Platzeo guest account, as long as the link exists. Event sign-ups without a guest profile are emptied {GUEST_RETENTION_MONTHS} months
            after the event.
          </p>
          <p className="mt-3">
            The team&apos;s activity log names guests only in short form (for example &ldquo;A. Müller&rdquo;) and is
            deleted after {AUDIT_GUEST_MONTHS} months. What was sent to connected systems is logged for{" "}
            {WEBHOOK_LOG_DAYS} days. At your request {n} deletes your data earlier, unless a legal retention duty
            stands against it.
          </p>
        </>
      ),
    },
    {
      title: "Your rights",
      body: (
        <>
          <p>You have the right to</p>
          <ul className={LIST}>
            <li>access your data (Art. 15 GDPR)</li>
            <li>rectification (Art. 16 GDPR)</li>
            <li>erasure (Art. 17 GDPR)</li>
            <li>restriction of processing (Art. 18 GDPR)</li>
            <li>data portability (Art. 20 GDPR)</li>
            <li>object to processing based on legitimate interests (Art. 21 GDPR)</li>
            <li>withdraw a consent with effect for the future (Art. 7(3) GDPR)</li>
          </ul>
          <p className="mt-3">
            Please contact {n} for this (contact above). You can also complain to a data protection supervisory
            authority, in particular in the state where you live or where {n} has its seat.
          </p>
        </>
      ),
    },
    {
      title: "Required details and automated decisions",
      body: (
        <p>
          You are not obliged to give us any data. Without your name and email address (and your phone number,
          if the form asks for it) we cannot take your reservation or booking. There is no automated
          decision-making, including profiling, within the meaning of Art. 22 GDPR.
        </p>
      ),
    },
  );
  return sections;
}

export function privacySections(lang: "de" | "en", context: PrivacyTemplateContext): PrivacySection[] {
  return lang === "en" ? sectionsEn(context) : sectionsDe(context);
}
