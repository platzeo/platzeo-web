// No `dotenv/config` here on purpose: `.env` holds the production database
// tunnel, the real SMTP account and the live Stripe key. This script takes
// DATABASE_URL from its environment only, and only a local one (see main()).
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import * as schema from "./schema";
import { LOCAL_DB_NAMES, LOCAL_DB_PORT, checkLocalDatabaseUrl } from "./seed/guard";
import {
  LOYALTY_REDEEM_GRACE_DAYS,
  PAST_DUE_GRACE_DAYS,
  PLANS,
  PLAN_LIST,
  PRIORITY_SUPPORT_PLAN,
  QUOTA_WARNING_SHARE,
  RESERVATION_PACK,
  STAFF_ENTRY_GRACE_DAYS,
  SUPPORT_REPLY_PRIORITY,
  SUPPORT_REPLY_STANDARD,
  TRIAL_DAYS,
  TRIAL_REMINDER_DAYS,
  VAT_INCLUDED_SHORT,
  VAT_PERCENT,
} from "../billing/plans";
// Relative import of a module without imports of its own, like the plans.
import { GUEST_RETENTION_MONTHS } from "../guests/retention-period";
// The same: the payloads of the webhook article are built by the functions
// that build real deliveries, so the article cannot show a field that is
// never sent.
import {
  WEBHOOK_FIELDS,
  WEBHOOK_PAYLOAD_VERSION,
  sampleWebhookData,
  webhookEnvelope,
} from "../webhook-payloads";

/** "- `name` – meaning" per field, for the webhook article. */
function fieldList(fields: Record<string, string>): string {
  return Object.entries(fields)
    .map(([name, meaning]) => `- \`${name}\` – ${meaning}`)
    .join("\n");
}
import {
  FOUNDING_PARTNER_EMAIL,
  FOUNDING_PARTNER_OFFER,
  GRACE_BY_PLAN,
  LOYALTY_PRICE,
  PACK_PRICE,
  QUOTA_USED_UP,
  UNLIMITED_PLAN,
  euro,
  quotaText,
  restaurantsText,
} from "../billing/plan-texts";

// Idempotent seed for platzeo.de documentation. Creates one category +
// article per core feature in the web admin, staff app, and platform.
// Run with: npx tsx lib/db/seed-docs.ts
// Re-running is safe: slug conflicts are ignored, existing rows are not
// overwritten (so manual edits by platform admins are preserved).
// To deliberately overwrite specific articles with the seed text (e.g. after
// fixing outdated content here), pass their slugs:
//   npx tsx lib/db/seed-docs.ts --update iframe-embed,js-widget
// `--update all` overwrites every article and the category texts, and
// deletes the articles listed in RETIRED_ARTICLES.
//
// The script itself only writes to the local databases. For any other
// database, `--sql` prints the statements of `--update all` and touches
// nothing; a person reviews the output and runs it where it belongs:
//   npx tsx lib/db/seed-docs.ts --sql > docs-update.sql
// With `--update <slugs>` it prints only those articles and their
// categories, for a database where other articles were edited by hand:
//   npx tsx lib/db/seed-docs.ts --sql --update ki-assistent

type SeedArticle = {
  slug: string;
  title: string;
  summary: string;
  body: string;
};

type SeedCategory = {
  slug: string;
  title: string;
  description: string;
  icon: string;
  articles: SeedArticle[];
};

const CATEGORIES: SeedCategory[] = [
  {
    slug: "erste-schritte",
    title: "Erste Schritte",
    description:
      "Restaurant einrichten, Öffnungszeiten und Tische konfigurieren.",
    icon: "Rocket",
    articles: [
      {
        slug: "account-anlegen",
        title: "Konto anlegen & erstes Restaurant",
        summary:
          "Von der Registrierung bis zur aktiven Buchungsseite.",
        body: `# Willkommen bei platzeo.de

Dieser Leitfaden führt Sie vom Anlegen Ihres Kontos bis zur ersten angenommenen Reservierung.

## 1. Registrieren

Gehen Sie auf [/signup](/signup). Ein Formular genügt: Ihr Name, Ihre E-Mail-Adresse, ein Passwort mit mindestens 8 Zeichen, der Name des Restaurants und die Adresse Ihrer Buchungsseite. Oder Sie registrieren sich mit Google, dann brauchen Sie kein Passwort, und Ihre E-Mail-Adresse ist schon bestätigt. Danach sind Sie angemeldet und in der Übersicht.

Zugleich erhalten Sie eine E-Mail mit einem Link, der Ihre E-Mail-Adresse bestätigt. Der Link ist 72 Stunden gültig; einen neuen schicken Ihnen die ersten Schritte in der Übersicht mit *Link erneut senden*. Im Admin arbeiten Sie sofort. Nur die Buchungsseite lässt sich erst einschalten, wenn Ihre Adresse bestätigt ist. Eine Registrierung, die nicht innerhalb von sieben Tagen bestätigt wird, löschen wir wieder.

Mit der Registrierung beginnt die kostenlose Testphase von ${TRIAL_DAYS} Tagen. Sie hat kein Reservierungslimit und enthält das Treueprogramm. Es wird nichts automatisch abgebucht; einen Tarif buchen Sie unter **Einstellungen → Abrechnung** (siehe [Abrechnung und Tarife](/dokumentation/billing)).

> Tipp: Wer die Benachrichtigungen des Restaurants bekommt, legen Sie nach der Anmeldung unter **Einstellungen → Benachrichtigungen** bei *Empfänger* fest, bis zu drei Adressen. Ohne Eintrag gehen sie an die E-Mail-Adresse aus dem Profil des Restaurants, und wenn dort keine steht, an die Inhaber.

## 2. Restaurant-Grunddaten

In der Übersicht zeigen die ersten Schritte, was bis zur Buchungsseite noch fehlt. Die Grunddaten pflegen Sie hier:

- **Einstellungen → Profil**: Name, Beschreibung, Adresse, Telefon, E-Mail und die Web-Adresse Ihrer Buchungsseite
- **Buchungsseite → Design & Layout**: Primärfarbe, Logo und Titelbild
- **Buchungsseite → Inhalte & Texte**: Sprache der Buchungsseite (Deutsch oder Englisch)

## 3. Öffnungszeiten

Öffnungszeiten sind die Grundlage für alle Verfügbarkeiten. Legen Sie unter **Einstellungen → Öffnungszeiten** an:

1. Pro Wochentag den Mittags- und Abendservice getrennt
2. Ruhetage als *Geschlossen*
3. Feiertage, Betriebsferien und Tage mit anderen Zeiten unter *Besondere Tage*

## 4. Tische anlegen

Unter **Einstellungen → Tische & Raumplan** legen Sie Bereiche (z. B. *Innen*, *Terrasse*) und Tische mit ihrer Personenzahl an und stellen die Tische auf den Raumplan. Dieselbe Seite erreichen Sie über **Tische → Verwalten**.

## 5. Impressum

Gäste müssen sehen können, wer die Buchungsseite anbietet. Unter **Buchungsseite → Impressum & Datenschutz** tragen Sie entweder im Feld *Impressum-URL* den Link zu Ihrem eigenen Impressum ein oder wählen unter *Impressum von Platzeo* Ihre Rechtsform. Danach fragt platzeo nur, was dafür nötig ist; Adresse, Telefon und E-Mail aus Ihrem Profil stehen schon da. Umgekehrt ergänzt das Impressum, was im Profil noch leer ist. Aus diesen Angaben erstellt platzeo Ihr Impressum unter \`ihr-slug.platzeo.de/impressum\` und verlinkt es auf der Buchungsseite. Für die Angaben sind Sie als Betreiber verantwortlich.

## 6. Buchungsseite einschalten

Ihre öffentliche Buchungsseite liegt unter \`ihr-slug.platzeo.de\`. Am Anfang ist sie ausgeschaltet und nimmt keine Reservierungen an. Einschalten können Sie sie, sobald Öffnungszeiten, mindestens ein Tisch und ein Impressum eingetragen sind und Sie Ihre E-Mail-Adresse bestätigt haben. Bis dahin zeigt der Admin oben die Schritte, die noch fehlen; der letzte ist *Buchungsseite einschalten*. Denselben Schalter finden Sie oben auf der Seite **Buchungsseite**.

## Nächste Schritte

- [Öffnungszeiten einrichten](/dokumentation/oeffnungszeiten)
- [Tische und Bereiche definieren](/dokumentation/tische-bereiche)
- [Buchungsseite aktivieren und anpassen](/dokumentation/buchungsseite-aktivieren)`,
      },
      {
        slug: "oeffnungszeiten",
        title: "Öffnungszeiten einrichten",
        summary:
          "Wochenplan, letzte buchbare Uhrzeit, Feiertage und Tage mit eigenen Zeiten.",
        body: `# Öffnungszeiten

Öffnungszeiten steuern, wann Gäste reservieren können und welche Uhrzeiten Ihre Buchungsseite anzeigt.

## Mehrere Zeiten am Tag

Sie tragen jede durchgehende Öffnungszeit einzeln ein, zum Beispiel:

- Mittagsservice 12:00 – 14:30
- Abendservice 18:00 – 22:30

Jede Öffnungszeit hat eine Bezeichnung und eine Zeit von/bis. Endet sie nach Mitternacht, setzen Sie den Haken *Endet am Folgetag*. Innerhalb einer Öffnungszeit werden Uhrzeiten im Abstand des Feldes **Abstand der Uhrzeiten (Min.)** angeboten (Standard: alle 30 Minuten). Das Intervall stellen Sie unter **Einstellungen → Buchungseinstellungen** ein.

Ob eine Uhrzeit buchbar ist, hängt von den freien Tischen ab. Unter *Mehr* begrenzen Sie je Öffnungszeit, wie viele Gäste online zur selben Startzeit kommen, damit nicht alle auf einmal bestellen.

## Pro Wochentag

Unter **Einstellungen → Öffnungszeiten** legen Sie für jeden Wochentag eine oder mehrere Öffnungszeiten an. Einen Ruhetag stellen Sie mit dem Schalter vor dem Wochentag auf *Geschlossen*. Seine Zeiten bleiben gespeichert und sind beim Öffnen wieder da. Eine einzelne Öffnungszeit setzen Sie mit *Pausiert* aus, der Haken steht unter *Mehr*. Mit *Übertragen* übernehmen Sie die Zeiten eines Tages für andere Wochentage.

## Letzte buchbare Uhrzeit

Eine eigene Einstellung dafür gibt es nicht. Die letzte buchbare Uhrzeit ergibt sich aus dem Ende der Öffnungszeit abzüglich der Aufenthaltsdauer: Endet der Abendservice um 22:30 Uhr und beträgt die Aufenthaltsdauer 90 Minuten, ist 21:00 Uhr die letzte Uhrzeit. Die Aufenthaltsdauer stellen Sie unter **Einstellungen → Buchungseinstellungen** ein, auf Wunsch je Personenzahl.

## Wie weit im Voraus

Diese Felder unter **Einstellungen → Buchungseinstellungen** steuern, wann und wie Gäste online buchen können:

- **Spätestens buchbar (Std. vorher)** – Mindestabstand zwischen Buchung und Termin, Standard 2 Stunden
- **Im Voraus buchbar (Tage)** – so weit im Voraus ist buchbar, Standard 60 Tage
- **Für heute buchbar bis (Uhrzeit)** – ab dieser Uhrzeit nimmt die Buchungsseite für denselben Tag nichts mehr an
- **Online ab … Personen** – kleinere Gruppen rufen an
- **Änderbar bis (Std. vorher)** – so lange ändert ein Gast seine Reservierung selbst, Standard 2 Stunden

Die letzten drei stehen unter *Mehr*.

Ihr Team kann über jede dieser Grenzen hinweg Reservierungen eintragen.

## Besondere Tage

Unter den Wochentagen steht *Besondere Tage*. Wählen Sie einmal Ihr Bundesland. Für jeden Feiertag stellen Sie dann *Wie immer*, *Geschlossen* oder *Eigene Zeiten* ein. Ohne Ihre Auswahl ändert sich nichts.

Weitere Tage wie Betriebsferien oder eine geschlossene Gesellschaft fügen Sie selbst hinzu: erster Tag, letzter Tag und ein Hinweis, den nur Sie sehen. Für einen einzelnen Tag reicht das erste Datum. Auch hier wählen Sie *Geschlossen* oder *Eigene Zeiten*.

An geschlossenen Tagen können Gäste nicht online reservieren, bei einem Feiertag nennt die Buchungsseite seinen Namen. Bestehende Reservierungen bleiben erhalten, und Ihr Team kann weiter von Hand Reservierungen eintragen. Der Kalender zeigt solche Tage als *Geschlossen* oder *Sonderöffnung*. Überschneiden sich zwei Einträge, gilt der kürzere, und die Liste sagt das beim anderen dazu.

Das Bundesland schlägt platzeo aus der Postleitzahl vor (Daten: OpenPLZ API, © OpenStreetMap-Mitwirkende).`,
      },
      {
        slug: "tische-bereiche",
        title: "Tische und Bereiche definieren",
        summary:
          "Bereiche (Innen, Terrasse), Kapazitäten, Kombinierbarkeit und Raumplan.",
        body: `# Tische und Bereiche

Tische und Bereiche richten Sie unter **Einstellungen → Tische & Raumplan** ein. Dorthin kommen Sie auch über **Tische → Verwalten**.

## Bereiche

Ein *Bereich* gruppiert Tische, z. B. *Innen*, *Terrasse*, *Bar*. In der Liste *Bereiche* legen Sie Bereiche an und benennen sie um. Löschen lässt sich ein Bereich, sobald ihm kein Tisch mehr zugeordnet ist.

## Tisch-Eigenschaften

Jeder Tisch hat:

- Name und Bereich
- Kapazität (Min. und Max. Personen)
- Form (eckig oder rund) und Größe (S, M, L oder eigene Maße)
- *Online buchbar*: ob Gäste den Tisch über die Buchungsseite bekommen können
- Merkmale wie *Fensterplatz*, nach denen Ihr Team beim Eintragen einer Reservierung filtern kann

Mit *Mehrere* legen Sie gleiche Tische auf einmal an, zum Beispiel acht Tische mit vier Plätzen ab Nummer 12 im Garten.

Die Aufenthaltsdauer gilt für das ganze Restaurant (**Einstellungen → Buchungseinstellungen**), nicht je Tisch.

## Kombinierbare Tische

Im Tisch legen Sie unter *Kombinierbar mit* fest, mit welchen Tischen er zusammengestellt werden kann und wie viele Plätze dabei wegfallen. Trägt Ihr Team eine Reservierung ein, schlägt die Tischauswahl passende Kombinationen vor. Eine Reservierung auf einer Kombination belegt alle beteiligten Tische. Auch bei Online-Buchungen vergibt platzeo diese Kombinationen, wenn kein einzelner passender Tisch frei ist.

## Raumplan

In der Ansicht *Raumplan* derselben Seite setzen Sie die Tische auf den Plan und ziehen sie an ihren Platz. Wände, Trennlinien, Türen und Beschriftungen helfen dem Team, sich zu orientieren. Derselbe Raumplan erscheint unter **Tische** und in der Team-App. Mehr dazu unter [Raumplan-Editor](/dokumentation/floor-plan-editor).

## Tisch-Warnung

Das Feld *Tisch-Warnung (Min.)* unter **Einstellungen → Buchungseinstellungen**, *Mehr*, wirkt bei der Tischauswahl für eine Reservierung oder einen Walk-in: Beginnt an einem Tisch innerhalb dieser Zeit nach dem geplanten Ende schon die nächste Reservierung, zeigt die Auswahl einen Hinweis mit deren Uhrzeit: im Formular der Reservierung *Nächste Res. um …*, im Walk-in-Dialog *Folge-Res. …*. Standard sind 30 Minuten, mit 0 schalten Sie den Hinweis aus.`,
      },
      {
        slug: "buchungsseite-aktivieren",
        title: "Buchungsseite aktivieren",
        summary:
          "Öffentliche Adresse, eigene Domain, Online-Buchung ein- und ausschalten, Hinweis bei ausgeschalteter Buchung.",
        body: `# Buchungsseite aktivieren

Jedes Restaurant erhält automatisch eine öffentliche Buchungsseite unter \`ihr-slug.platzeo.de\`.

## Web-Adresse ändern

Der Slug ist der Teil vor \`.platzeo.de\`. Sie ändern ihn unter **Einstellungen → Profil** im Feld *Web-Adresse*. Die bisherige Adresse leitet danach noch 12 Monate auf die neue weiter. So lange funktionieren Links in bereits versendeten E-Mails, gedruckte QR-Codes und eingebettete Formulare weiter. Tauschen Sie die Adresse in dieser Zeit überall aus, wo Sie sie selbst eingetragen haben: auf Ihrer Website, im WordPress-Plugin und auf Drucksachen. Zugriffe über die API werden nicht weitergeleitet.

## Eigene Domain

Die Buchungsseite kann unter Ihrem eigenen Namen laufen, zum Beispiel \`reservierung.ihr-restaurant.de\`.

1. Öffnen Sie **Buchungsseite → Eigene Domain** und tragen Sie den Namen ein.
2. Legen Sie bei dem Anbieter, bei dem Ihre Domain liegt, den angezeigten DNS-Eintrag an: Typ \`CNAME\`, als Name den Namen Ihrer Buchungsseite, als Ziel die Adresse, die auf \`.kunden.platzeo.de\` endet. Sie gilt nur für Ihr Restaurant. Manche Anbieter erwarten als Namen nur den vorderen Teil, also \`reservierung\`.
3. Den Rest erledigt platzeo. Meist ist die Domain nach etwa zehn Minuten aktiv, bei manchen Anbietern dauert es ein paar Stunden, bis der Eintrag überall bekannt ist.

Soll die Buchungsseite direkt unter \`ihr-restaurant.de\` laufen, sind es statt des \`CNAME\` ein Eintrag \`A\` und ein Eintrag \`AAAA\`. Führte die Domain schon vorher zu platzeo, kommt ein Eintrag \`TXT\` dazu, der zeigt, dass sie Ihnen gehört. Das geht nur, wenn dort keine andere Website läuft.

Steht neben dem Namen *Der DNS-Eintrag zeigt woandershin*, gibt es bei Ihrem Anbieter noch einen alten Eintrag für diesen Namen. Bei Cloudflare muss der Proxy für den Eintrag ausgeschaltet sein.

Ist die Domain aktiv, führen neue E-Mails an Ihre Gäste dorthin. Die Adresse unter \`platzeo.de\` funktioniert weiter. Das Gästekonto Ihrer Gäste bleibt auf platzeo.de.

Entfernen Sie die Domain, leitet sie auf die Adresse unter \`platzeo.de\` weiter. Endet Ihr Abonnement, bleibt die Domain bestehen; Gäste sehen dort wie unter der Adresse bei platzeo den Hinweis, dass sie online nicht buchen können. Lassen Sie den DNS-Eintrag nach dem Entfernen noch stehen, solange Gäste Links aus früheren E-Mails haben. Zeigt der Eintrag einen Tag lang nicht mehr zu platzeo, wird die Domain abgeschaltet, und Sie erhalten eine E-Mail.

Das eingebettete Formular auf Ihrer Website behält die Adresse unter \`platzeo.de\`. Hat Ihre Website eine Content-Security-Policy, braucht sie deshalb auch mit eigener Domain \`frame-src https://ihr-slug.platzeo.de\`.

## Online-Buchung ein- und ausschalten

Auf der Seite **Buchungsseite** steht oben ein Schalter. Eingeschaltet steht daneben *Online buchbar*, ausgeschaltet *Nicht buchbar*. Ausgeschaltet nimmt die Seite keine Tischreservierungen an, auch nicht im eingebetteten Formular auf Ihrer Website. Gäste sehen stattdessen einen Hinweis mit Ihrer Telefonnummer. Fehlt sie, nennt er die E-Mail-Adresse aus dem Profil, und ohne beides bittet er, sich direkt an das Restaurant zu wenden. Solange die Seite ausgeschaltet ist, können Sie darunter bei *Nachricht bei Deaktivierung* einen eigenen Text dazu schreiben. Bestehende Reservierungen bleiben erhalten.

Der Schalter gilt für Tischreservierungen. Anmeldungen zu Veranstaltungen und Buchungen von Aktivitäten stoppt er nicht.

Jedes neue Restaurant startet mit ausgeschalteter Buchungsseite: nach der Registrierung genauso wie ein Restaurant, das Sie später zu Ihrer Organisation hinzufügen. Einschalten lässt sie sich erst, wenn Öffnungszeiten, mindestens ein Tisch und ein Impressum eingetragen sind (ein eigener Link oder die Angaben für das Impressum von Platzeo, siehe [Konto anlegen](/dokumentation/account-anlegen)). Fehlt etwas davon, nennt platzeo es und lässt die Seite ausgeschaltet. Außerdem muss, wer sie einschaltet, seine E-Mail-Adresse bestätigt haben. Das gilt bei jedem Einschalten, auch nach einer Pause.`,
      },
      {
        slug: "umzug",
        title: "Umzug aus einem anderen System",
        summary:
          "Gäste und kommende Reservierungen aus einer Excel- oder CSV-Datei übernehmen.",
        body: `# Umzug aus einem anderen System

Mit einem Export aus Ihrem bisherigen System oder einer eigenen Liste übernehmen Sie Gäste und kommende Reservierungen in wenigen Minuten. Den Import finden Inhaber und Manager unter **Einstellungen → Datenimport**.

## So geht es

1. Exportieren Sie in Ihrem bisherigen System die Gäste oder die Reservierungen als Excel-Datei (.xlsx) oder CSV.
2. Wählen Sie die Datei aus. platzeo erkennt die Spalten an ihren Namen. Was nicht stimmt, ordnen Sie von Hand zu.
3. Klicken Sie auf *Prüfen*. Sie sehen, wie viele Gäste und Reservierungen dazukommen und welche Zeilen einen Fehler haben. Diese Zeilen werden ausgelassen, Sie können sie mit dem Grund herunterladen und verbessern.
4. Klicken Sie auf *Importieren*.

Für Gäste und Reservierungen nehmen Sie am besten zwei Dateien, zuerst die Gäste.

## Was dabei passiert

- Ihre Gäste bekommen keine E-Mail, auch keine Erinnerung am Tag vor dem Besuch.
- Gäste, die es schon gibt, erkennt platzeo an der E-Mail-Adresse oder an Telefonnummer und Namen. Vorhandene Daten werden nicht überschrieben, nur ergänzt.
- Reservierungen bekommen den besten freien Tisch. Ist keiner frei, stehen sie ohne Tisch in der Liste.
- Vergangene Reservierungen werden nicht übernommen.
- Eine Newsletter-Einwilligung übernimmt platzeo nur mit dem Datum, an dem der Gast zugestimmt hat.
- Importierte Reservierungen zählen nicht gegen Ihr Kontingent.

## Rückgängig machen

Sieben Tage lang machen Sie einen Import mit *Rückgängig machen* als Ganzes ungeschehen. Was seitdem geändert wurde, bleibt.`,
      },
      {
        slug: "ki-assistent",
        title: "Mit einem KI-Assistenten einrichten (MCP)",
        summary:
          "Claude, ChatGPT oder einen anderen Assistenten verbinden, der das Restaurant einrichtet und Reservierungen verwaltet.",
        body: `# Mit einem KI-Assistenten einrichten (MCP)

Statt die Einstellungen selbst durchzugehen, können Sie einen KI-Assistenten wie Claude oder ChatGPT mit Ihrem Restaurant verbinden. Er fragt im Gespräch nach Öffnungszeiten, Tischen und Buchungsregeln und trägt sie ein. Auch danach können Sie ihn nach den Reservierungen des Tages fragen, eine telefonische Reservierung eintragen lassen, die Buchungsseite gestalten, Tische auf dem Raumplan anordnen, Veranstaltungen, Aktivitäten und das Treueprogramm einrichten oder nach Auswertungen fragen. Die Verbindung läuft über MCP (Model Context Protocol), einen offenen Standard, den viele Assistenten unterstützen.

## Verbinden

1. Kopieren Sie die Adresse \`https://mcp.platzeo.de\`. Sie steht auch in den ersten Schritten, wenn Sie *Mit KI-Assistent einrichten* wählen, und unter **Einstellungen → Verbindungen → Verbundene Anwendungen**.
2. Fügen Sie sie in Ihrem Assistenten als Konnektor hinzu. In Claude unter Einstellungen, Konnektoren, *Benutzerdefinierten Konnektor hinzufügen*. In ChatGPT unter Einstellungen, Apps und Konnektoren; dort muss unter *Erweitert* der Entwicklermodus eingeschaltet sein. Andere Assistenten, die MCP unterstützen, nehmen die Adresse ebenso.
3. Der Assistent öffnet die Anmeldung bei platzeo. Melden Sie sich an, wählen Sie das Restaurant, falls Sie mehrere haben, und erlauben Sie den Zugriff.

Danach schreiben Sie Ihrem Assistenten zum Beispiel „Richte mein Restaurant bei Platzeo ein.“

Verbinden kann, wer im Restaurant externe Anwendungen verbinden darf: Inhaber und Manager, dazu eigene Rollen mit diesem Recht. Eine Verbindung gilt für genau ein Restaurant.

## Was der Assistent darf

Auf der Freigabeseite sehen Sie vier Bereiche:

- **Einrichtung** – Restaurantdaten, Öffnungszeiten, Schließtage, Bereiche, Tische, Raumplan und Buchungsregeln ansehen und ändern, die Buchungsseite gestalten und einschalten
- **Reservierungen** – Reservierungen mit Namen und Kontaktdaten der Gäste ansehen, anlegen, bestätigen, ändern und stornieren
- **Angebote** – Veranstaltungen, Aktivitäten und das Treueprogramm mit seinen Belohnungen ansehen und einrichten, ohne Anmeldungen, Buchungen und Treuekarten der Gäste
- **Auswertungen** – Auswertungen zu Reservierungen, Buchungsseite und Treueprogramm ansehen, ohne Namen von Gästen

Der Assistent darf nie mehr als die Person, die ihn verbunden hat. Ändert sich ihre Rolle, gilt für den Assistenten sofort dasselbe. Organisation, Abrechnung, Team, Geräte, Integrationen und das Protokoll erreicht er nicht, ebenso wenig die Gästeliste, Anmeldungen zu Veranstaltungen, Buchungen von Aktivitäten und Treuekarten. Bilder laden Sie im Admin hoch, und die Angaben für das Impressum tragen Sie dort selbst ein.

Haben Sie den Assistenten verbunden, bevor es Angebote und Auswertungen gab, trennen Sie die Verbindung unter **Einstellungen → Verbindungen → Verbundene Anwendungen** und verbinden Sie ihn neu. Erst dann darf er auch diese Bereiche.

Löschen, Stornieren und das Ein- oder Ausschalten der Buchungsseite macht der Assistent erst, wenn Sie im Gespräch zugestimmt haben. Gäste bekommen dieselben E-Mails wie bei einer Änderung im Admin, also bei einer neuen Reservierung mit E-Mail-Adresse, bei einem neuen Tag oder einer neuen Uhrzeit, bei einer Stornierung und wenn eine Veranstaltung oder Aktivität mit ihren Anmeldungen oder Buchungen gelöscht wird.

Was der Assistent ändert, steht im Protokoll unter **Einstellungen → Protokoll** mit dem Namen des Assistenten und der Person, die ihn verbunden hat.

## Verbindung trennen

Jeder verbundene Assistent steht unter **Einstellungen → Verbindungen → Verbundene Anwendungen**. Mit *Trennen* endet die Verbindung sofort. Wann eine Verbindung außerdem endet, steht unter [API-Authentifizierung](/dokumentation/api-authentifizierung).`,
      },
    ],
  },

  {
    slug: "reservierungen",
    title: "Reservierungen",
    description:
      "Buchungen annehmen, verwalten, Gäste begrüßen und Sonderfälle behandeln.",
    icon: "CalendarDays",
    articles: [
      {
        slug: "reservierungsfluss",
        title: "Reservierungsfluss verstehen",
        summary:
          "Von der Online-Buchung bis zum abgeschlossenen Besuch, mit allen Status.",
        body: `# Reservierungsfluss

## Status

Jede Reservierung hat einen dieser Status:

1. **Anfrage** – Der Gast hat reserviert, die Reservierung ist aber noch nicht bestätigt: bei Reservierungen auf Anfrage, bis das Restaurant entscheidet, oder bei eingeschalteter Bestätigung der E-Mail-Adresse, bis der Gast seine Adresse bestätigt hat.
2. **Bestätigt** – Der Platz ist reserviert.
3. **Am Tisch** – Der Gast sitzt.
4. **Abgeschlossen** – Der Besuch ist beendet, der Tisch wieder frei.
5. **Storniert** – Vom Gast oder vom Restaurant abgesagt.
6. **No-Show** – Der Gast ist nicht erschienen.

Eine Anfrage, die Sie abgelehnt haben, zeigt der Admin als *Abgelehnt*.

Einen Schritt, der versehentlich gesetzt wurde, nehmen Sie in den Details der Reservierung zurück: *Platzierung zurücknehmen*, *Abschluss zurücknehmen*, *Stornierung zurücknehmen*, *No-Show zurücknehmen* oder *Ablehnung zurücknehmen*. Eine abgelehnte Anfrage ist danach wieder eine offene Anfrage.

## Sofort bestätigen oder auf Anfrage

Unter **Einstellungen → Buchungseinstellungen** wählen Sie bei *Bestätigung*:

- **Sofort bestätigen** – Die Reservierung ist sofort bestätigt.
- **Auf Anfrage** – Jede Buchung geht als *Anfrage* ein und wartet auf Ihre Entscheidung: *Bestätigen* oder *Ablehnen*. Hat die Anfrage noch keinen Tisch, fragt platzeo beim Bestätigen nach: *Tisch wählen* oder *Ohne Tisch bestätigen*. Ohne Tisch wird für den Gast kein Platz freigehalten.

Mit *Große Gruppen nur auf Anfrage* gilt das nur oberhalb einer Personenzahl, die Sie festlegen, z. B. für Gruppen ab 7 Personen.

Gruppen über der Zahl unter *Online bis … Personen* können mit einer Nachricht anfragen, höchstens so viele Personen, wie Sie Plätze haben. Die Anfrage kommt ohne Tisch. Wenn Sie das nicht möchten, schalten Sie *Anfragen größerer Gruppen* unter **Einstellungen → Buchungseinstellungen** aus.

## Wenn der Gast ändern möchte

Über den Link in seiner Bestätigung ändert der Gast Tag, Uhrzeit und Personenzahl selbst. Hat er die E-Mail nicht mehr, bekommt er die Links über *Reservierung ändern oder absagen* auf Ihrer Buchungsseite noch einmal. Ändern kann er, bis so viele Stunden vor dem Besuch, wie im Feld *Änderbar bis (Std. vorher)* stehen. Standard sind 2 Stunden. Es gelten dieselben Regeln wie auf der Buchungsseite.

Ist ein Tisch frei, ist die Änderung sofort eingetragen. Der Gast bekommt eine neue Bestätigung und Sie eine E-Mail. Ist keiner frei oder bestätigen Sie Reservierungen selbst, kann der Gast Sie fragen. In der Liste steht dann *Möchte ändern*, und in den Details wählen Sie *Annehmen* oder *Ablehnen*. Bis dahin behält der Gast seine Reservierung mit ihrem Tisch. Bei Gruppen über der Zahl unter *Online bis … Personen* geht jeder neue Termin diesen Weg.

## Warteliste

Die *Warteliste* schalten Sie unter **Einstellungen → Buchungseinstellungen** ein. Ist ein Tag oder eine Uhrzeit voll, trägt sich der Gast mit Personenzahl und Wunschzeit ein.

1. Wird ein passender Tisch frei, bekommen Sie eine E-Mail. Die Warteliste steht unter **Reservierungen** beim jeweiligen Tag. Sind genug Plätze frei, aber kein Tisch für die ganze Gruppe, wählen Sie die Tische selbst aus oder bieten die Plätze ohne Tisch an. Ohne Tisch wird nichts freigehalten.
2. Mit *Tisch anbieten* erhält der Gast eine E-Mail. platzeo schlägt die freie Uhrzeit vor, die am besten zu seinem Wunsch passt; Sie können eine andere wählen. Der Tisch ist so lange für ihn gehalten, wie Sie unter *Zeit zum Annehmen (Min.)* festlegen, Standard 120 Minuten. Kurz vor dem Besuch ist es weniger: höchstens die Hälfte der Zeit, die bis dahin bleibt.
3. Nimmt der Gast an, ist die Reservierung bestätigt. Antwortet er nicht oder passt ihm die Uhrzeit nicht, wird der Tisch wieder frei, und der Gast bleibt auf der Liste.

Solange das Angebot läuft, steht die Reservierung auf *Angeboten*. Sagt der Gast am Telefon zu, klicken Sie in den Details auf *Für den Gast annehmen*. In der Team-App geht das ebenso ab Version 1.2.0; mit einer älteren können Sie das Angebot dort nur stornieren. Ändern Sie Tag, Uhrzeit oder Personenzahl, endet das Angebot, und der Gast wartet wieder.

Entfernen Sie einen Eintrag, schließen Sie den Tag oder schalten Sie die Warteliste aus, erfahren die wartenden Gäste per E-Mail, dass sie nicht mehr warten müssen.

Ein Eintrag auf der Warteliste zählt nicht zum Kontingent Ihres Tarifs. Ein angebotener Tisch zählt wie eine Online-Reservierung und wird wieder gutgeschrieben, wenn der Gast ihn nicht nimmt. Einträge werden nach ihrem Tag gelöscht.

## Benachrichtigungen

Gäste erhalten automatisch E-Mails: die Bestätigung (auf Anfrage zuerst den Eingang der Anfrage), eine Nachricht bei Ablehnung oder Stornierung, eine Nachricht, wenn sich Datum oder Uhrzeit ändert, und vor dem Besuch eine Erinnerung. Sie können sie um [eigene Texte](/dokumentation/eigene-texte) ergänzen. Die Nachricht über ein neues Datum oder eine neue Uhrzeit können Sie beim Speichern abwählen. Zu einem Walk-in verschickt platzeo keine E-Mails.

Kommt eine E-Mail beim Gast nicht an, zum Beispiel wegen eines Tippfehlers in der Adresse, steht das in den Details der Reservierung. Korrigieren Sie die Adresse im Gästeprofil und klicken Sie auf *Erneut senden*. Ist der Mailserver des Gastes nur kurz nicht erreichbar, versucht platzeo es von selbst weiter.

Die E-Mails zu einer Buchung sind in der Sprache geschrieben, in der der Gast gebucht hat, Deutsch oder Englisch. Das gilt für Reservierungen, Anmeldungen zu Veranstaltungen und Buchungen von Aktivitäten. Trägt Ihr Team die Buchung ein, gilt die Sprache Ihrer Buchungsseite.

Die Erinnerung geht nur an bestätigte Reservierungen. Wann sie kommt, wählen Sie unter **Einstellungen → Nachrichten an Gäste**: einen Tag vorher, zwei Tage vorher oder am Morgen des Besuchs um 9 Uhr. An Besuche vor 11 Uhr erinnert platzeo immer mindestens am Tag davor. Wer erst kurz vor der Erinnerung bucht, bekommt keine: Die Bestätigung ist dann noch frisch.

Ist eine Anfrage am Vortag des Besuchs noch offen, erinnert platzeo Sie per E-Mail noch einmal daran. Der Gast erfährt zur selben Zeit, dass seine Anfrage noch nicht bestätigt ist, und bekommt Ihre Telefonnummer. platzeo bestätigt oder storniert eine Anfrage nie von selbst.

Verlangt Ihre Buchungsseite, dass Gäste ihre E-Mail-Adresse bestätigen (*E-Mail bestätigen lassen* unter **Einstellungen → Buchungseinstellungen**), und der Gast tut das nicht rechtzeitig, verfällt die Reservierung. Der Gast erhält darüber eine E-Mail mit dem Weg zu einer neuen Buchung.

## Im Admin

Im [Kalender](/admin/calendar) sehen Sie die Reservierungen in den Ansichten *Tag*, *Woche*, *Monat* und *Belegung*, unter **Reservierungen** als Liste. Ein Klick auf eine Reservierung öffnet die Details mit allen Aktionen.`,
      },
      {
        slug: "manuelle-buchung",
        title: "Manuelle Buchungen und Walk-ins",
        summary:
          "Telefonreservierungen, Laufkundschaft und Sonderfälle schnell erfassen.",
        body: `# Manuelle Buchungen anlegen

Nicht jede Reservierung kommt online. Für Telefon- und Spontangäste stehen zwei Wege zur Verfügung. Beide Schaltflächen finden Sie oben rechts in der Übersicht, im Kalender, in der Reservierungsliste und auf der Seite **Tische**.

## Neue Reservierung

Die Schaltfläche *Reservierung* öffnet das Formular *Neue Reservierung anlegen*:

1. Personen, Datum und Uhrzeit
2. *Gast*: Tippen Sie den Namen oder die Telefonnummer. Bekannte Gäste erscheinen darunter, mit Enter übernehmen Sie den markierten. Ein neuer Gast braucht einen Namen und eine Telefonnummer oder E-Mail-Adresse.
3. Enter speichert, und das Formular ist leer für den nächsten Anruf.

Den Tisch wählt platzeo selbst: den kleinsten freien, der passt. Unter *Mehr* finden Sie E-Mail, Tisch, Bereich, Merkmale, Anlass, Status, Notiz und *Wiederholen*. Im Kalender öffnet ein Klick auf eine freie Zeit dasselbe Formular mit Tag und Uhrzeit.

Die Reservierung wird als *Bestätigt* angelegt, im Feld *Status* können Sie stattdessen *Anfrage (unbestätigt)* wählen. Ist eine E-Mail-Adresse bekannt, erhält der Gast eine Bestätigung mit dem Link zu seiner Reservierung, beim Status *Anfrage* stattdessen die Nachricht, dass seine Anfrage eingegangen ist. Den Versand können Sie unter *Mehr* abwählen.

## Stammtisch

Mit *Wiederholen* unter *Mehr* legen Sie eine Reservierung jede Woche, alle 2 oder alle 4 Wochen an, bis zu einem Datum oder ohne Ende. Ohne Ende legt platzeo die Termine ein halbes Jahr voraus an und ergänzt sie jede Nacht. Tage, an denen Sie zu dieser Uhrzeit nicht geöffnet haben, lässt platzeo aus. Ist an einem Termin kein Tisch frei, wird er ohne Tisch angelegt. Beides steht nach dem Speichern im Formular, bei später ergänzten Terminen sagt es Ihnen eine E-Mail.

Der Gast erhält eine Bestätigung für alle Termine und vor jedem Termin die übliche Erinnerung. Beim Bearbeiten und Stornieren wählen Sie, ob nur dieser Termin gemeint ist oder dieser und alle folgenden. Termine, die Sie oder der Gast einzeln geändert haben, bleiben dabei, wie sie sind.

## Walk-in

Für Gäste ohne Reservierung öffnet die Schaltfläche *Walk-in* den Dialog *Walk-in platzieren*: Personenzahl und Uhrzeit wählen, einen freien Tisch auswählen, fertig. Der Gast gilt sofort als *Am Tisch*, der Tisch als besetzt. Eine E-Mail wird nicht verschickt.

## Tagesplan und Export

In der Reservierungsliste und im Kalender druckt *Tagesplan drucken* alle Reservierungen eines Tages mit Tisch, Telefon und Notizen auf ein Blatt. *Exportieren* in der Liste lädt die Reservierungen eines Zeitraums als CSV-Datei herunter, mit den Filtern, die gerade gesetzt sind.

## Hinweise beim Eintragen

Liegt der Termin an einem Ruhetag, außerhalb der Öffnungszeiten, über einer Grenze für Online-Buchungen oder in der Vergangenheit, zeigt das Formular einen Hinweis. Anlegen können Sie die Reservierung trotzdem.

Einen belegten Tisch vergibt platzeo dagegen nicht doppelt. Ist zur gewählten Uhrzeit kein passender Tisch frei, nennt das Formular die nächste freie Uhrzeit. Eine Gruppe, für die kein einzelner Tisch groß genug ist, wird ohne Tisch eingetragen. Tisch oder Kombination weisen Sie danach in der Reservierung zu.`,
      },
      {
        slug: "gaesteprofile",
        title: "Gästeprofile und Notizen",
        summary:
          "Stammgäste erkennen, Notizen und Besuche im Blick behalten.",
        body: `# Gästeprofile

platzeo.de legt zu jeder Reservierung mit einem Namen ein Gästeprofil an. Ist die E-Mail-Adresse schon bekannt, wird die neue Reservierung demselben Gast zugeordnet. Walk-ins ohne Namen bekommen kein eigenes Profil.

## Was wird gespeichert

- Name, E-Mail, Telefon
- Notizen (intern)
- Allergien und ob der Gast VIP ist
- ob der Gast den Newsletter abonniert hat
- alle Reservierungen des Gastes
- Statistik: Reservierungen, Besuche, Personen gesamt und im Schnitt, No-Shows und stornierte Reservierungen
- die Treuekarte, wenn der Gast eine hat

## Gäste finden

Unter **Gäste** suchen Sie nach Name, E-Mail oder Telefon. Die Filter *Stammgäste*, *Treueprogramm* und *No-Shows* grenzen die Liste ein. Ein Klick auf einen Gast öffnet sein Profil. Dort ändern Sie auch Name, Kontaktdaten, Allergien, VIP und Notizen.

In der Reservierungsliste, im Kalender und in den Details einer Reservierung steht, was über den Gast bekannt ist: Besuche, No-Shows, Allergien, VIP und die Notiz. Rollen ohne Zugriff auf Gästedaten sehen nur den Namen.

## Doppelte Gäste

Hat jemand mit einer zweiten Adresse reserviert, zeigt das Profil ihn unter *Mögliche Duplikate*. Inhaber und Manager vergleichen beide und führen sie zusammen. Das gewählte Profil übernimmt Reservierungen, Treuekarte, Notizen und No-Shows des anderen. Das lässt sich nicht rückgängig machen.

## DSGVO und Löschung

Im Profil stehen zwei Funktionen für Anfragen nach der DSGVO. Mit *Daten exportieren* laden Inhaber und Manager alles herunter, was zu dem Gast gespeichert ist (CSV oder JSON). *Gast löschen* können nur Inhaber: Name, Kontaktdaten, Notizen und die Treuekarte werden entfernt, die Reservierungen bleiben ohne Personenbezug für die Statistik erhalten. Solange der Gast noch eine offene Reservierung oder Buchung hat, ist das Löschen gesperrt.

Ohne weiteren Besuch und ohne weitere Buchung anonymisiert platzeo Gästedaten automatisch nach ${GUEST_RETENTION_MONTHS} Monaten. Einzelheiten stehen unter [DSGVO: Export und Löschung](/dokumentation/dsgvo-export-loeschung).`,
      },
      {
        slug: "no-shows-stornos",
        title: "No-Shows und Stornierungen",
        summary:
          "Wie Sie mit nicht erschienenen Gästen und Last-Minute-Absagen umgehen.",
        body: `# No-Shows und Stornierungen

## Stornierung durch den Gast

Jede Bestätigungsmail enthält einen persönlichen Link, über den der Gast seine Reservierung ansehen, ändern und bis zu ihrem Beginn stornieren kann. Wie das Ändern abläuft, steht unter [Reservierungsfluss](/dokumentation/reservierungsfluss). Nach der Stornierung steht die Reservierung auf *Storniert*, und der Gast erhält eine Bestätigung per E-Mail.

## Die Erinnerung

Einen Tag vor dem Besuch, oder wann Sie es unter **Einstellungen → Nachrichten an Gäste** festlegen, bekommt der Gast eine Erinnerung mit zwei Schaltflächen:

- **Wir kommen** – öffnet eine Seite, auf der er mit einem Tippen zusagt und angeben kann, dass weniger Gäste kommen. In der Liste steht dann *Hat zugesagt*.
- **Ändern oder absagen** – führt zu seiner Reservierung.

Wer nicht antwortet, behält seinen Tisch. platzeo storniert deshalb nichts.

## Stornierung durch das Restaurant

In den Details einer bestätigten Reservierung finden Sie *Stornieren*, bei einer Anfrage *Ablehnen*. platzeo fragt vorher nach. Ist eine E-Mail-Adresse hinterlegt, erhält der Gast eine Nachricht. Einen Grund können Sie dabei nicht angeben. Sitzt der Gast schon am Tisch, gibt es *Stornieren* nicht mehr; nehmen Sie dann zuerst die Platzierung zurück.

Mit *Stornierung zurücknehmen* ist eine stornierte Reservierung wieder bestätigt. Eine abgelehnte Anfrage steht auf *Abgelehnt*, und *Ablehnung zurücknehmen* macht sie wieder zu einer offenen Anfrage.

## No-Show markieren

Ist der Gast nicht erschienen, wählen Sie in den Details *No-Show markieren*. Der No-Show wird im Gästeprofil gezählt und erscheint in den Auswertungen unter **Auswertung**. Die Gästeliste hat dafür den Filter *No-Shows*. *No-Show zurücknehmen* macht die Markierung rückgängig.

## No-Shows von selbst markieren

Ist die reservierte Uhrzeit vorbei und der Gast noch nicht am Tisch, kennzeichnet die Übersicht die Reservierung als *Verspätet*. Unter **Einstellungen → Buchungseinstellungen** schalten Sie *No-Shows von selbst markieren* ein: platzeo setzt eine bestätigte Reservierung dann nach der eingestellten Zeit auf *No-Show*, wenn seit der gebuchten Uhrzeit niemand etwas an ihr geändert hat. Übernommene Reservierungen aus einem anderen System, Gäste, die schon einmal am Tisch saßen, und zurückgenommene No-Shows lässt es in Ruhe. Im Aktivitätsprotokoll steht dafür *Platzeo*, und *No-Show zurücknehmen* macht es rückgängig.

## Gäste, die öfter nicht kommen

Ab zwei No-Shows zeigt platzeo sie am Gast an. Die Zahl ändern Sie in den Buchungseinstellungen unter *Warnen ab … No-Shows*. Mit *Online-Buchungen danach erst anfragen* wird eine Online-Buchung dieses Gastes zu einer Anfrage, die Sie bestätigen oder ablehnen. Der Gast bekommt dieselbe Antwort wie bei jeder Anfrage. Hat jemand anders dieselbe Telefonnummer, gilt das auch, und an der Reservierung steht *Gleiche Nummer wie …*: Es kann derselbe Gast mit einer anderen E-Mail-Adresse sein oder jemand aus der Familie.`,
      },
      {
        slug: "eigene-texte",
        title: "Eigene Texte in den E-Mails an Gäste",
        summary:
          "Bestätigung, Erinnerung und Stornierung in Ihren Worten, auf Deutsch und Englisch.",
        body: `# Eigene Texte

Unter **Einstellungen → Nachrichten an Gäste** schreiben Sie eigene Sätze in die E-Mails, die platzeo Ihren Gästen schickt: in die Bestätigung, die Erinnerung, die Stornierung und die E-Mail nach dem Besuch.

1. Wählen Sie die E-Mail und die Sprache. Gäste erhalten jede E-Mail in der Sprache, in der sie gebucht haben. Schreiben Sie nur einen deutschen Text, bleibt die englische E-Mail, wie sie ist.
2. Schreiben Sie in das Feld *Über den Angaben*, *Unter den Angaben* oder in beide. Datum, Uhrzeit, Personenzahl und die Schaltflächen stehen dazwischen und bleiben immer erhalten.
3. Mit *Name*, *Datum*, *Uhrzeit* und *Personenzahl* setzen Sie einen Platzhalter ein, zum Beispiel \`{Name}\`. In der E-Mail steht dort die Angabe des Gastes.
4. Neben dem Formular sehen Sie die fertige E-Mail mit einem Beispielgast. *Test an mich* schickt sie an Ihre eigene Adresse.
5. Klicken Sie auf *Speichern*.

Links schreiben Sie vollständig aus, beginnend mit \`https://\`. Fettschrift, Bilder und HTML sind nicht möglich.

*Zurücksetzen* leert beide Felder. Nach dem Speichern geht die E-Mail wieder ohne eigenen Text hinaus.`,
      },
      {
        slug: "bewertungen",
        title: "Nach dem Besuch um Bewertungen bitten",
        summary:
          "Eine E-Mail nach dem Besuch mit dem Link zu Ihrer Bewertungsseite.",
        body: `# Bewertungen

platzeo kann Ihre Gäste nach dem Besuch per E-Mail um eine Bewertung bitten. Die Funktion ist ausgeschaltet, bis Sie sie einschalten.

## Einschalten

1. Öffnen Sie **Einstellungen → Nachrichten an Gäste** und schalten Sie *Nach Bewertungen fragen* ein.
2. Tragen Sie die Adresse Ihrer Bewertungsseite ein. Den Link für Google finden Sie in Ihrem Google-Unternehmensprofil unter *Rezensionen erhalten*. Jede andere Bewertungsseite geht auch.
3. Wählen Sie den Zeitpunkt und klicken Sie auf *Speichern*.

Den Text der E-Mail ergänzen Sie unter *Eigene Texte*, E-Mail *Nach dem Besuch*.

## Wer die E-Mail erhält

- Gäste, die auf Ihrer Buchungsseite reservieren und dort den Hinweis gelesen haben, dass Sie nach dem Besuch um eine Bewertung bitten. Er steht im Formular, sobald die Funktion eingeschaltet ist, und ist gesetzlich nötig. Frühere Buchungen, Reservierungen Ihres Teams und Buchungen über andere Programme werden deshalb nicht angeschrieben.
- Jeder Gast höchstens einmal in 90 Tagen.
- Nicht nach einer Stornierung oder einem No-Show. Markieren Sie No-Shows deshalb vor dem Zeitpunkt, den Sie gewählt haben.

Alle Gäste erhalten dieselbe E-Mail. Google verbietet es, nur zufriedene Gäste um eine Rezension zu bitten.

Über den Link am Ende der E-Mail kann ein Gast weitere solche E-Mails abbestellen. Alle anderen E-Mails zu seinen Reservierungen erhält er weiterhin.`,
      },
    ],
  },

  {
    slug: "tische",
    title: "Tische & Raumplan",
    description:
      "Tische, Bereiche, Kombinationen und der Tisch-Status während des Service.",
    icon: "Armchair",
    articles: [
      {
        slug: "floor-plan-editor",
        title: "Raumplan-Editor",
        summary:
          "Tische, Wände, Trennlinien, Türen und Beschriftungen auf dem Raumplan anordnen.",
        body: `# Raumplan-Editor

Den Raumplan bearbeiten Sie unter **Einstellungen → Tische & Raumplan** in der Ansicht *Raumplan*. Er bildet Ihren Gastraum ab.

## Elemente

- **Tische** – Tische, die noch nicht auf dem Plan stehen, erscheinen unter *Nicht platziert*; ein Klick setzt sie auf den Plan. Dort lassen sie sich ziehen, drehen und in der Größe (S, M, L) ändern.
- **Wand** – durchgezogene Linie.
- **Trennlinie** – gestrichelte Linie, z. B. für Raumteiler.
- **Tür**
- **Bereich** – Fläche für einen Ihrer Bereiche.
- **Beschriftung** – freier Text.

Mit dem *Radiergummi* löschen Sie gezeichnete Elemente; Tische entfernt er nicht. *Raster fängt* richtet Elemente am Raster aus. *Rückgängig* und *Wiederholen* nehmen Schritte an gezeichneten Elementen zurück oder stellen sie wieder her. Das Verschieben oder Drehen eines Tisches gehört nicht dazu.

## Sitzplätze pro Seite

Bei eckigen Tischen legen Sie im Tisch unter *Sitzplätze pro Seite* fest, wie viele Plätze oben, unten, links und rechts stehen. So stimmen die Stühle auf dem Plan mit Ihrem Gastraum überein.

## Speichern

Einen eigenen Speichern-Knopf hat der Raumplan nicht: Jede Änderung wird automatisch gespeichert. Verschobene Tische zeigen andere Geräte von selbst, Wände, Türen und Beschriftungen, sobald sie den Plan neu laden.`,
      },
      {
        slug: "tisch-status",
        title: "Tisch-Status während des Service",
        summary:
          "Frei, Reserviert, Besetzt, Gesperrt: was die Farben bedeuten und wie sich der Status ändert.",
        body: `# Tisch-Status

Auf der Seite **Tische** (Ansicht *Liste* oder *Raumplan*) hat jeder Tisch einen Status mit Farbe:

- **Frei** – Grün: Am Tisch sitzt niemand.
- **Reserviert** – Ocker: Ihr Team hält den Tisch von Hand frei.
- **Besetzt** – Blau: Am Tisch sitzen Gäste.
- **Gesperrt** – Rot: Der Tisch ist außer Betrieb und wird für keine Uhrzeit vergeben.

Im Raumplan zeigt ein besetzter Tisch außerdem, wie viele Minuten der geplanten Aufenthaltsdauer noch bleiben. Ist sie überschritten, steht dort die Überziehung mit Pluszeichen.

## Der Status folgt den Reservierungen

- Wird ein Gast platziert (*Gast erschienen* oder ein Walk-in), sind seine Tische *Besetzt*.
- Wird der Besuch abgeschlossen, die Platzierung zurückgenommen oder der Gast an einen anderen Tisch verlegt, sind die Tische wieder *Frei*. Stornieren oder als No-Show markieren lässt sich eine Reservierung nicht mehr, sobald der Gast sitzt.
- An einem Tisch, an dem schon Gäste sitzen, lässt sich niemand zusätzlich platzieren.

## Aktionen per Klick

Ein Klick auf einen Tisch öffnet seine Details: wer gerade am Tisch sitzt, die nächste Reservierung und diese Aktionen:

- *Status ändern* – Frei, Reserviert, Besetzt oder Gesperrt von Hand setzen. *Frei* schließt den Besuch ab, der gerade am Tisch sitzt.
- *Walk-in an … platzieren* – setzt Gäste ohne Reservierung an diesen Tisch.
- *Reservierung für … anlegen* – öffnet das Formular mit diesem Tisch.
- *Tisch freigeben* – sitzt gerade ein Gast am Tisch, heißt die Aktion *Tisch freigeben und Besuch abschließen*.

## Kombinierte Tische

Sitzt eine Gruppe an kombinierten Tischen, sind alle beteiligten Tische besetzt.`,
      },
    ],
  },

  {
    slug: "buchungsseite",
    title: "Buchungsseite",
    description:
      "Die öffentliche Seite, auf der Gäste reservieren – Design, Texte, Felder.",
    icon: "Palette",
    articles: [
      {
        slug: "design-anpassen",
        title: "Design anpassen",
        summary:
          "Farben, Schriftart, Eckenradius, Kopfbereich und eigenes CSS.",
        body: `# Design der Buchungsseite

Unter **Buchungsseite → Design & Layout** bearbeiten Sie das Aussehen Ihrer öffentlichen Reservierungsseite ohne Code. Die Vorschau zeigt jede Änderung sofort, online ist sie nach *Speichern*.

## Primärfarbe

Die Primärfarbe färbt Schaltflächen, Akzente und Links. Wählen Sie einen Hex-Wert, der zu Ihrem Auftritt passt. Wo es für die Lesbarkeit nötig ist, dunkelt platzeo die Farbe für Schrift automatisch ab oder hellt sie auf.

## Logo und Titelbild

Beide Bilder laden Sie hier hoch. Empfohlen sind 200 × 200 px für das Logo und 1200 × 600 px für das Titelbild. Ein hochgeladenes Bild ist sofort online, auch ohne *Speichern*.

## Schriftart

Fünf Schriften stehen zur Auswahl. platzeo liefert sie selbst aus, Ihre Gäste werden dafür mit keinem anderen Anbieter verbunden.

## Unter „Mehr“: Farbmodus und Form

- **Farbmodus** – *Hell*, *Dunkel* oder *Automatisch* nach der Systemeinstellung des Gastes.
- **Eckenradius** – 0 bis 24 px.
- **Schaltflächen** – *Ausgefüllt*, *Umrandet* oder *Sanft*.

## Unter „Mehr“: Kopfbereich

Der Kopfbereich ist der obere Teil Ihrer Seite mit Logo, Titel und Willkommenstext. Vier Stile stehen zur Auswahl:

- **Farbe** – die Primärfarbe als Fläche
- **Vollbreite** – höherer Kopf mit großem Titel
- **Kompakt** – schmale Zeile mit Logo und Titel
- **Nebeneinander** – Titelbild und Titel nebeneinander. Ohne Titelbild erscheint *Farbe*.

## Eigenes CSS

Für Fortgeschrittene gibt es unter *Mehr* das Feld *Eigenes CSS*. Der Code gilt für die Buchungsseite, das eingebettete Formular, die Seiten, auf denen Gäste ihre Reservierung ansehen oder ihre E-Mail-Adresse bestätigen, und die Seiten des Treueprogramms. Erlaubt sind CSS-Deklarationen und verschachtelte Regeln; \`@import\` und Adressen anderer Server in \`url(…)\` lehnt platzeo beim Speichern ab.`,
      },
      {
        slug: "texte-anpassen",
        title: "Texte und Sprache",
        summary:
          "Überschriften, Schritte, Bestätigungen und die Sprache des Formulars.",
        body: `# Texte anpassen

Die Texte der Buchungsseite ändern Sie unter **Buchungsseite → Inhalte & Texte**:

- **Seitentitel** – Überschrift im Kopf der Seite und Titel im Browser-Tab. Leer steht dort der Name des Restaurants. Haben Sie unter *Soziale Medien & Suche* einen *Titel beim Teilen* eingetragen, steht dieser im Browser-Tab.
- **Willkommenstext** – unter dem Titel im Kopf der Seite
- **Link zur Speisekarte** – neben der Adresse im Kopf der Seite und in Ihrem Eintrag im Verzeichnis. Haben Sie die Karte als PDF, wählen Sie *PDF hochladen* (höchstens 5 MB).
- **Bestätigungsnachricht** – nach einer bestätigten Buchung
- **Anfrage-Nachricht** – nach einer Buchung, die auf Ihre Freigabe wartet

Unter *Mehr* stehen die *Formular-Überschrift* über dem Buchungsformular, die *Schritt-Bezeichnungen* für die beiden Schritte und die *Fußzeile* unter dem Formular.

Wie die Seite beim Teilen erscheint (Titel, Beschreibung, Vorschaubild), stellen Sie unter **Buchungsseite → Widgets** unter *Soziale Medien & Suche* ein. Die Links zu Ihrem Impressum und Ihrer Datenschutzerklärung in der Fußzeile stehen unter **Buchungsseite → Impressum & Datenschutz**.

## Sprache

Unter **Buchungsseite → Inhalte & Texte** wählen Sie bei *Sprache*, ob das Formular auf Deutsch oder Englisch erscheint. Ihre eigenen Texte gibt es nur einmal: Sie werden so angezeigt, wie Sie sie eingeben, und nicht übersetzt.

Ein eingebettetes Formular kann eine andere Sprache haben als die Buchungsseite (Parameter \`lang\`). Die E-Mails zu einer Buchung folgen der Sprache, in der der Gast gebucht hat.`,
      },
      {
        slug: "form-felder",
        title: "Formular-Felder konfigurieren",
        summary:
          "Telefon, Notizen, Anlass, AGB, Newsletter und eigene Felder.",
        body: `# Formular-Felder

Unter **Buchungsseite → Formularfelder** legen Sie fest, welche Felder das Buchungsformular zusätzlich zu Name und E-Mail-Adresse zeigt.

## Standard-Felder

- **Telefonnummer** – *Nicht fragen*, *Freiwillig* oder *Pflichtfeld*. Neue Restaurants beginnen mit *Pflichtfeld*. Es gilt für Reservierungen, die Warteliste und Anfragen von Gruppen, auch über die API.
- **Notizen anzeigen** – Freitextfeld für Anmerkungen
- **Anlass anzeigen** – Auswahl mit Ihren eigenen *Anlass-Optionen*, z. B. Geburtstag oder Geschäftsessen

## AGB und Newsletter

- **AGB-Checkbox aktivieren** – Gäste müssen zustimmen. Den Link zu Ihren AGB tragen Sie unter *AGB-URL* ein.
- **Newsletter-Checkbox aktivieren** – erscheint, sobald unter **Einstellungen → Verbindungen** ein Newsletter-Dienst verbunden ist: freiwillige Zustimmung mit Ihrem eigenen Text (*Text zum Newsletter*). Formulieren Sie klar, wozu der Gast zustimmt.

## Eigene Felder

Sie können bis zu drei eigene Felder hinzufügen: Bezeichnung, Art (*Textfeld* oder *Auswahl* mit eigenen Optionen) und *Pflichtfeld* ja oder nein. Die Antworten stehen in den Details der Reservierung.

## Auswahl von Tag, Personenzahl und Uhrzeit

Das Formular wählt den nächsten freien Tag vor. Ausgebuchte Tage und Uhrzeiten sind durchgestrichen. Tippt der Gast auf eine volle Uhrzeit, nennt das Formular die nächsten freien und, wenn sie eingeschaltet ist, die Warteliste.

Mit *Gäste wählen den Bereich* unter **Einstellungen → Buchungseinstellungen** wählt der Gast zum Beispiel zwischen Terrasse und Gastraum. Das Feld erscheint, sobald mindestens zwei Bereiche online buchbare Tische haben.

- **Auswahl der Personenzahl** – *Schaltflächen* (der Gast tippt auf 2, 3, 4 …), *Aufklappliste* oder *Plus und Minus*
- **Auswahl der Uhrzeit** – *Schaltflächen*, *Aufklappliste* oder *Liste*`,
      },
      {
        slug: "verzeichnis",
        title: "Verzeichnis",
        summary: "Auf platzeo.de gefunden werden, mit Ihren freien Tischen.",
        body: `# Verzeichnis

Unter [platzeo.de/restaurants](/restaurants) suchen Gäste nach Ort, Name oder Küche und sehen, wo zu ihrer Uhrzeit ein Tisch frei ist. Ein Tipp auf eine Zeit öffnet Ihre Buchungsseite, Tag, Uhrzeit und Personenzahl sind schon gewählt. Bestätigen Sie Reservierungen von Hand, steht über Ihren Zeiten *Auf Anfrage*.

Der Eintrag kostet nichts, und es fällt keine Provision an. Eine bessere Position lässt sich nicht kaufen: Die Restaurants stehen in der Reihenfolge ihrer Namen.

## Eintrag einschalten

1. Öffnen Sie **Buchungsseite → Verzeichnis** und schalten Sie *Im Verzeichnis zeigen* ein.
2. Wählen Sie bis zu drei Küchen.
3. Schreiben Sie einen Satz über Ihr Restaurant. Ohne ihn steht dort die Beschreibung aus dem Profil.
4. Laden Sie bis zu fünf Bilder hoch. Das erste steht in der Liste. Ohne eigene Bilder wird das Titelbild verwendet. Bilder, die Sie entfernen, werden beim Speichern gelöscht.
5. Klicken Sie auf *Speichern*. Den Link zu Ihrer Speisekarte tragen Sie unter **Buchungsseite → Inhalte & Texte** ein.

Name, Adresse, Telefonnummer und Öffnungszeiten kommen aus Ihrem Profil, mit Feiertagen und einzelnen Tagen. Fehlt noch etwas, zum Beispiel die Postleitzahl in der Adresse, steht es auf der Seite. Die Vorschau zeigt den Eintrag, wie Gäste ihn sehen.

## Wann der Eintrag verschwindet

Sofort, wenn Sie ihn ausschalten, die Online-Buchung ausschalten oder das Restaurant archivieren, und solange online keine Reservierung möglich ist, etwa bei pausiertem Abonnement oder wenn das Kontingent im dritten Monat in Folge aufgebraucht ist.

Einen Ort mit eigener Seite gibt es ab drei Restaurants. Vorher findet man Sie über die Suche.

## Was es bringt

Reservierungen aus dem Verzeichnis tragen die Quelle *Verzeichnis*. In den Statistiken sehen Sie, wie viele es sind. Sie zählen wie jede Online-Reservierung zu Ihrem Kontingent.`,
      },
      {
        slug: "tischaufsteller",
        title: "Tischaufsteller mit QR-Code",
        summary: "Eine Karte für den Tisch, die zur Buchungsseite führt.",
        body: `# Tischaufsteller mit QR-Code

Unter **Buchungsseite → Widgets** öffnet *Tischaufsteller mit QR-Code drucken* eine Seite im Format A4 mit Ihrem Logo und Ihrer Farbe. Drucken Sie sie ohne Skalierung und falten Sie sie einmal quer in der Mitte.

Der QR-Code führt zu Ihrer Buchungsseite, unter Ihrer eigenen Domain, wenn Sie eine haben. Läuft ein Treueprogramm, bei dem sich Gäste selbst anmelden können, steht daneben ein zweiter Code dafür.

> Wenn Sie die Web-Adresse Ihrer Buchungsseite ändern, führt der gedruckte Code noch zwölf Monate zur neuen Adresse. Drucken Sie die Karten danach neu.`,
      },
      {
        slug: "gutscheine",
        title: "Gutscheine verkaufen und einlösen",
        summary: "Im Restaurant verkaufen, in Teilen einlösen, verlorene ersetzen.",
        body: `# Gutscheine verkaufen und einlösen

Unter **Einstellungen → Gutscheine** schalten Sie den Verkauf ein und legen die Beträge fest. Danach steht *Gutscheine* im Menü.

## Verkaufen

Klicken Sie unter **Gutscheine** auf *Verkaufen*, geben Sie den Betrag ein und wählen Sie, wie bezahlt wurde. Danach drucken Sie den Gutschein aus.

Ein Gutschein gilt bis zum Ende des dritten Jahres nach dem Kauf, in allen Restaurants Ihrer Organisation.

## Einlösen

1. Scannen Sie unter **Gutscheine** den Code oder tippen Sie ihn ein.
2. Geben Sie den Betrag der Rechnung ein.
3. Klicken Sie auf *Einlösen*.

Was übrig ist, bleibt auf dem Gutschein. Bis 4 Uhr am nächsten Morgen können Sie eine Einlösung zurücknehmen.

## Gutschein verloren

Suchen Sie ihn mit der E-Mail-Adresse des Käufers und klicken Sie auf *Noch einmal senden*. Dabei können Inhaber und Manager einen neuen Code vergeben, der alte gilt dann nicht mehr.

## Für die Buchhaltung

Unter **Gutscheine** sehen Sie, wie viel an einem Tag auf allen Gutscheinen offen war. Offene Gutscheine sowie Verkäufe und Einlösungen laden Sie dort als CSV-Datei.`,
      },
    ],
  },

  {
    slug: "treueprogramm",
    title: "Treueprogramm",
    description:
      "Stempelkarten oder Punkte mit Apple & Google Wallet-Pässen.",
    icon: "Gift",
    articles: [
      {
        slug: "loyalty-konfigurieren",
        title: "Treueprogramm konfigurieren",
        summary:
          "Stempel oder Punkte, Belohnungen, Gültigkeit und Willkommensbonus.",
        body: `# Treueprogramm konfigurieren

Unter **Treueprogramm** richten Sie Ihr Treueprogramm ein und schalten es ein oder aus. Pro Restaurant gibt es genau ein Programm. Die Einstellungen stehen im Reiter *Programm*.

Das Treueprogramm ist in der Testphase enthalten. Danach ist es ein Add-on für ${LOYALTY_PRICE} pro Monat ${VAT_INCLUDED_SHORT} zusätzlich zum Tarif, das die Inhaberin oder der Inhaber unter **Einstellungen → Abrechnung** bucht. Was nach einer Kündigung des Add-ons gilt, steht unter [Abrechnung und Tarife](/dokumentation/billing).

## Belohnungsart wählen

- **Stempelkarte** – Ein Stempel pro Besuch. Nach einer vollen Karte gibt es die Belohnung. Wie viele Stempel dafür nötig sind, legen Sie fest.
- **Punkte** – Pro Besuch werden Punkte gutgeschrieben. Belohnungen kosten Punkte.

Gutschriften trägt immer Ihr Team ein, in der Team-App oder im Admin.

## Benennung

Unter *Benennung* geben Sie der Einheit einen eigenen Namen: statt *Stempel* oder *Punkte* z. B. *Stern / Sterne* oder *Krone / Kronen*. Der Name erscheint auf der Karte Ihrer Gäste.

## Belohnungen

Die Hauptbelohnung beschreiben Sie unter *Belohnung* mit Titel, Beschreibung und Bedingungen. Unter *Weitere Belohnungen und Gutscheine* legen Sie zusätzliche an:

- Titel und Beschreibung
- Art: *Stufe* (der Gast erreicht sie mit seinem Guthaben, Einlösen kostet nichts), *Einkauf* (die Kosten werden vom Guthaben abgezogen) oder *Gutschein* mit einem Code für die Kasse
- bei Gutscheinen die Art des Rabatts: Prozent, Betrag in Euro, Gratis-Artikel oder eine eigene Regel
- Gültigkeitszeitraum und die höchste Zahl der Einlösungen, insgesamt und pro Karte

## Gutschriften und Willkommensbonus

Unter *Gutschriften* legen Sie fest, wie oft eine Karte Guthaben bekommt (Pause zwischen zwei Gutschriften, Gutschriften pro Tag). Dort vergeben Sie auch einen *Willkommensbonus* für jede neue Karte, z. B. einen Stempel.

## Anmeldung und Gültigkeit

Gäste kommen auf zwei Wegen an eine Karte: Ihr Team gibt sie im Reiter *Ausgeben* aus, oder Gäste melden sich selbst auf der Anmeldeseite an. Deren Adresse steht unter *Anmeldung*. Unter *Gültigkeit* bestimmen Sie, nach wie vielen Monaten neue Karten ablaufen. Bleibt das Feld leer, laufen Karten nicht ab.`,
      },
      {
        slug: "wallet-paesse",
        title: "Apple und Google Wallet",
        summary:
          "Treuekarten in Apple Wallet und Google Wallet: hinzufügen, Aktualisierung und Aussehen.",
        body: `# Wallet-Pässe

Jede Treuekarte hat eine eigene Seite mit QR-Code. Den Link dorthin erhält der Gast per E-Mail. Von dieser Seite aus legt er die Karte als signierten Pass in Apple Wallet oder Google Wallet ab.

Steht im Reiter *Programm* unter *Erscheinungsbild* der Hinweis, dass Wallet-Pässe nicht eingerichtet sind, erhalten Gäste ihre Karte nur als Seite mit QR-Code.

## Apple Wallet

Nach dem Hinzufügen meldet sich das Gerät bei platzeo an. Ändert sich die Karte (neuer Stempel, Einlösung), benachrichtigt platzeo das Gerät, und der Pass aktualisiert sich von selbst.

## Google Wallet

Auch der Pass in Google Wallet wird bei jeder Änderung automatisch aktualisiert.

## Aussehen

Unter **Treueprogramm → Programm → Erscheinungsbild** stellen Sie ein:

- *Farbe der Karte* – Hintergrund der Kartenseite und der Pässe. Leer gilt die Farbe des Restaurants. Die Textfarbe wählt der Pass selbst.
- *Adresse des Logos* – erscheint im Pass für Google Wallet. Die Treueseiten zeigen das Logo des Restaurants, damit die Browser Ihrer Gäste keine Bilder von fremden Servern laden. Leer gilt auch im Pass das Logo des Restaurants. Der Pass für Apple Wallet zeigt den Namen des Restaurants.
- *Zeile auf der Karte* – ein kurzer Text auf der Kartenseite

Auf der Rückseite des Passes für Apple Wallet stehen die Beschreibung der Belohnung, Ihre Bedingungen sowie Telefon und Adresse des Restaurants.`,
      },
      {
        slug: "stempel-buchen",
        title: "Stempel und Einlösungen im Service",
        summary:
          "Wie das Personal am Tisch Stempel vergibt und Belohnungen einlöst.",
        body: `# Stempeln und Einlösen

## Mit der Team-App

Auf dem Startbildschirm der Team-App steht die Schaltfläche *QR-Code scannen*. Das Gerät öffnet die Kamera, der Gast zeigt den QR-Code seiner Karte: im Wallet-Pass oder auf der Kartenseite. Ist der Code nicht lesbar, lässt er sich von Hand eingeben.

- Nach dem Scan sehen Sie die Karte mit dem aktuellen Stand an Stempeln oder Punkten.
- *1 Stempel eintragen* oder *Punkte gutschreiben* – schreibt einen Besuch gut.
- *Einlösen* neben einer Belohnung – löst sie ein. Unter jeder Belohnung steht, was das Einlösen von der Karte nimmt.

Ob ein Gerät gutschreiben und einlösen darf, hängt von der Rolle der Person und dem Umfang des Geräts ab. Die Rolle Service darf scannen und stempeln, aber nicht einlösen.

## Im Admin

Unter **Treueprogramm → Einlösen** suchen Sie nach Kartennummer oder Name und schreiben gut oder lösen ein. Das hilft, wenn der Gast sein Handy nicht dabei hat. Alle Karten finden Sie im Reiter *Karten*. Inhaber und Manager können dort außerdem unter *Guthaben korrigieren* Stempel oder Punkte hinzufügen oder abziehen.

## Karte sperren

Soll eine Karte nicht mehr gelten, etwa weil der Gast sie verloren hat, öffnen Sie sie im Reiter *Karten* und wählen *Sperren*. Eine gesperrte Karte kann nichts mehr sammeln oder einlösen. Guthaben und Verlauf bleiben gespeichert, und mit *Freigeben* gilt die Karte wieder.

Einzeln gelöscht wird eine Karte nicht. Alle Daten eines Gastes samt Karte entfernen Sie mit *Gast löschen* unter **Gäste** (siehe [DSGVO: Export und Löschung](/dokumentation/dsgvo-export-loeschung)).

## Protokoll

Jede Gutschrift, Einlösung und Korrektur wird gespeichert. Die Summen je Zeitraum sehen Sie unter **Auswertung → Treueprogramm**. Den Verlauf einer einzelnen Karte enthält der Datenexport des Gastes unter **Gäste**.`,
      },
    ],
  },

  {
    slug: "staff-app",
    title: "Team-App",
    description:
      "App für Android-Handys und -Tablets: Reservierungen, Tische und Treuekarten im Service.",
    icon: "Smartphone",
    articles: [
      {
        slug: "staff-app-installieren",
        title: "Team-App installieren",
        summary:
          "Android-App installieren und Geräte per QR-Code anmelden.",
        body: `# Team-App installieren

Die Team-App gibt es für Android, für Handys und Tablets. Auf einem iPad nutzen Sie platzeo im Browser. Die App ist für den Service gebaut: große Schaltflächen, schnelle Bedienung mit dem Finger.

## Installation

[[mit-google-play]]
Die App installieren Sie aus Google Play: [Team-App bei Google Play]({{google-play-url}}). Öffnen Sie den Link auf dem Handy oder Tablet, auf dem die App laufen soll. Denselben Link finden Sie im Admin unter **Einstellungen → Team-App**.
[[ohne-google-play]]
Die App wird als Installationsdatei (APK) auf dem Gerät installiert. Im Admin gibt es dafür keinen Download. Die Datei erhalten Sie über den [Support](/support).
[[/google-play]]

## Gerät anmelden

Ein Gerät wird immer für eine Person aus Ihrem Team angemeldet und arbeitet mit deren Rolle.

1. Öffnen Sie im Admin **Einstellungen → Team-App** und wählen Sie die Person aus dem Team.
2. Klicken Sie auf *Neues Gerät anmelden* und legen Sie fest, was das Gerät darf: *Service*, *Empfang*, *Leitung* oder eine eigene Auswahl. Vorgewählt ist *Empfang*.
3. *QR-Code erzeugen* zeigt einen Code, der 5 Minuten gültig ist.
4. Wählen Sie in der App *Mit QR-Code anmelden* und scannen Sie den Code. Ohne Kamera kopieren Sie im Admin den Link (*Link kopieren*) und geben ihn in der App unter *Login-Link von Hand eingeben* ein.

Eine Anmeldung mit E-Mail und Passwort hat die App nicht. Ein Gerät bekommt nie Zugriff auf Abrechnung, API-Schlüssel, Webhooks, Team, Rollen oder Einstellungen, auch wenn die Person selbst diese Rechte hat.

## Geräte verwalten

Unter **Einstellungen → Team-App** sehen Sie zu jeder Person ihre Geräte mit Name, Modell, letzter Aktivität und Umfang. Pro Gerät können Sie die Rechte ändern, die Sitzungen ansehen, es umbenennen, neu anmelden, abmelden, sperren oder entfernen. Geht ein Gerät verloren, sperren Sie es: Es wird sofort abgemeldet und lässt sich erst nach dem Entsperren wieder anmelden.`,
      },
      {
        slug: "staff-app-screens",
        title: "Funktionen der Team-App",
        summary:
          "Start, Kalender, Reservierungen, Tische, Gäste und QR-Scanner.",
        body: `# Funktionen der Team-App

Die App hat vier Reiter: *Start*, *Kalender*, *Reservierungen* und *Tische*. Weitere Bereiche stehen im Menü. Was ein Gerät zeigt und darf, richtet sich nach seinem Umfang: Ein Gerät mit dem Umfang *Service* sieht zum Beispiel nur den heutigen Tag und keine Kontaktdaten der Gäste.

## Start

Kennzahlen des Tages (Reservierungen, Gäste, freie Tische, offene Anfragen), die nächsten Reservierungen und vier Schnellaktionen: *Walk-in*, *Reservierung*, *Gast suchen* und *QR-Code scannen*.

## Reservierungen

Liste mit den Filtern *Heute*, *Demnächst* und *Gestern*, einem Filter nach Status und einer Suche. Ein Tipp auf eine Reservierung öffnet die Details mit den Aktionen: bestätigen, an den Tisch setzen, abschließen, absagen und No-Show.

## Tische

Liste aller Tische mit ihrem Status, dazu der *Raumplan*. Ein Tipp auf einen Tisch zeigt, wer dort sitzt und wer als Nächstes kommt. Dort ändern Sie auch den Status des Tisches.

## Kalender

Monatsübersicht mit den Reservierungen pro Tag. Ein Tipp auf einen Tag zeigt dessen Reservierungen.

## Gäste

Suche nach Name, E-Mail oder Telefon. Das Profil zeigt Reservierungen, No-Shows, Kontaktdaten, Treuekarte und Notizen.

## Weitere Bereiche im Menü

*Aktivitäten* (Buchungen von Billard, Dart und Ähnlichem), *Schichtübergabe* (was heute war und was noch offen ist, auch zum Drucken), die *Einstellungen* der App und *Mit anderem QR-Code anmelden*.

## QR-Code scannen

Der Scanner liest den QR-Code einer Treuekarte und zeigt die Karte zum Stempeln oder Einlösen. Der Code lässt sich auch von Hand eingeben.

## Ab Version 1.2.0

- *Gutscheine*: Der Scanner liest auch Gutscheine. Die App zeigt, was noch darauf ist, Sie geben den Betrag der Rechnung ein.
- *Einlass*: Der Scanner prüft Tickets für Veranstaltungen und sagt, wer schon da ist.
- *Warteliste*: Sie steht beim jeweiligen Tag. Sie bieten einen Tisch an und nehmen das Angebot für den Gast an, wenn er am Telefon zusagt.
- *Änderungswünsche*: Möchte ein Gast Tag, Uhrzeit oder Personenzahl ändern, nehmen Sie es in den Details an oder lehnen es ab.
- *Ohne Verbindung*: Die Reservierungen von heute bleiben bis zu 24 Stunden lesbar.

Ihre Version steht in den *Einstellungen* der App.`,
      },
    ],
  },

  {
    slug: "embed",
    title: "Embed & Widget",
    description: "Die Buchung auf Ihrer eigenen Website integrieren.",
    icon: "Code2",
    articles: [
      {
        slug: "iframe-embed",
        title: "iFrame-Embed einbauen",
        summary:
          "Die Buchungsseite als iFrame einbinden – mit automatischer Höhe und Theming per URL-Parameter.",
        body: `# iFrame-Embed

Ihre gehostete Buchungsseite liegt unter \`https://ihr-slug.platzeo.de\`. Für das Einbinden in Ihre eigene Website gibt es eine Variante zum Einbetten: \`https://ihr-slug.platzeo.de/embed\`.

> Ersetzen Sie \`ihr-slug\` überall durch den Slug Ihres Restaurants. Der Code unter **Buchungsseite → Widgets** ist die kürzere Variante mit dem [JavaScript-Widget](/dokumentation/js-widget).

## Snippet

\`\`\`
<iframe
  data-platzeo-embed
  src="https://ihr-slug.platzeo.de/embed?id=reservierung&theme=auto"
  title="Reservierung"
  style="width:100%;border:0;min-height:560px"></iframe>
<script async src="https://www.platzeo.de/widget.js"></script>
\`\`\`

Das Attribut \`data-platzeo-embed\` sorgt dafür, dass \`widget.js\` den iFrame erkennt und die **Höhe automatisch anpasst** – in jedem Schritt der Buchung, ohne Scrollbalken im iFrame. Die \`min-height\` im Snippet hält nur den Platz frei, bis der iFrame seine Höhe meldet; danach ist er so hoch wie sein Inhalt.

Ohne das Skript bleibt die Höhe fest. Das Formular ist je nach Schritt und Bildschirmbreite zwischen etwa 900 und 1400 px hoch; was nicht in eine feste Höhe passt, scrollt im iFrame.

Laden Sie \`widget.js\` von platzeo.de und nicht als Kopie von Ihrem eigenen Server.

Geben Sie dem iFrame mindestens 340 px Breite. In einer schmaleren Spalte passt das Formular weiter ohne Scrollen zur Seite, die Tage im Kalender sind dann aber schmaler als 40 px und mit dem Finger schlechter zu treffen. Mit \`seamless=1\` liegt diese Grenze bei 300 px.

## URL-Parameter

Alle Parameter sind optional und werden an \`/embed?…\` angehängt. Groß- und Kleinschreibung der Werte spielt keine Rolle.

- \`id\` – Instanz-Kennung, wird in allen Events mitgeschickt. Je Seite eindeutig und höchstens 64 Zeichen lang. Fehlt sie, vergibt \`widget.js\` eine (\`platzeo-1\`, \`platzeo-2\`, …).
- \`theme\` – \`light\`, \`dark\` oder \`auto\` (folgt der Systemeinstellung des Gastes)
- \`primary\` – sechsstellige Hex-Farbe wie \`14422b\`, überschreibt Ihre Primärfarbe. Schreiben Sie sie in der Adresse ohne \`#\`: Mit einem \`#\` endet dort der Teil, den der Browser an den Server sendet. Andere Schreibweisen werden ignoriert, ebenso eine Farbe, die sich vom Hintergrund des Formulars nicht abhebt (etwa Weiß im hellen Theme).
- \`lang\` – \`de\` oder \`en\`, überschreibt die Sprache der Buchungsseite
- \`compact=1\` – blendet den Kopfbereich (Logo, Willkommenstext, Adresse) aus
- \`seamless=1\` – transparenter Hintergrund ohne Karte und Schatten, fügt sich in Ihr Layout ein. Welches Theme der iFrame dann nimmt, steht unten unter *Theming*.
- \`sections\` – zeigt unter dem Tischformular zusätzlich \`activities\` (Ihre Aktivitäten), \`events\` (Ihre Veranstaltungen) oder beides: \`sections=activities,events\` oder \`sections=all\`. Ohne den Parameter zeigt der iFrame nur das Tischformular. Anmeldung und Buchung öffnen sich im iFrame an Ort und Stelle.

Beispiel: \`https://ihr-slug.platzeo.de/embed?lang=en&theme=dark&compact=1\`

## Events

\`widget.js\` löst auf \`document\` zwei Events aus, z. B. für Analytics oder eigene Dankeseiten:

\`\`\`
document.addEventListener("platzeo:booking-confirmed", (e) => {
  // e.detail = { id: "reservierung", slug: "ihr-slug", step: "done", status: "confirmed", partySize: 4 }
  // status: "confirmed" | "pending" | "unverified"
});

document.addEventListener("platzeo:step-changed", (e) => {
  // e.detail = { id, slug, step, partySize }
  // step: "datetime" | "guest" | "confirm" | "done"
});
\`\`\`

\`platzeo:step-changed\` kommt beim Laden des Formulars mit \`datetime\` und danach bei jedem Schritt. Nimmt Ihr Restaurant gerade keine Online-Buchungen an, zeigt der iFrame einen Hinweis statt des Formulars und löst kein Event aus.

\`platzeo:booking-confirmed\` kommt, sobald der Gast das Formular abgeschickt hat, auch wenn die Reservierung noch nicht fest ist. \`status\` sagt, was der Gast jetzt hat:

- \`confirmed\` – eine bestätigte Reservierung
- \`pending\` – eine Anfrage, die Sie noch annehmen müssen
- \`unverified\` – der Gast muss erst seine E-Mail-Adresse bestätigen

Soll Ihre Statistik nur feste Buchungen zählen, werten Sie \`status === "confirmed"\` aus.

\`partySize\` ist die Personenzahl. Wie Sie die Events an Google Analytics, Matomo oder das Meta-Pixel geben, steht im Artikel *JavaScript-Widget*.

Der Zurück-Button des Browsers führt im Formular einen Schritt zurück. Ist die Buchung abgeschickt, führt er wieder zur vorherigen Seite.

## Theming

Der iFrame verwendet Ihr komplettes Design aus dem Admin (Farben, Schrift, Ecken, eigenes CSS). Über \`primary\`, \`theme\` und \`seamless\` passen Sie die Darstellung pro Einbindung an, ohne die Einstellungen im Admin zu ändern.

Mit \`seamless=1\` ist der Hintergrund des iFrames durchsichtig, die Schrift steht also auf dem Hintergrund Ihrer Website. Das Theme folgt dann nicht dem Gerät des Gastes, sondern Ihrer Seite:

- Mit \`widget.js\` auf der Seite (wie im Snippet oben) erkennt das Skript, ob der Hintergrund hinter dem iFrame hell oder dunkel ist, und der iFrame nimmt das passende Theme.
- Ohne \`widget.js\` sieht der iFrame Ihre Seite nicht. Er nimmt das helle Theme, auch bei \`theme=auto\`. Hat Ihre Website einen dunklen Hintergrund, geben Sie \`theme=dark\` an.
- Ist das Theme Ihrer Buchungsseite dunkel und die Adresse nennt keines, behält der iFrame ohne \`widget.js\` seinen dunklen Hintergrund. Helle Schrift auf einer Seite, die er nicht kennt, wäre oft nicht lesbar. Mit \`theme=dark\` oder \`theme=light\` ist er immer durchsichtig.

Die Erkennung liest Hintergrundfarben und Farbverläufe. Ein Hintergrundbild ohne Hintergrundfarbe auf demselben Element und ein Verlauf von hell nach dunkel gelten als unbekannt: Das Formular behält dann seinen eigenen Hintergrund, und \`widget.js\` meldet das in der Browser-Konsole. Geben Sie in diesem Fall \`theme=light\` oder \`theme=dark\` an.

Deklariert Ihre Website \`color-scheme: dark\`, legt der Browser unter einen iFrame ohne \`widget.js\` eine weiße Fläche. Ergänzen Sie dann \`color-scheme:light\` im \`style\` des iFrames.

## Content-Security-Policy

Setzt Ihre Website eine Content-Security-Policy, braucht sie zwei Einträge: \`script-src https://www.platzeo.de\` für das Skript und \`frame-src https://ihr-slug.platzeo.de\` für den iFrame. Blockiert die Policy den iFrame, zeigt \`widget.js\` an seiner Stelle einen Link zu Ihrer Buchungsseite.

## Fehlerbehebung

- Der iFrame zeigt *Buchung derzeit nicht verfügbar*? Dann ist die Online-Buchung im Admin ausgeschaltet oder pausiert, oder der Slug in der Adresse stimmt nicht.
- Der iFrame hat einen Scrollbalken? Dann fehlt \`widget.js\` oder das Attribut \`data-platzeo-embed\`.`,
      },
      {
        slug: "js-widget",
        title: "JavaScript-Widget",
        summary:
          "Zwei Zeilen HTML: das Widget setzt die Buchungsseite als iFrame in Ihre Seite und passt die Höhe automatisch an.",
        body: `# JavaScript-Widget

Das Widget bindet die Buchungsseite an einer beliebigen Stelle Ihrer Website ein. Es lädt \`https://ihr-slug.platzeo.de/embed\` in einen iFrame, kümmert sich um die **automatische Höhe** und stellt Events bereit.

## Snippet

\`\`\`
<div data-platzeo-booking="ihr-slug"></div>
<script async src="https://www.platzeo.de/widget.js"></script>
\`\`\`

Fertig. Das Skript sucht beim Laden alle Elemente mit \`data-platzeo-booking\` und setzt dort Ihre Buchungsseite als iFrame ein. Mehrere Widgets auf einer Seite sind möglich.

Laden Sie das Skript von platzeo.de und nicht als Kopie von Ihrem eigenen Server oder aus einem Bundle: Es sucht die Buchungsseite neben der Adresse, von der es geladen wurde, und eine Kopie erhält keine Korrekturen. Setzen Sie deshalb auch kein \`integrity\`-Attribut.

Der Slug besteht aus Kleinbuchstaben, Ziffern und Bindestrichen. Bei jedem anderen Wert bindet das Skript nichts ein und meldet das in der Browser-Konsole.

Das Widget ist so breit wie das \`<div>\`. Geben Sie ihm mindestens 340 px. In einer schmaleren Spalte passt das Formular weiter ohne Scrollen zur Seite, die Tage im Kalender sind dann aber schmaler als 40 px und mit dem Finger schlechter zu treffen. Mit \`data-seamless="1"\` liegt diese Grenze bei 300 px.

## Konfiguration

Optionen als \`data\`-Attribute auf dem \`<div>\`. Groß- und Kleinschreibung der Werte spielt keine Rolle.

- \`data-theme\` – \`light\`, \`dark\` oder \`auto\` (folgt der Systemeinstellung des Gastes)
- \`data-primary\` – sechsstellige Hex-Farbe wie \`#14422b\`, überschreibt Ihre Primärfarbe. Andere Schreibweisen werden ignoriert, ebenso eine Farbe, die sich vom Hintergrund des Formulars nicht abhebt (etwa Weiß im hellen Theme).
- \`data-lang\` – \`de\` oder \`en\`. Ohne Angabe gilt die Sprache Ihrer Buchungsseite.
- \`data-compact="1"\` – blendet den Kopfbereich (Logo, Willkommenstext, Adresse) aus
- \`data-seamless="1"\` – transparenter Hintergrund ohne Karte, fügt sich in Ihr Layout ein. Das Theme richtet sich dann nach dem Hintergrund Ihrer Seite (dunkle Seite, dunkles Theme) und nicht nach dem Gerät des Gastes. Mit \`data-theme="light"\` oder \`"dark"\` legen Sie es selbst fest. Das Skript liest dafür Hintergrundfarben und Farbverläufe. Bei einem Hintergrundbild ohne Hintergrundfarbe oder einem Verlauf von hell nach dunkel kann es nicht entscheiden: Das Widget behält dann seinen eigenen Hintergrund und meldet das in der Browser-Konsole, bis Sie \`data-theme\` angeben.
- \`data-sections\` – zeigt unter dem Tischformular zusätzlich Ihre Aktivitäten (\`activities\`), Ihre Veranstaltungen (\`events\`) oder beides (\`activities,events\` oder \`all\`). Standard: nur das Tischformular.
- \`data-id\` – Instanz-Kennung, wird in Events mitgeschickt (Standard: \`platzeo-1\`, \`platzeo-2\`, …). Je Seite eindeutig und höchstens 64 Zeichen lang.
- \`data-min-height\` – Höhe in px, bevor die erste Höhenmeldung eintrifft (Standard: \`560\`). Danach ist das Widget so hoch wie sein Inhalt.
- \`data-scroll-offset\` – Platz in px, der oben frei bleibt, wenn die Seite nach einem Schritt an den Anfang des Formulars springt. Eine Kopfzeile, die beim Scrollen stehen bleibt, erkennt das Widget in der Regel selbst; \`scroll-margin-top\` auf dem \`<div>\` wirkt genauso.

Beispiel:

\`\`\`
<div data-platzeo-booking="ihr-slug"
     data-theme="auto"
     data-primary="#14422b"
     data-lang="en"
     data-compact="1"></div>
<script async src="https://www.platzeo.de/widget.js"></script>
\`\`\`

## JavaScript-API

Für dynamisch gerenderte Seiten (SPA, Tabs, Modals) steht \`window.Platzeo\` bereit:

\`\`\`
// Widget in ein Element mounten (Element oder CSS-Selektor).
// Ein zweiter Aufruf für dasselbe Element ersetzt das Widget.
Platzeo.mount("#reservierung", "ihr-slug", {
  theme: "auto",
  primary: "#14422b",
  lang: "de",
  compact: false,
  seamless: false,
  sections: "events",
  id: "reservierung",
  minHeight: 560,
  scrollOffset: 80,
});

// Widget wieder entfernen
Platzeo.unmount("#reservierung");

// Neu hinzugefügte data-platzeo-booking-Elemente einsammeln
Platzeo.refresh();
\`\`\`

Das Skript lädt asynchron, \`window.Platzeo\` gibt es also erst, wenn es gelaufen ist. Über \`window.platzeoReady\` läuft Ihr Code, sobald das Widget bereit ist, egal ob er vor oder nach dem Skript steht:

\`\`\`
<div id="reservierung"></div>
<script>
  (window.platzeoReady = window.platzeoReady || []).push(function (Platzeo) {
    Platzeo.mount("#reservierung", "ihr-slug");
  });
</script>
<script async src="https://www.platzeo.de/widget.js"></script>
\`\`\`

## Events abonnieren

Das Widget löst auf \`document\` zwei Events aus – z. B. für Analytics oder eine eigene Dankeseite:

\`\`\`
document.addEventListener("platzeo:booking-confirmed", (e) => {
  // e.detail = { id: "reservierung", slug: "ihr-slug", step: "done", status: "confirmed", partySize: 4 }
  // status: "confirmed" | "pending" | "unverified"
});

document.addEventListener("platzeo:step-changed", (e) => {
  // e.detail = { id, slug, step, partySize }
  // step: "datetime" | "guest" | "confirm" | "done"
});
\`\`\`

\`platzeo:step-changed\` kommt beim Laden des Formulars mit \`datetime\` und danach bei jedem Schritt. Nimmt Ihr Restaurant gerade keine Online-Buchungen an, zeigt das Widget einen Hinweis statt des Formulars und löst kein Event aus.

\`platzeo:booking-confirmed\` kommt, sobald der Gast das Formular abgeschickt hat, auch wenn die Reservierung noch nicht fest ist. \`status\` sagt, was der Gast jetzt hat:

- \`confirmed\` – eine bestätigte Reservierung
- \`pending\` – eine Anfrage, die Sie noch annehmen müssen
- \`unverified\` – der Gast muss erst seine E-Mail-Adresse bestätigen

Soll Ihre Statistik nur feste Buchungen zählen, werten Sie \`status === "confirmed"\` aus.

\`partySize\` ist die Personenzahl. Beim ersten \`platzeo:step-changed\` fehlt sie noch. Name und Kontaktdaten des Gastes stehen nie in einem Event.

### An die eigene Statistik geben

Benutzt Ihre Website Google Analytics, zählt dieser Code die Reservierungen dort mit. Es gilt die Einwilligung, die Ihre Website ohnehin einholt:

\`\`\`
document.addEventListener("platzeo:step-changed", (e) => {
  if (e.detail.step === "guest") gtag("event", "reservation_time_chosen", { party_size: e.detail.partySize });
});
document.addEventListener("platzeo:booking-confirmed", (e) => {
  gtag("event", "reservation_booked", { party_size: e.detail.partySize, status: e.detail.status });
});
\`\`\`

Mit Matomo schreiben Sie statt \`gtag(…)\` zum Beispiel \`_paq.push(["trackEvent", "Reservierung", "Reserviert", e.detail.status, e.detail.partySize])\`, mit dem Meta-Pixel \`fbq("track", "Schedule")\`.

Der Zurück-Button des Browsers führt im Formular einen Schritt zurück. Ist die Buchung abgeschickt, führt er wieder zur vorherigen Seite.

## Content-Security-Policy

Setzt Ihre Website eine Content-Security-Policy, braucht sie zwei Einträge: \`script-src https://www.platzeo.de\` für das Skript und \`frame-src https://ihr-slug.platzeo.de\` für den iFrame (für mehrere Restaurants: \`https://*.platzeo.de\`). Blockiert die Policy den iFrame, zeigt das Widget an seiner Stelle einen Link zu Ihrer Buchungsseite. Blockiert sie das Skript, bleibt das \`<div>\` leer.

## Eigener iFrame?

Wenn Sie den iFrame selbst schreiben möchten, ergänzen Sie \`data-platzeo-embed\` – dann übernimmt \`widget.js\` Höhe und Events auch dort. Details im Artikel *iFrame-Embed einbauen*.`,
      },
      {
        slug: "website-wix",
        title: "Reservierungsformular in Wix",
        summary: "Das Reservierungsformular auf einer Wix-Website.",
        body: `# Reservierungsformular in Wix

Wix zeigt fremde Formulare in einem Rahmen mit fester Höhe. Deshalb binden Sie hier die Adresse des Formulars ein und nicht den Code.

1. Öffnen Sie in platzeo **Buchungsseite → Widgets** und kopieren Sie den *Link zur Buchungsseite*, zum Beispiel https://ihr-slug.platzeo.de.
2. Öffnen Sie Ihre Website im Wix Editor und klicken Sie auf *Elemente hinzufügen*, dann *Code einbetten* und *Website einbetten*. Im Editor *Harmony* finden Sie es unter *Hinzufügen*, *Weitere Optionen*, *Einbetten*.
3. Tragen Sie als Adresse Ihren Buchungslink mit dem Zusatz *embed* ein: https://ihr-slug.platzeo.de/embed
4. Ziehen Sie den Rahmen auf etwa 1200 Pixel Höhe und mindestens 340 Pixel Breite. Stellen Sie in der mobilen Ansicht 1400 Pixel Höhe ein.
5. Veröffentlichen Sie die Website.

Was nicht in den Rahmen passt, lässt sich darin scrollen.

Rufen Sie die Seite danach auf und wählen Sie einen Tag. Sehen Sie freie Zeiten, ist alles eingerichtet.

## Nur ein Button

Ein Button *Tisch reservieren*, der auf Ihren Direkten Buchungslink führt, funktioniert in jedem Tarif und auf jeder Seite.`,
      },
      {
        slug: "website-squarespace",
        title: "Reservierungsformular in Squarespace",
        summary: "Das Reservierungsformular auf einer Squarespace-Website.",
        body: `# Reservierungsformular in Squarespace

Squarespace führt fremden Code ab dem Tarif *Core* aus. Im Tarif *Basic* nehmen Sie den Button, siehe unten.

1. Öffnen Sie in platzeo **Buchungsseite → Widgets** und klicken Sie unter *Formular auf Ihrer Website* auf *Code kopieren*.

![Der Code unter „Formular auf Ihrer Website“ in platzeo](/photos/help-widget-code.webp)
2. Bearbeiten Sie in Squarespace die Seite und klicken Sie auf *Block hinzufügen*, dann *Code*.
3. Wählen Sie im Block die Art *HTML*, löschen Sie den Beispieltext und fügen Sie den Code ein.
4. Speichern Sie die Seite.

Solange Sie angemeldet sind, zeigt Squarespace an der Stelle des Formulars oft nur einen Hinweis. Öffnen Sie die Seite in einem privaten Fenster, um sie wie ein Gast zu sehen.

Rufen Sie die Seite danach auf und wählen Sie einen Tag. Sehen Sie freie Zeiten, ist alles eingerichtet.

## Nur ein Button

Ein Button *Tisch reservieren*, der auf Ihren Direkten Buchungslink führt, funktioniert in jedem Tarif und auf jeder Seite.`,
      },
      {
        slug: "website-jimdo",
        title: "Reservierungsformular in Jimdo",
        summary: "Das Reservierungsformular auf einer Jimdo-Website.",
        body: `# Reservierungsformular in Jimdo

Mit dem *Jimdo Creator* zeigen Sie das Formular direkt auf der Seite. Der neuere Baukasten von Jimdo (früher *Dolphin*) hat kein Element für eigenen Code. Dort nehmen Sie den Button, siehe unten.

## Jimdo Creator

1. Öffnen Sie in platzeo **Buchungsseite → Widgets** und klicken Sie unter *Formular auf Ihrer Website* auf *Code kopieren*.

![Der Code unter „Formular auf Ihrer Website“ in platzeo](/photos/help-widget-code.webp)
2. Klicken Sie in Jimdo an der gewünschten Stelle auf *Inhalt hinzufügen*, dann *Weitere Inhalte & Add-ons* und *Widget/HTML*.
3. Fügen Sie den Code ein und speichern Sie.

Das Formular erscheint in der Ansicht, nicht beim Bearbeiten.

Rufen Sie die Seite danach auf und wählen Sie einen Tag. Sehen Sie freie Zeiten, ist alles eingerichtet.

## Nur ein Button

Ein Button *Tisch reservieren*, der auf Ihren Direkten Buchungslink führt, funktioniert in jedem Tarif und auf jeder Seite.`,
      },
      {
        slug: "website-webflow",
        title: "Reservierungsformular in Webflow",
        summary: "Das Reservierungsformular auf einer Webflow-Website.",
        body: `# Reservierungsformular in Webflow

Eigenen Code erlaubt Webflow mit einem bezahlten Site-Plan oder Workspace. Mit dem kostenlosen Plan nehmen Sie den Button, siehe unten.

1. Öffnen Sie in platzeo **Buchungsseite → Widgets** und klicken Sie unter *Formular auf Ihrer Website* auf *Code kopieren*.

![Der Code unter „Formular auf Ihrer Website“ in platzeo](/photos/help-widget-code.webp)
2. Ziehen Sie im Webflow Designer aus *Add elements* das Element *Code Embed* an die gewünschte Stelle.
3. Fügen Sie den Code ein und klicken Sie auf *Save & Close*. Das Element braucht mindestens 340 Pixel Breite.
4. Veröffentlichen Sie die Website mit *Publish*.

Im Designer steht an der Stelle nur ein Platzhalter.

Rufen Sie die Seite danach auf und wählen Sie einen Tag. Sehen Sie freie Zeiten, ist alles eingerichtet.

## Nur ein Button

Ein Button *Tisch reservieren*, der auf Ihren Direkten Buchungslink führt, funktioniert in jedem Tarif und auf jeder Seite.`,
      },
      {
        slug: "website-shopify",
        title: "Reservierungsformular in Shopify",
        summary: "Das Reservierungsformular in einem Shopify-Shop.",
        body: `# Reservierungsformular in Shopify

1. Öffnen Sie in platzeo **Buchungsseite → Widgets** und klicken Sie unter *Formular auf Ihrer Website* auf *Code kopieren*.

![Der Code unter „Formular auf Ihrer Website“ in platzeo](/photos/help-widget-code.webp)
2. Legen Sie in Shopify unter *Onlineshop*, *Seiten* eine Seite *Reservieren* an.
3. Öffnen Sie *Onlineshop*, *Themes*, *Anpassen*. Wählen Sie oben im Menü *Seiten* und dann *Vorlage erstellen*, damit das Formular nur auf dieser Seite steht.
4. Klicken Sie im Bereich *Vorlage* auf *Abschnitt hinzufügen* und wählen Sie *Benutzerdefiniertes Liquid*.
5. Fügen Sie den Code ein und speichern Sie.
6. Wählen Sie bei der Seite *Reservieren* unter *Theme-Vorlage* die neue Vorlage.

In den Text der Seite selbst passt der Code nicht, Shopify entfernt ihn dort. Wechseln Sie das Theme, fügen Sie den Abschnitt neu ein.

Rufen Sie die Seite danach auf und wählen Sie einen Tag. Sehen Sie freie Zeiten, ist alles eingerichtet.

## Nur ein Button

Ein Button *Tisch reservieren*, der auf Ihren Direkten Buchungslink führt, funktioniert in jedem Tarif und auf jeder Seite.`,
      },
      {
        slug: "website-ionos",
        title: "Reservierungsformular in IONOS",
        summary: "Das Reservierungsformular auf einer Website mit IONOS MyWebsite Now.",
        body: `# Reservierungsformular in IONOS MyWebsite Now

Das Modul für eigenen Code gibt es nicht in jedem Tarif. Fehlt es bei Ihnen, nehmen Sie den Button, siehe unten.

1. Öffnen Sie in platzeo **Buchungsseite → Widgets** und klicken Sie unter *Formular auf Ihrer Website* auf *Code kopieren*.

![Der Code unter „Formular auf Ihrer Website“ in platzeo](/photos/help-widget-code.webp)
2. Öffnen Sie in IONOS die Seite im Editor und ziehen Sie unter *Inhalte* das Modul *HTML* an die gewünschte Stelle.
3. Klicken Sie auf den Platzhalter und fügen Sie den Code in das Feld *Code* ein.
4. Wählen Sie *Keine Einwilligung erforderlich*. Das Formular setzt keine Cookies. Mit der anderen Einstellung sehen Gäste es erst, wenn sie zugestimmt haben.
5. Veröffentlichen Sie die Website.

Rufen Sie die Seite danach auf und wählen Sie einen Tag. Sehen Sie freie Zeiten, ist alles eingerichtet.

## Nur ein Button

Ein Button *Tisch reservieren*, der auf Ihren Direkten Buchungslink führt, funktioniert in jedem Tarif und auf jeder Seite.`,
      },
      {
        slug: "website-joomla",
        title: "Reservierungsformular in Joomla",
        summary: "Das Reservierungsformular in Beiträgen und Modulen von Joomla 6.",
        body: `# Reservierungsformular in Joomla

Für Joomla 6 gibt es ein Plugin: [platzeo-joomla.zip](/platzeo-joomla.zip)

1. Öffnen Sie in Joomla *System*, *Erweiterungen* unter *Installieren* und laden Sie die Datei hoch.
2. Öffnen Sie *System*, *Plugins* und dort *Inhalt - platzeo Reservierung*.
3. Tragen Sie den Namen Ihres Restaurants bei platzeo ein. Es ist der Anfang Ihres Buchungslinks: bei https://alte-muehle.platzeo.de ist es *alte-muehle*.
4. Stellen Sie den Status auf *Aktiviert* und speichern Sie. Neue Versionen zeigt Joomla unter *System*, *Aktualisieren* an.
5. Schreiben Sie in einem Beitrag an die gewünschte Stelle:

\`\`\`
{platzeo}
\`\`\`

In einem Modul *Eigenes Modul* geht es genauso, wenn Sie dort *Inhalte vorbereiten* einschalten.

Haben Sie mehrere Restaurants, schreiben Sie den Namen dazu:

\`\`\`
{platzeo alte-muehle}
\`\`\`

Rufen Sie die Seite danach auf und wählen Sie einen Tag. Sehen Sie freie Zeiten, ist alles eingerichtet.`,
      },
      {
        slug: "website-typo3",
        title: "Reservierungsformular in TYPO3",
        summary: "Das Reservierungsformular als Inhaltselement in TYPO3 13 und 14.",
        body: `# Reservierungsformular in TYPO3

Für TYPO3 13.4 und 14.3 gibt es eine Erweiterung: [platzeo_booking_1.0.1.zip](/platzeo_booking_1.0.1.zip)

## Installieren

- **Mit Composer:** Entpacken Sie die Datei in Ihrem Projekt nach *packages/platzeo_booking* und führen Sie die Befehle unten aus.
- **Ohne Composer:** Laden Sie die Datei unter *Erweiterungen* hoch. Lassen Sie den Dateinamen, wie er ist, TYPO3 liest daraus Name und Version.

\`\`\`
composer config repositories.platzeo path packages/platzeo_booking
composer require platzeo/typo3-booking:@dev
vendor/bin/typo3 extension:setup
\`\`\`

## Einbauen

1. Klicken Sie auf der Seite auf *Inhalt* und wählen Sie unter *Formulare* das Element *platzeo Reservierung*.
2. Tragen Sie den Namen Ihres Restaurants bei platzeo ein. Es ist der Anfang Ihres Buchungslinks: bei https://alte-muehle.platzeo.de ist es *alte-muehle*.
3. Speichern Sie.

Rufen Sie die Seite danach auf und wählen Sie einen Tag. Sehen Sie freie Zeiten, ist alles eingerichtet.`,
      },
      {
        slug: "wordpress-plugin",
        title: "WordPress-Plugin",
        summary:
          "Vier Gutenberg-Blöcke und vier Shortcodes für Ihre WordPress-Website.",
        body: `# WordPress-Plugin

Das Plugin *platzeo Reservations* ergänzt WordPress um vier Gutenberg-Blöcke und vier Shortcodes. Die aktuelle Version ist 1.3.2. Sie braucht WordPress ab 6.3 und PHP ab 8.0.

## Installation

1. Plugin von [/wordpress-plugin](/wordpress-plugin) herunterladen (ZIP).
2. In WordPress: *Plugins → Installieren → Plugin hochladen*.
3. Aktivieren.

## Restaurant verbinden

In WordPress unter *Einstellungen → platzeo Reservations* gibt es zwei Wege:

- **Mit platzeo verbinden** – Sie melden sich bei platzeo an und erlauben dem Plugin den Zugriff auf Ihr Restaurant (OAuth). Das können Inhaber und Manager. Die Verbindung sehen und trennen Sie später im platzeo-Admin unter **Einstellungen → Verbindungen → Verbundene Anwendungen**.
- **API-Schlüssel** – Sie erstellen im platzeo-Admin unter **Einstellungen → Verbindungen → API-Schlüssel** einen Schlüssel, der Restaurantprofil und freie Zeiten abrufen darf, und fügen ihn in WordPress ein.

Eine Verbindung gilt für genau ein Restaurant. Es wird als Standard-Restaurant eingetragen. Löschen Sie das Plugin in WordPress, endet die Verbindung auch in platzeo.

Danach legen Sie dort die Standardwerte fest: Theme, Sprache, Kompakt-Modus, Primärfarbe und minimale Höhe. Sie gelten für alle Blöcke und Shortcodes, die nichts Eigenes angeben. Bleibt ein Feld leer, gilt die Einstellung aus dem platzeo-Admin.

## Gutenberg-Blöcke

Im Gutenberg-Editor stehen vier Blöcke bereit:

- **platzeo Buchungsformular** – das Reservierungsformular direkt auf der Seite
- **platzeo Buchungs-Button** – eine Schaltfläche, die das Formular in einem Overlay öffnet. Er funktioniert auch ohne Verbindung.
- **platzeo Verfügbarkeit** – die nächsten freien Uhrzeiten zum Anklicken. Ein Klick öffnet das Formular mit diesem Tag und dieser Uhrzeit, auf derselben Seite oder im Overlay.
- **platzeo Restaurant-Info** – Name, Adresse, Telefon und Öffnungszeiten

## Shortcodes

Dieselben vier Elemente gibt es als Shortcodes, zum Beispiel für den Classic Editor:

\`\`\`
[platzeo]
[platzeo_button]
[platzeo_availability]
[platzeo_info]
\`\`\`

Ohne weitere Angabe gilt das Standard-Restaurant aus den Plugin-Einstellungen. Formular und Button nehmen mit dem Attribut \`restaurant\` auch ein anderes Restaurant. *Verfügbarkeit* und *Restaurant-Info* lesen ihre Daten über die Verbindung und zeigen deshalb nur das verbundene Restaurant.

Das Buchungsformular kennt außerdem \`mode\`: \`iframe\` ist der Standard und zeigt genau Ihre Buchungsseite, \`native\` baut das Formular ohne iFrame in die Seite ein. Dazu kommen \`theme\`, \`lang\`, \`compact\`, \`seamless\`, \`primary\` und \`height\`. Mit \`sections\` zeigt das Formular im iFrame darunter zusätzlich Ihre Aktivitäten (\`activities\`), Ihre Veranstaltungen (\`events\`) oder beides (\`all\`).

\`\`\`
[platzeo restaurant="ihr-slug" theme="dark" lang="en"]
\`\`\`

## Fehlerbehebung

- Nichts zu sehen? Rufen Sie die Seite angemeldet in WordPress auf. Ist kein Restaurant gewählt oder konnte das Plugin die Daten nicht laden, steht dort ein Hinweis mit dem Grund, den nur angemeldete Redakteure sehen.
- Statt der freien Uhrzeiten steht nur *Tisch reservieren* da? Dann konnte das Plugin die Zeiten nicht abrufen: platzeo war nicht erreichbar, oder das Attribut \`restaurant\` nennt ein anderes Restaurant als das verbundene.
- Das Formular zeigt *Buchung derzeit nicht verfügbar*? Dann ist die Online-Buchung im platzeo-Admin ausgeschaltet oder pausiert.
- Web-Adresse geändert? Wählen Sie in den Plugin-Einstellungen das Restaurant neu aus, passen Sie Shortcodes mit dem Attribut \`restaurant\` an und leeren Sie den Cache Ihres Cache-Plugins.`,
      },
    ],
  },

  {
    slug: "api",
    title: "API & Webhooks",
    description: "Kalender-Abo, Team-Nachrichten, API und Webhooks.",
    icon: "Webhook",
    articles: [
      {
        slug: "verbindungen",
        title: "Verbindungen: Kalender, Team, Newsletter und Statistik",
        summary: "Reservierungen im eigenen Kalender, Nachrichten an das Team, Anmeldungen zum Newsletter und Statistik der Buchungsseite.",
        body: `# Verbindungen

Unter **Einstellungen → Verbindungen** sehen Sie, womit Ihr Restaurant verbunden ist und ob es funktioniert. Schlägt eine Verbindung fehl, steht dort der letzte Fehler.

## Reservierungen im Kalender

Mit dem Kalender-Abo stehen die Reservierungen in Google Kalender, Outlook oder Apple Kalender.

1. Klicken Sie bei *Kalender-Abo* auf *Einrichten*.
2. Wählen Sie, was im Kalender steht: Uhrzeit und Personenzahl oder zusätzlich der Name des Gastes.
3. Klicken Sie auf *Adresse erstellen* und kopieren Sie die Adresse.
4. Tragen Sie sie im Kalender ein. Google Kalender: *Weitere Kalender*, *Per URL*. Outlook: *Kalender hinzufügen*, *Aus dem Internet abonnieren*. Apple: *Neues Kalenderabonnement*.

Der Kalender zeigt die letzten 30 Tage und alles, was kommt. Offene Anfragen sind als Anfrage gekennzeichnet, stornierte Reservierungen verschwinden. Kontaktdaten und Wünsche des Gastes stehen nie darin. Wie oft der Kalender nachsieht, bestimmt sein Anbieter; bei Google kann es mehrere Stunden dauern.

Die Adresse gehört zu Ihnen und diesem Restaurant. Sie zeigt nur, was Ihre Rolle sehen darf, und endet, wenn Sie das Team verlassen. Wer sie kennt, sieht den Kalender. Ist sie in falsche Hände geraten, erstellen Sie mit *Neue Adresse* eine andere; die alte gilt sofort nicht mehr.

## Nachrichten in Slack oder Microsoft Teams

platzeo schreibt neue Reservierungen, neue Anfragen und Stornierungen in einen Kanal Ihres Teams. Für jeden Kanal wählen Sie, welche davon kommen und ob der Name des Gastes dabeisteht.

- **Slack:** Fügen Sie in Slack die App *Incoming Webhooks* hinzu, wählen Sie den Kanal und kopieren Sie die Webhook-URL in platzeo.
- **Microsoft Teams:** Öffnen Sie beim Kanal *…* und dann *Workflows*. Wählen Sie die Vorlage, die bei einer Webhook-Anforderung in den Kanal schreibt, und kopieren Sie die Adresse in platzeo. Adressen der früheren Connectors nimmt platzeo nicht an, Microsoft hat sie abgeschaltet.

Mit *Test senden* prüfen Sie die Verbindung. Kommt eine Nachricht nicht an, versucht platzeo es noch dreimal. Einrichten können Kanäle Inhaber und Manager.

## Newsletter

Mit Brevo, Mailchimp oder CleverReach melden sich Gäste beim Reservieren zu Ihrem Newsletter an. Sobald ein Dienst verbunden ist, steht im Formular ein Kästchen dafür. Ohne Dienst sehen Gäste es nicht.

1. Klicken Sie bei Ihrem Dienst auf *Einrichten* und geben Sie den Schlüssel ein. Wo Sie ihn finden, steht dabei.
2. Wählen Sie die Liste. Bei Brevo wählen Sie auch die E-Mail, mit der Gäste ihre Anmeldung bestätigen. Das ist eine Vorlage mit dem Tag *optin*. Bei CleverReach wählen Sie das Anmeldeformular, es bringt Liste und E-Mail mit.

Nur wer das Kästchen ankreuzt, geht an den Dienst, mit Name und E-Mail-Adresse. Der Dienst schickt dem Gast eine E-Mail, und erst mit dem Klick darin ist er angemeldet. Widerruft ein Gast seine Zustimmung, nimmt platzeo ihn dort von der Liste. Löschen Sie einen Gast in platzeo, werden auch seine Daten beim Dienst gelöscht, außer er steht dort noch auf einer anderen Ihrer Listen. Entfernen oder ändern Sie seine E-Mail-Adresse, geht die alte Adresse von der Liste. Die neue meldet platzeo nicht von selbst an. Ist der Dienst gerade nicht erreichbar, versucht platzeo es weiter. Reservierungen warten nie darauf.

Am Gast sehen Sie, dass er den Newsletter gewünscht hat, und können ihn mit *Abbestellen* abmelden. Kommt eine Abmeldung beim Dienst nicht an, steht das bei der Verbindung. platzeo versucht es 90 Tage lang.

Meldet sich ein Gast über den Link im Newsletter ab, erfährt platzeo das in der Nacht vom Dienst und beendet die Zustimmung auch hier. Im Protokoll steht, bei welchem Dienst er sich abgemeldet hat.

Nach ${GUEST_RETENTION_MONTHS} Monaten ohne Besuch bleiben von einem Gast mit Newsletter nur Name, E-Mail-Adresse und Einwilligung, bis er abbestellt. Telefonnummer, Notizen, Allergien und die früheren Besuche gehören dann nicht mehr zu ihm.

Hat Ihr Restaurant eine eigene Datenschutzerklärung, finden Sie bei jedem verbundenen Newsletter- und Statistikdienst einen Text dafür zum Kopieren.

## Statistik

Google Analytics, Matomo und das Meta-Pixel messen auf Ihrer Buchungsseite drei Dinge: Seite gesehen, Uhrzeit gewählt, reserviert. Dazu kommen Personenzahl und Status, nie ein Name oder eine E-Mail-Adresse.

Tragen Sie die Kennung ein, bei Matomo auch die Adresse. Gäste sehen dann auf der Buchungsseite eine Zeile mit *Ja* und *Nein*. Vor dem Ja wird nichts geladen, und nach einem Nein wird auch später nichts nachgereicht. Beim Meta-Pixel sagt die Zeile dazu, dass auch die Wirkung von Anzeigen gemessen wird. Unten auf der Seite können sie ihre Antwort unter *Statistik* ändern.

- **Google Analytics:** page_view, reservation_time_chosen und reservation_booked, mit party_size und status.
- **Matomo:** Seitenaufruf und die Ereignisse *Uhrzeit gewählt* und *Reserviert* in der Kategorie *Reservierung*. Der Wert ist die Personenzahl.
- **Meta-Pixel:** PageView, InitiateCheckout und Schedule, mit num_items und status.

Im eingebetteten Formular auf Ihrer Website misst platzeo mit diesen Diensten nichts und fragt auch nicht. Dort bekommt Ihre Website dieselben Ereignisse und kann sie an ihre eigene Statistik geben, siehe *JavaScript-Widget*.

## Google und Instagram

Unter *Google und Instagram* kopieren Sie den Link zu Ihrer Buchungsseite. Im Google Unternehmensprofil gehört er unter *Buchung*, *Link hinzufügen*. Mit *Bevorzugten Link festlegen* steht er vor den Links anderer Anbieter. In Instagram gehört er in Ihr Profil: *Profil bearbeiten*, *Links*, *Externen Link hinzufügen*.`,
      },
      {
        slug: "api-authentifizierung",
        title: "API-Authentifizierung",
        summary:
          "API-Schlüssel erstellen und im Header X-API-Key senden, OAuth für Anwendungen.",
        body: `# API-Authentifizierung

platzeo.de hat eine API unter \`https://www.platzeo.de/api/v1\`. Jede Anfrage braucht einen API-Schlüssel oder ein OAuth-Zugriffstoken und gilt für genau ein Restaurant. Alle Einzelheiten stehen in der [API-Referenz](/api-referenz).

## API-Schlüssel erstellen

1. Öffnen Sie im Admin **Einstellungen → Verbindungen → API-Schlüssel** und klicken Sie auf *Schlüssel erstellen*.
2. Vergeben Sie einen Namen, auf Wunsch ein Ablaufdatum, und wählen Sie, was der Schlüssel darf: Restaurantprofil, freie Zeiten, Reservierungen lesen, Reservierungen anlegen und ändern, Gäste suchen, eigene Webhooks einrichten. Voreingestellt sind nur Profil und freie Zeiten.
3. Der Schlüssel wird nur dieses eine Mal angezeigt. Kopieren Sie ihn und bewahren Sie ihn sicher auf.

Einen Schlüssel, den Sie nicht mehr brauchen, widerrufen Sie auf derselben Seite. Er wird danach sofort abgelehnt, und Webhooks, die mit ihm angelegt wurden, senden nichts mehr. Schlüssel aus der Zeit vor Dezember 2026 öffnen weiter nur Profil und freie Zeiten; für Reservierungen und Gäste erstellen Sie einen neuen.

## Schlüssel senden

Der Schlüssel beginnt mit \`plz_live_\` und steht bei jeder Anfrage im Header \`X-API-Key\`. Im Header \`Authorization\` wird er nicht angenommen. Ein Tausch gegen ein Token ist nicht nötig.

\`\`\`
curl https://www.platzeo.de/api/v1/restaurants \\
  -H "X-API-Key: plz_live_..."
\`\`\`

## OAuth für Anwendungen

Anwendungen, die im Namen einer Person auf ein Restaurant zugreifen, nutzen OAuth 2.0 mit Authorization Code und PKCE. So verbindet sich zum Beispiel das WordPress-Plugin. Das Zugriffstoken beginnt mit \`plz_at_\`, gilt eine Stunde und steht im Header \`Authorization: Bearer\`. Die Clients registriert platzeo. Ablauf und Adressen stehen in der [API-Referenz](/api-referenz).

Verbinden kann, wer im Restaurant externe Anwendungen verbinden darf: Inhaber und Manager, dazu eigene Rollen mit diesem Recht. Wer für mehrere Restaurants verbinden darf, wählt auf der Freigabeseite eines aus.

## Verbundene Anwendungen

Unter **Einstellungen → Verbindungen → Verbundene Anwendungen** sehen Inhaber und Manager jede verbundene Anwendung: ihren Namen, die Website, was sie abrufen darf, wer sie wann verbunden hat und wann sie zuletzt verwendet wurde. Mit *Trennen* endet die Verbindung sofort.

Eine Verbindung endet außerdem,

- wenn die Anwendung sie selbst trennt,
- wenn dieselbe Website für dasselbe Restaurant neu verbunden wird: Die neue Verbindung ersetzt die bisherige,
- wenn die Person, die sie hergestellt hat, das Team des Restaurants verlässt, ihr Passwort ändert oder das Recht verliert, Anwendungen zu verbinden,
- nach zwölf Monaten ohne Nutzung.

Danach verbinden Sie die Anwendung neu.

## Limit

Erlaubt sind 100 Anfragen pro Minute je API-Schlüssel, bei OAuth je Person. Darüber antwortet die API mit Status 429 und nennt im Header \`Retry-After\` die Wartezeit in Sekunden.`,
      },
      {
        slug: "webhook-events",
        title: "Webhook-Events",
        summary:
          "Benachrichtigungen an Ihre Systeme bei Ereignissen zu Reservierungen, Gästen, Veranstaltungen, Aktivitäten und Treuekarten.",
        body: `# Webhook-Events

Mit einem Webhook ruft platzeo eine Adresse Ihrer Wahl auf, sobald im Restaurant etwas passiert. Den Aufbau der Anfrage mit einem vollständigen Beispiel finden Sie in der [API-Referenz](/api-referenz).

## Einrichten

Im Admin unter **Einstellungen → Verbindungen → Webhooks → Neuer Webhook**:

1. Name und URL eintragen. Die Adresse muss öffentlich erreichbar sein und \`https\` verwenden.
2. Ereignisse auswählen.
3. Bei Bedarf Methode (POST, PUT oder PATCH), Payload-Format, eigene Header, Timeout und Wiederholungen anpassen.

Nach dem Erstellen zeigt platzeo das Secret des Webhooks an. Es beginnt mit \`whsec_\`. Kopieren Sie es gleich. Mit *Testereignis senden* schicken Sie eine Probe-Zustellung, unter *Letzte Zustellungen* sehen Sie jeden Versuch.

Eine Anwendung mit API-Schlüssel kann ihre Webhooks auch selbst einrichten, siehe [Wichtige API-Endpunkte](/dokumentation/api-endpunkte).

## Ereignisse

- \`reservation.created\` – Reservierung erstellt, online oder von Ihrem Team
- \`reservation.updated\` – Tag, Uhrzeit, Personenzahl, Tisch oder Wünsche geändert
- \`reservation.confirmed\` – Reservierung bestätigt
- \`reservation.cancelled\` – Reservierung storniert oder Anfrage abgelehnt
- \`reservation.seated\` – Gast am Tisch
- \`reservation.completed\` – Besuch abgeschlossen
- \`reservation.no_show\` – Gast nicht erschienen
- \`guest.created\` – neuer Gast
- \`guest.updated\` – Gast geändert
- \`waitlist.created\` – ein Gast steht auf der Warteliste
- \`waitlist.offered\` – dem Gast ist ein Tisch angeboten
- \`waitlist.booked\` – der Gast hat den angebotenen Tisch angenommen
- \`waitlist.removed\` – Eintrag gelöscht
- \`event_signup.created\` – Anmeldung zu einer Veranstaltung
- \`event_signup.updated\` – Anmeldung geändert, auch bestätigt
- \`event_signup.cancelled\` – Anmeldung storniert
- \`resource_booking.created\` – Aktivität gebucht
- \`resource_booking.updated\` – Buchung einer Aktivität geändert, auch bestätigt
- \`resource_booking.cancelled\` – Buchung einer Aktivität storniert
- \`loyalty.card.created\` – Treuekarte erstellt
- \`loyalty.stamp.added\` – Stempel oder Punkte gutgeschrieben
- \`loyalty.reward.redeemed\` – Belohnung eingelöst

### Welche Ereignisse eine Änderung sendet

Ändert eine Reservierung ihren Status, kommt genau ein Ereignis: das des neuen Status. \`reservation.updated\` kommt dann nicht zusätzlich; es steht für alle anderen Änderungen.

Beginnt eine Reservierung in einem Status mit eigenem Ereignis, folgt es direkt auf \`reservation.created\`: \`reservation.confirmed\` bei einer sofort bestätigten Online-Buchung und bei einer Reservierung, die Ihr Team einträgt, \`reservation.seated\` bei Laufkundschaft. Wer alle bestätigten Reservierungen braucht, abonniert also nur \`reservation.confirmed\`.

Gehören mehrere Ereignisse zu einer Aktion, sendet platzeo sie nacheinander in fester Reihenfolge: erst der Gast, dann \`reservation.created\`, dann der Status. Eine Wiederholung nach einem Fehlschlag kann später ankommen als das nächste Ereignis.

## Aufbau einer Zustellung

Dies ist Version ${WEBHOOK_PAYLOAD_VERSION} der Inhalte. Im Standard-Format liegt um die Daten ein Umschlag:

\`\`\`
${JSON.stringify(
  webhookEnvelope({
    id: "0b6f6a52-6c1e-4c0e-9a51-3d8f3f1f2a77",
    event: "reservation.created",
    timestamp: 1791475200,
    restaurantId: "9b206577-1a4b-4497-9378-48b66f49c18c",
    data: sampleWebhookData("reservation.created"),
  }),
  null,
  2,
)}
\`\`\`

- \`id\` – Kennung der Zustellung, bei jedem Versuch dieselbe
- \`event\` – Name des Ereignisses
- \`version\` – Version der Inhalte, auch im Header \`X-platzeo-Payload-Version\`
- \`timestamp\` – Zeitpunkt des Ereignisses in Sekunden seit 1970
- \`restaurantId\` – Kennung Ihres Restaurants
- \`data\` – der Inhalt, je nach Ereignis

Mit dem Payload-Format *Raw (nur Daten)* besteht der Body nur aus dem Inhalt von \`data\`.

Gesendet werden genau die Felder, die hier stehen. Neue Felder können jederzeit dazukommen. Fällt ein Feld weg oder ändert es seine Bedeutung, steigt die Version.

### Reservierungen

Alle Ereignisse, die mit \`reservation.\` beginnen, tragen \`reservation\` und \`guest\`.

Felder von \`reservation\`:

${fieldList(WEBHOOK_FIELDS.reservation)}

Felder von \`guest\`:

${fieldList(WEBHOOK_FIELDS.guest)}

\`guest\` ist \`null\` bei Laufkundschaft ohne Namen. Interne Notizen zum Gast werden nicht gesendet.

\`reservation.cancelled\` nennt zusätzlich \`cancelledBy\`: \`guest\` (über den Link in der E-Mail), \`restaurant\` oder \`expired\` (der Gast hat seine E-Mail-Adresse nicht rechtzeitig bestätigt).

\`\`\`
${JSON.stringify({ data: sampleWebhookData("reservation.cancelled") }, null, 2)}
\`\`\`

### Gäste

\`guest.created\` und \`guest.updated\` tragen \`guest\` mit den Feldern oben und zusätzlich:

${fieldList(WEBHOOK_FIELDS.guestProfile)}

\`\`\`
${JSON.stringify({ data: sampleWebhookData("guest.created") }, null, 2)}
\`\`\`

### Warteliste

Alle Ereignisse, die mit \`waitlist.\` beginnen, tragen \`entry\` und \`guest\`. \`guest\` hat hier keine \`id\`: Der Gast steht noch nicht in der Gästeliste.

Felder von \`entry\`:

${fieldList(WEBHOOK_FIELDS.entry)}

\`waitlist.offered\` und \`waitlist.booked\` tragen auch \`reservation\`. Nimmt der Gast an, folgen \`reservation.created\` und \`reservation.confirmed\`. \`waitlist.removed\` nennt zusätzlich \`removedBy\`: \`guest\` oder \`restaurant\`.

\`\`\`
${JSON.stringify({ data: sampleWebhookData("waitlist.offered") }, null, 2)}
\`\`\`

### Veranstaltungen

Alle Ereignisse, die mit \`event_signup.\` beginnen, tragen \`signup\`, \`event\` und \`guest\`. \`guest\` hat hier keine \`id\`: Eine Anmeldung hat eigene Kontaktdaten und keinen Eintrag in der Gästeliste.

Felder von \`signup\`:

${fieldList(WEBHOOK_FIELDS.signup)}

Felder von \`event\`:

${fieldList(WEBHOOK_FIELDS.event)}

### Aktivitäten

Alle Ereignisse, die mit \`resource_booking.\` beginnen, tragen \`booking\`, \`resource\` und \`guest\`.

Felder von \`booking\`:

${fieldList(WEBHOOK_FIELDS.booking)}

Felder von \`resource\`:

${fieldList(WEBHOOK_FIELDS.resource)}

Wird eine Anmeldung oder Buchung storniert, nennt das Ereignis wie bei Reservierungen \`cancelledBy\`.

### Treueprogramm

Alle Ereignisse, die mit \`loyalty.\` beginnen, tragen \`card\`:

${fieldList(WEBHOOK_FIELDS.card)}

Der QR-Code der Karte wird nie gesendet. \`loyalty.stamp.added\` trägt zusätzlich \`delta\`, die gutgeschriebenen Stempel oder Punkte. \`loyalty.reward.redeemed\` trägt \`delta\` (abgezogen, negativ) und \`reward\` mit \`id\` und \`title\`; \`id\` ist \`null\` bei einem Stempelprogramm, dessen Belohnung keine eigene Kennung hat.

\`\`\`
${JSON.stringify({ data: sampleWebhookData("loyalty.reward.redeemed") }, null, 2)}
\`\`\`

## Testereignis

*Testereignis senden* schickt ein Beispiel des ersten Ereignisses, das der Webhook abonniert hat, mit erfundenen Daten in genau der Form oben. Der Body trägt zusätzlich \`"test": true\` (im Format *raw* steht es neben den Daten), die Anfrage den Header \`X-platzeo-Test: true\`. Prüfen Sie eines von beiden, bevor Sie die Daten verarbeiten. Ein Test wird nicht wiederholt und zählt im Admin nicht zu den zugestellten oder fehlgeschlagenen Ereignissen; dort zählt jedes Ereignis einmal, mit seinem Ergebnis nach allen Wiederholungen.

## Umstieg von Version 1

Bis Oktober 2026 enthielt \`data\` ganze Datensätze ohne Versionsangabe. Wenn Ihr Empfänger aus dieser Zeit stammt, prüfen Sie:

- Felder außerhalb der Listen oben gibt es nicht mehr, zum Beispiel \`restaurantId\`, \`tableId\` und \`guestId\` in der Reservierung (jetzt \`tables\` und \`guest.id\`), \`notes\` und \`noShowCount\` beim Gast, \`qrToken\`, \`stampCount\` und \`pointsBalance\` bei der Karte (jetzt \`stamps\` und \`points\`).
- Uhrzeiten kommen als \`HH:MM\` ohne Sekunden.
- Ein Statuswechsel sendet ein Ereignis statt zwei. Wer bisher nur \`reservation.updated\` abonniert hat, erfährt Statuswechsel jetzt über die Status-Ereignisse.
- \`source\` bei \`reservation.cancelled\` heißt jetzt \`cancelledBy\`.
- Das Testereignis hat die Form eines echten Ereignisses und trägt \`"test": true\`.

## Signatur prüfen

Jede Anfrage trägt den Header \`X-platzeo-Signature\` in der Form \`t=<Zeitstempel>,v1=<Signatur>\`. Die Signatur ist der HMAC-SHA256 über \`<Zeitstempel>.<Body>\` mit dem Secret, hexadezimal geschrieben. Rechnen Sie mit dem Body genau so, wie er ankommt. Prüfung in Node:

\`\`\`
// header: Wert des Headers X-platzeo-Signature, rawBody: Body als Text
const parts = Object.fromEntries(
  header.split(",").map((p) => p.split("=")),
);
const expected = crypto
  .createHmac("sha256", secret)
  .update(parts.t + "." + rawBody)
  .digest("hex");
const ok =
  parts.v1.length === expected.length &&
  crypto.timingSafeEqual(Buffer.from(parts.v1), Buffer.from(expected));
\`\`\`

## Zustellung und Wiederholungen

Als zugestellt gilt eine Antwort mit Status 2xx innerhalb des Timeouts (Standard: 10 Sekunden). Weiterleitungen folgt platzeo nicht. Schlägt ein Versuch fehl, wiederholt platzeo die Zustellung nach 1 Minute, 5 Minuten, 30 Minuten und 2 Stunden, danach alle 6 Stunden. Voreingestellt sind drei Wiederholungen, einstellbar sind 0 bis 10. Nach der letzten gilt die Zustellung als fehlgeschlagen und steht so im Protokoll. Dort senden Sie eine Zustellung mit *Noch einmal senden* von Hand erneut, 30 Tage lang.

Alle Versuche einer Zustellung tragen dieselbe Kennung im Header \`X-platzeo-Delivery\`. Kommt eine Kennung ein zweites Mal an, ist es eine Wiederholung: Verarbeiten Sie jede nur einmal.`,
      },
      {
        slug: "api-endpunkte",
        title: "Wichtige API-Endpunkte",
        summary:
          "Restaurant, freie Zeiten, Reservierungen, Gäste und Webhooks über die API.",
        body: `# Wichtige Endpunkte

Über die API lesen und ändern Sie Reservierungen, suchen Gäste und fragen freie Zeiten ab. Treuekarten, Veranstaltungen und Aktivitäten hat sie nicht. Alle Felder, Fehlercodes und Beispielantworten stehen in der [API-Referenz](/api-referenz).

Die Basis-Adresse ist \`https://www.platzeo.de/api/v1\`. \`{slug}\` ist der Slug Ihres Restaurants, also der Teil vor \`.platzeo.de\` in der Adresse Ihrer Buchungsseite.

## Restaurant des Schlüssels

\`\`\`
GET /api/v1/restaurants
\`\`\`

Liefert eine Liste mit genau einem Eintrag: Slug, Name, Tarif, Primärfarbe und Farbmodus. Berechtigung: \`api.restaurants.read\`.

## Profil und Öffnungszeiten

\`\`\`
GET /api/v1/restaurant/{slug}/info
\`\`\`

Liefert Name, Adresse, Telefon und die Öffnungszeiten je Wochentag. Endet eine Öffnungszeit nach Mitternacht, steht dort die Uhrzeit des Folgetags, zum Beispiel \`17:00–01:00\`. Ein Tag ohne Öffnungszeit heißt *Geschlossen*, mit \`?lang=en\` *Closed*; ohne \`lang\` gilt die Sprache Ihrer Buchungsseite. \`cuisine\` nennt die Küchen, die Sie unter **Buchungsseite → Verzeichnis** gewählt haben; ohne Auswahl ist die Liste leer. Berechtigung: \`api.restaurants.read\`.

## Freie Zeiten

\`\`\`
GET /api/v1/restaurant/{slug}/availability?count=3&partySize=2
\`\`\`

Liefert die nächsten freien Zeiten für eine Online-Reservierung aus den kommenden sieben Tagen: genau die Zeiten, die auch Ihre Buchungsseite für diese Personenzahl anbietet. \`count\` ist die Zahl der Zeiten (1 bis 10, ohne Angabe 3), \`partySize\` die Personenzahl (von der kleinsten bis zur größten Gruppe, die Sie online annehmen, ohne Angabe 2 oder die kleinste, wenn sie größer ist). Berechtigung: \`api.availability.read\`.

Jede Zeit hat vier Felder:

- \`date\` und \`time\` – Tag (JJJJ-MM-TT) und Uhrzeit (HH:MM)
- \`request\` – \`true\`, wenn eine Buchung für diese Personenzahl eine Anfrage ist, die Sie erst bestätigen müssen
- \`maxGuests\` – die größte Personenzahl, die Ihre Buchungsseite zu dieser Zeit noch annimmt

Die Antwort nennt in \`count\` und \`partySize\`, wofür sie gilt. \`bookingOpen\` ist \`false\`, wenn Ihr Restaurant gerade keine Online-Reservierungen annimmt.

Ein Wert außerhalb der Grenzen wird mit Status 400 abgelehnt und nie durch einen anderen ersetzt (\`INVALID_PARAMETER\`, \`PARTY_SIZE_TOO_SMALL\`, \`PARTY_SIZE_TOO_LARGE\`). Andere Parameter kennt der Endpunkt nicht (\`UNKNOWN_PARAMETER\`); ein Datum lässt sich nicht vorgeben.

## Fehler

Jeder Fehler ist JSON mit einem deutschen Satz im Feld \`error\` und einem festen \`code\`: \`UNAUTHENTICATED\` (401), \`FORBIDDEN\` (403), \`NOT_FOUND\` (404), \`METHOD_NOT_ALLOWED\` (405), \`RATE_LIMITED\` (429) und die vier Codes oben (400). Beim Anlegen und Ändern kommen weitere dazu, sie stehen in der API-Referenz.

## Reservierungen

\`\`\`
GET /api/v1/reservations?from=2027-01-01&to=2027-01-31&status=confirmed
GET /api/v1/reservations/{id}
POST /api/v1/reservations
PATCH /api/v1/reservations/{id}
POST /api/v1/reservations/{id}/cancel
\`\`\`

Zum Lesen braucht der Schlüssel \`api.reservations.read\`, zum Anlegen, Ändern und Stornieren \`api.reservations.write\`. Kontaktdaten, Anlass, Wünsche und eigene Antworten des Gastes stehen nur mit \`api.guests.read\` in der Antwort.

- **Liste:** Ein Zeitraum mit \`from\` und \`to\` oder alles, was sich seit einem Zeitpunkt geändert hat (\`updatedSince\`). Je Seite höchstens 100 Einträge, die nächste holen Sie mit \`cursor\`.
- **Anlegen:** Es gelten dieselben Regeln wie auf Ihrer Buchungsseite, der Gast bekommt dieselben E-Mails, und die Reservierung zählt zum Kontingent Ihres Tarifs. Senden Sie im Header \`Idempotency-Key\` eine eigene Kennung je Reservierung mit: Kommt dieselbe Anfrage noch einmal an, entsteht keine zweite.
- **Ändern:** Zum Bestätigen, Verschieben und Vergrößern braucht es einen freien Tisch wie bei einer Online-Buchung. Ist der bisherige belegt oder zu klein, nimmt platzeo einen anderen; ist keiner frei, ändert sich nichts. Mit \`revision\` verhindern Sie, dass Sie die Änderung einer anderen Person überschreiben.
- **Stornieren:** Der Gast bekommt eine E-Mail, außer Sie senden \`"notifyGuest": false\`.

## Gäste

\`\`\`
GET /api/v1/guests?email=anna@example.com
GET /api/v1/guests?phone=%2B49301234567
GET /api/v1/guests/{id}
\`\`\`

Gefunden wird, wer genau diese Adresse oder Nummer hat. Eine Liste aller Gäste gibt die API nicht heraus. Berechtigung: \`api.guests.read\`.

## Webhooks

\`\`\`
GET /api/v1/webhooks
POST /api/v1/webhooks
DELETE /api/v1/webhooks/{id}
\`\`\`

Damit richtet eine Anwendung ihre Webhooks selbst ein. Sie sieht nur die eigenen. Berechtigung: \`api.webhooks.manage\`, dazu das Leserecht für das, was gesendet wird: \`api.reservations.read\` für Reservierungen und die Warteliste, \`api.guests.read\` für alles andere. Ohne \`api.guests.read\` fehlen dort die Kontaktdaten der Gäste.

## Reservierungen auf Ihrer Website

Für das Reservierungsformular auf Ihrer Website brauchen Sie die API nicht. Dafür binden Sie das [JavaScript-Widget](/dokumentation/js-widget), den [iFrame](/dokumentation/iframe-embed) oder das [WordPress-Plugin](/dokumentation/wordpress-plugin) ein. Über Ereignisse in Ihrem Restaurant informieren [Webhooks](/dokumentation/webhook-events).`,
      },
    ],
  },

  {
    slug: "plattform",
    title: "Organisation & Rollen",
    description:
      "Mehrere Restaurants, Nutzer-Rollen, Impersonation und Abrechnung.",
    icon: "Users",
    articles: [
      {
        slug: "organisationen",
        title: "Organisationen und mehrere Restaurants",
        summary:
          "Mehrere Restaurants unter einem Dach verwalten.",
        body: `# Organisationen

Eine Organisation gruppiert Ihre Restaurants. Sie ist die Rechnungseinheit: ein Abonnement, ein gemeinsames Monatskontingent an Online-Reservierungen und ein gemeinsames Paket-Guthaben für alle Restaurants der Organisation.

## Anlegen

Eine Organisation wird bei der Registrierung automatisch angelegt (Name = Name des Restaurants). Wer sich registriert, ist Organisationsinhaber und Inhaber des ersten Restaurants.

## Weitere Restaurants hinzufügen

Weitere Restaurants legen Organisationsinhaber selbst an, bis zu der Zahl, die der Tarif umfasst. *Restaurant hinzufügen* steht oben in der Seitenleiste des Admins und in der Übersicht der Organisation. Sie geben Name, Web-Adresse, Anschrift und Telefon an und sind danach Inhaber des neuen Restaurants.

Das neue Restaurant startet mit ausgeschalteter Buchungsseite. Sie schalten sie ein, sobald Öffnungszeiten, mindestens ein Tisch und ein Impressum eingetragen sind und Ihre E-Mail-Adresse bestätigt ist. Ist der Tarif ausgeschöpft, wählen Sie unter **Einstellungen → Abrechnung** einen höheren Tarif; der Wechsel gilt sofort.

## Restaurant archivieren

Ein Restaurant, das Sie nicht mehr betreiben, archivieren Sie in der Übersicht der Organisation mit *Archivieren*. Gelöscht wird dabei nichts. Ein archiviertes Restaurant nimmt online keine Buchungen an und belegt keinen Platz im Tarif. Beim Archivieren wird die Warteliste geschlossen. Offene Angebote enden, und die Gäste erhalten eine E-Mail.

Stehen noch Buchungen bevor, fragt platzeo, was damit geschehen soll:

- **Buchungen behalten** – Sie bleiben gültig. Ihr Team und die angemeldeten Geräte der Team-App können sie weiter bestätigen, ändern und einzeln absagen. Die Gäste werden wie gewohnt am Vortag erinnert und können über ihren Link stornieren.
- **Alle absagen und die Gäste benachrichtigen** – Jede Reservierung, jede Anmeldung zu einer Veranstaltung und jede Buchung einer Aktivität, die noch bevorsteht, wird storniert. Jeder Gast mit E-Mail-Adresse erhält sofort die Absage. Danach nennt platzeo die Gäste, die keine E-Mail bekommen haben, damit Sie ihnen telefonisch absagen können.

Neue Buchungen lassen sich in einem archivierten Restaurant nicht eintragen, und alles außer den bestehenden Buchungen lässt sich nur ansehen. Mit *Wiederherstellen* holen Sie das Restaurant zurück, solange Ihr Tarif einen freien Platz hat.

## Tarife

Alle Tarife enthalten jede Funktion. Sie unterscheiden sich in der Zahl der Restaurants und im Monatskontingent:

${PLAN_LIST.map((p) => `- **${p.name}** – ${euro(p.priceCents)} pro Monat ${VAT_INCLUDED_SHORT}, ${restaurantsText(p)}, ${quotaText(p)}${p.id === PRIORITY_SUPPORT_PLAN ? `, priorisierter Support (Antwort ${SUPPORT_REPLY_PRIORITY})` : ""}.`).join("\n")}

Das Treueprogramm ist ein Add-on für ${LOYALTY_PRICE} pro Monat ${VAT_INCLUDED_SHORT} Einzelheiten zu Kontingent, Paketen und Tarifwechsel stehen unter [Abrechnung und Tarife](/dokumentation/billing).

## Zentrale Rollen

Ein *Organisationsinhaber* hat in allen Restaurants der Organisation die Rechte eines Inhabers. *Inhaber* sind auf ihr eigenes Haus beschränkt. Wer Zugang zu mehreren Restaurants hat, wechselt oben in der Seitenleiste zwischen ihnen.`,
      },
      {
        slug: "rollen",
        title: "Nutzer-Rollen",
        summary:
          "Organisationsinhaber, Inhaber, Manager, Empfang, Buchhaltung, Service – wer darf was.",
        body: `# Rollen und Rechte

## Rollen

- **Plattform-Admin** – Mitarbeiter von platzeo.de: alle Restaurants, Organisationen und Nutzer.
- **Plattform-Support** – Mitarbeiter von platzeo.de, die alles sehen und ein Restaurant nur lesend öffnen können.
- **Organisationsinhaber** – alle Restaurants der eigenen Organisation mit den Rechten eines Inhabers, dazu Abrechnung und Nutzer.
- **Inhaber** – alle Rechte in einem Restaurant, einschließlich Abrechnung, Team und Rollen.
- **Manager** – führt den Betrieb und richtet das Restaurant ein, einschließlich Webhooks, API-Schlüsseln und verbundenen Anwendungen. Keine Abrechnung, keine eigenen Rollen, kein Aktivitätsprotokoll. Gäste importieren und zusammenführen ja, löschen kann sie nur der Inhaber.
- **Empfang** – Reservierungen, Gäste, Tagesplan zum Drucken, Tischstatus und Treuekarten im Tagesgeschäft, keine Einrichtung. Websites und andere Anwendungen verbinden Inhaber und Manager.
- **Buchhaltung** – sieht Abrechnung, Rechnungen und Auswertungen. Ändert nichts.
- **Service** – sieht den Tagesplan, ändert Reservierungs- und Tischstatus, stempelt Treuekarten.
- **Nur ansehen** – sieht den Tagesplan und die Tische, zum Beispiel in der Küche.

Tarif, Zahlungsmittel und Kündigung können nur Inhaber und Organisationsinhaber ändern. Die Rolle Buchhaltung kann die Seite **Abrechnung** lesen.

## Eigene Rollen

Unter **Einstellungen → Rollen** legen Inhaber eigene Rollen an und wählen einzeln, was sie dürfen. Eine eingebaute Rolle kann als Vorlage dienen. Eine eigene Rolle gilt für ein Restaurant und lässt sich in ein anderes kopieren. Niemand kann Rechte vergeben, die er selbst nicht hat.

## Rollen in der Team-App

Ein Gerät der Team-App arbeitet mit der Rolle der Person, für die es angemeldet ist. Beim Anmelden legen Sie zusätzlich den Umfang des Geräts fest: *Service*, *Empfang*, *Leitung* oder eine eigene Auswahl. Ein Gerät kann nie mehr als die Person und bekommt nie Zugriff auf Abrechnung, API-Schlüssel, Webhooks, Team, Rollen oder Einstellungen.

## Einladungen

Neue Teammitglieder laden Sie unter **Einstellungen → Team** mit *Person einladen* ein: Name, E-Mail-Adresse und Rolle. Die Person erhält eine E-Mail mit einem Link, der 72 Stunden gilt. Darüber nimmt sie die Einladung an oder lehnt sie ab. Ohne platzeo-Konto legt sie beim Annehmen ihr Passwort fest, mit Konto meldet sie sich an und nimmt an. Zum Team gehört sie erst, wenn sie angenommen hat.

Offene, abgelaufene und abgelehnte Einladungen stehen auf derselben Seite. Dort senden Sie eine Einladung mit *Erneut senden* noch einmal oder nehmen sie mit *Zurückziehen* zurück.

Der letzte Inhaber eines Restaurants lässt sich weder entfernen noch herabstufen.`,
      },
      {
        slug: "impersonation",
        title: "Impersonation für Support",
        summary:
          "Wie Mitarbeiter von platzeo.de für den Support ein Restaurant öffnen und woran Sie das erkennen.",
        body: `# Impersonation

Für Support-Fälle können Mitarbeiter von platzeo.de den Admin eines Restaurants öffnen, ohne dort zum Team zu gehören.

## Restaurant öffnen

In der Plattform-Verwaltung unter **Restaurants → [Name]** führt *Restaurant-Admin öffnen* in den Admin des Restaurants. Der Zugang endet nach vier Stunden von selbst.

- **Plattform-Admins** können im Restaurant alles, nur das Abonnement können sie nicht ändern.
- **Plattform-Support** öffnet das Restaurant nur lesend.

## Sichtbarkeit

Eine Leiste am oberen Bildschirmrand zeigt die ganze Zeit, in welchem Restaurant und in welcher Rolle die Person arbeitet und bis wann der Zugang gilt. Jede Aktion wird mit dem Namen der Person protokolliert. Unter **Einstellungen → Protokoll** steht dabei der Zusatz *Plattform-Admin* oder *Plattform-Support*.

## Beenden

*Zurück zur Plattform* in der Leiste beendet den Zugang sofort.`,
      },
      {
        slug: "billing",
        title: "Abrechnung und Tarife",
        summary:
          "Testphase, Tarife, Kontingent, Reservierungspakete, Rechnungen und Kündigung.",
        body: `# Abrechnung und Tarife

Alles zur Abrechnung finden Sie im Admin unter **Einstellungen → Abrechnung**. Tarif, Zahlungsmittel und Kündigung können nur Inhaber und Organisationsinhaber ändern; die Rolle Buchhaltung kann die Seite lesen. Abgerechnet wird über Stripe, monatlich im Voraus. Eine jährliche Abrechnung gibt es nicht.

## Testphase

Jedes neue Konto startet mit einer Testphase von mindestens ${TRIAL_DAYS} Tagen, ohne Kreditkarte. In dieser Zeit gibt es kein Reservierungslimit, und das Treueprogramm ist enthalten. Es wird nichts automatisch abgebucht. platzeo erinnert Sie per E-Mail: ${TRIAL_REMINDER_DAYS.filter((d) => d > 0).map((d) => (d === 1 ? "1 Tag" : `${d} Tage`)).join(" und ")} vor dem Ende und am letzten Tag.

Ohne Tarif wird die Online-Reservierung danach pausiert (siehe unten). Einen Tarif können Sie vor oder nach dem Ende der Testphase buchen.

## Tarife

Alle Tarife enthalten jede Funktion.

${PLAN_LIST.map((p) => `- **${p.name}** – ${euro(p.priceCents)} pro Monat ${VAT_INCLUDED_SHORT}, ${restaurantsText(p)}, ${quotaText(p)}${p.id === PRIORITY_SUPPORT_PLAN ? `, priorisierter Support (Antwort ${SUPPORT_REPLY_PRIORITY})` : ""}.`).join("\n")}

Alle Preise sind Bruttopreise und enthalten ${VAT_PERCENT} % Umsatzsteuer. Der Support antwortet ${SUPPORT_REPLY_STANDARD}, im Tarif ${PLANS[PRIORITY_SUPPORT_PLAN].name} ${SUPPORT_REPLY_PRIORITY}.

## Gründungspartner

${FOUNDING_PARTNER_OFFER} Wenn Sie Gründungspartner werden möchten, schreiben Sie an ${FOUNDING_PARTNER_EMAIL}.

## Was zum Kontingent zählt

Gezählt werden Reservierungen, die Gäste selbst online vornehmen: über die Buchungsseite, das Verzeichnis auf platzeo.de und das Formular auf Ihrer Website. Dazu kommen Reservierungen über die API und Tische, die Sie einem Gast von der Warteliste anbieten; nimmt er den Tisch nicht, wird er wieder gutgeschrieben. Reservierungen, die Ihr Team einträgt (Telefon, Walk-in), zählen nie, ebenso wenig Anmeldungen zu Veranstaltungen und Buchungen von Aktivitäten.

- Das Kontingent gilt je Kalendermonat nach deutscher Zeit und für alle Restaurants der Organisation zusammen.
- Maßgeblich ist der Tag, an dem die Reservierung eingeht, nicht der Tag des Besuchs.
- Wird eine Reservierung vor ihrem Beginn storniert, wird sie wieder gutgeschrieben.
- Nicht erschienene Gäste (No-Shows) zählen.

## Wenn das Kontingent aufgebraucht ist

${QUOTA_USED_UP}

- Reservierungen aus Ihrem Paket-Guthaben werden zuerst verbraucht. Erst was darüber hinausgeht, liegt über dem Limit.
- Reservierungen über dem Limit kosten nichts extra. Unter **Abrechnung** sehen Sie, wie viele es sind, zum Beispiel „63 von 50“.
- Im dritten Monat in Folge nimmt die Buchungsseite nach dem Limit noch einige Reservierungen an (${GRACE_BY_PLAN}). Danach sehen Gäste bis zum Monatsende statt des Buchungsformulars Ihre Telefonnummer.
- Reicht das Kontingent in einem Monat wieder, beginnt die Zählung von vorn, ebenso nach dem Wechsel in einen höheren Tarif.

Ihr Team kann in jedem Fall weiter Reservierungen eintragen. platzeo schreibt Ihnen eine E-Mail, wenn ${Math.round(QUOTA_WARNING_SHARE * 100)} % des Kontingents erreicht sind, wenn es aufgebraucht ist und wenn die Online-Buchung geschlossen wird. Mit einem Reservierungspaket oder einem höheren Tarif ist sie sofort wieder offen.

## Reservierungspakete

Ein Paket enthält ${RESERVATION_PACK.size} Online-Reservierungen und kostet einmalig ${PACK_PRICE} ${VAT_INCLUDED_SHORT} Pro Kauf sind bis zu ${RESERVATION_PACK.maxQuantity} Pakete möglich; Voraussetzung ist ein aktives Abonnement. Das Guthaben verfällt nicht und bleibt bei Tarifwechsel, Pause und Kündigung erhalten. Im Tarif ${UNLIMITED_PLAN?.name ?? ""} und in der Testphase wird es nicht verbraucht.

## Treueprogramm

Das Treueprogramm ist in der Testphase enthalten und danach ein Add-on für ${LOYALTY_PRICE} pro Monat ${VAT_INCLUDED_SHORT} Wenn Sie es kündigen, läuft es bis zum Ende des Abrechnungszeitraums. Danach werden keine neuen Karten, Stempel oder Punkte mehr vergeben. Bestehende Karten und Wallet-Pässe bleiben sichtbar, und verdiente Belohnungen können noch ${LOYALTY_REDEEM_GRACE_DAYS} Tage eingelöst werden. Es wird nichts gelöscht: Wenn Sie das Add-on wieder buchen, ist alles wie zuvor.

## Tarif wechseln

Den Tarif wechseln Sie auf der Seite **Abrechnung**, nicht im Kundenportal von Stripe.

- **Upgrade** – gilt sofort. Den anteiligen Betrag für den laufenden Abrechnungszeitraum sehen Sie, bevor Sie bestätigen.
- **Downgrade** – gilt ab dem nächsten Abrechnungszeitraum. Haben Sie dann mehr Restaurants, als der neue Tarif umfasst, wählen Sie, welche online bleiben; ohne Auswahl bleiben die ältesten online. Die übrigen werden pausiert, nicht gelöscht, und sind mit einem Upgrade wieder online.

## Zahlungsmittel und Rechnungen

Zahlungsmittel, Rechnungen und Rechnungsadresse verwalten Sie im Kundenportal von Stripe. Sie öffnen es von der Seite **Abrechnung** aus.

## Zahlungsprobleme

Schlägt eine Zahlung fehl, behalten Sie ${PAST_DUE_GRACE_DAYS} Tage lang den vollen Umfang. platzeo erinnert Sie in dieser Zeit mehrmals per E-Mail und nennt den Tag, an dem die Online-Reservierung pausiert wird; im Admin erscheint ein Hinweis. Bleibt die Zahlung offen, wird die Online-Reservierung pausiert.

## Kündigen

Die Kündigung wirkt zum Ende des laufenden Abrechnungszeitraums. Bis dahin läuft alles wie gewohnt, und eine E-Mail bestätigt das Enddatum. Danach wird die Online-Reservierung pausiert.

## Was „pausiert“ bedeutet

Pausiert wird die Online-Reservierung, wenn die Testphase ohne Tarif endet, eine Zahlung ${PAST_DUE_GRACE_DAYS} Tage offen bleibt oder ein gekündigtes Abonnement ausläuft.

- Gäste sehen auf der Buchungsseite, im Widget und im WordPress-Plugin den Hinweis, dass online derzeit nicht gebucht werden kann, mit Ihrer Telefonnummer. Das gilt auch für Veranstaltungen und Aktivitäten.
- Admin und Team-App bleiben nutzbar: Sie können alles einsehen, bestehende Reservierungen bestätigen, platzieren und stornieren und die Abrechnung öffnen.
- Neue Reservierungen kann Ihr Team noch ${STAFF_ENTRY_GRACE_DAYS} Tage lang von Hand eintragen.
- Bestehende Reservierungen bleiben gültig; Erinnerungen und Stornolinks für Gäste funktionieren weiter.
- Es werden keine Daten gelöscht.

Reaktivieren können Sie jederzeit auf der Seite **Abrechnung**. Der Tarif gilt sofort, Daten und Paket-Guthaben sind unverändert da.`,
      },
    ],
  },

  {
    slug: "sicherheit",
    title: "Sicherheit & DSGVO",
    description: "Datenverarbeitung, Hosting und Compliance.",
    icon: "ShieldCheck",
    articles: [
      {
        slug: "datenschutz",
        title: "Datenverarbeitung und Hosting",
        summary:
          "Server in Deutschland, verschlüsselte Übertragung, keine Tracker anderer Anbieter.",
        body: `# Datenverarbeitung

## Hosting

- Server in einem Rechenzentrum in Deutschland
- Datenübertragung ausschließlich TLS-verschlüsselt (HTTPS)
- Passwörter werden nur als Hash (bcrypt) gespeichert

## Dritte

platzeo setzt weitere Dienstleister nur zweckgebunden ein:

- **Hosting-Dienstleister** (Deutschland) – Betrieb der Server
- **E-Mail-Versanddienstleister** (EU) – Transaktionsmails wie Bestätigungen und Erinnerungen
- **Stripe** (Irland) – Zahlungen für Ihr Abonnement
- **Apple und Google** – nur wenn ein Gast seine Treuekarte selbst in Apple Wallet oder Google Wallet ablegt

Der Vertrag zur Auftragsverarbeitung (AVV) gehört zum Vertrag mit platzeo: Nach § 12 der [AGB](/agb) wird er Ihnen mit Vertragsschluss elektronisch zur Verfügung gestellt. Wie platzeo Daten verarbeitet, steht in der [Datenschutzerklärung](/datenschutz).

## Tracking

Von sich aus enthält die Buchungsseite keine Tracker anderer Anbieter und lädt keine Schriften von fremden Servern. Verbinden Sie unter **Einstellungen → Verbindungen** Google Analytics, Matomo oder das Meta-Pixel, werden sie erst geladen, wenn der Gast zugestimmt hat. Eigene Skripte lassen sich nicht einbauen. Im Feld *Eigenes CSS* sind nur CSS-Regeln erlaubt, Adressen anderer Server lehnt platzeo beim Speichern ab. Bilder zu Veranstaltungen und Aktivitäten laden Sie im Admin hoch; platzeo liefert sie selbst aus, eine Adresse auf einem anderen Server lässt sich dafür nicht eintragen.

platzeo wertet selbst aus, wie viele Besucher das Buchungsformular öffnen und bei welchem Schritt sie abbrechen. Die Zahlen sehen Sie unter **Auswertung → Vom Besuch zur Reservierung**.

## Anmeldung

Nach sehr vielen Anmeldeversuchen für ein Konto innerhalb einer Stunde verlangt platzeo eine Bestätigung per E-Mail, bevor sich jemand aus einem Netz anmelden kann, aus dem dieses Konto bisher nicht angemeldet war. Stimmt das Passwort, geht an die Adresse des Kontos eine E-Mail mit einem Bestätigungs-Link, der 30 Minuten gilt. Nach dem Bestätigen melden Sie sich wie gewohnt an. Wo Sie sich in den letzten 90 Tagen schon angemeldet haben, bleibt die Anmeldung ohne diesen Schritt möglich. So kann niemand Ihr Konto sperren, indem er falsche Passwörter probiert.

Mit der [Zwei-Faktor-Anmeldung](/dokumentation/zwei-faktor) schützen Sie Ihr Konto zusätzlich mit einem Code aus einer App.`,
      },
      {
        slug: "zwei-faktor",
        title: "Zwei-Faktor-Anmeldung einrichten",
        summary:
          "Beim Anmelden zusätzlich ein Code vom Handy: einrichten, Ersatzcodes, Handy verloren, Pflicht für das Team.",
        body: `# Zwei-Faktor-Anmeldung

Mit der Zwei-Faktor-Anmeldung geben Sie beim Anmelden zusätzlich einen Code aus einer App auf Ihrem Handy ein. Wer nur Ihr Passwort kennt, kommt nicht in Ihr Konto.

## Einrichten

1. Öffnen Sie **Einstellungen → Mein Konto**, klicken Sie bei *Zwei-Faktor-Anmeldung* auf *Einrichten* und geben Sie Ihr Passwort ein. Haben Sie sich mit Google registriert, senden wir Ihnen stattdessen einen Code per E-Mail.
2. Scannen Sie den QR-Code mit einer Authenticator-App, zum Beispiel Google Authenticator, Microsoft Authenticator oder Ihrem Passwort-Manager. Auf dem Handy tippen Sie auf *In der App auf diesem Gerät öffnen* oder kopieren den Schlüssel.
3. Geben Sie den sechsstelligen Code aus der App ein und klicken Sie auf *Einschalten*.
4. Speichern Sie die zehn Ersatzcodes. Sie werden nur einmal angezeigt.

Ihre anderen Browser werden dabei abgemeldet. Geräte der Team-App bleiben angemeldet.

## Handy nicht zur Hand

Klicken Sie beim Anmelden auf *Ersatzcode verwenden*. Jeder Ersatzcode gilt einmal. Neue erstellen Sie unter *Mein Konto*, die alten gelten dann nicht mehr.

## Handy und Ersatzcodes verloren

Schreiben Sie an support@platzeo.de. Wir prüfen, dass die Anfrage von Ihnen kommt, und setzen die Zwei-Faktor-Anmeldung zurück. Danach sind alle Browser, Geräte der Team-App und verbundenen Anwendungen abgemeldet.

## Der Code wird nicht angenommen

Jeder Code gilt nur einmal, warten Sie auf den nächsten. Prüfen Sie auch, ob Datum und Uhrzeit auf dem Handy automatisch eingestellt sind.

## Zu viele Versuche

Hat jemand mit Ihrem Passwort Codes ausprobiert, legen Sie über *Passwort vergessen* ein neues Passwort fest. Danach können Sie sich in der Regel sofort wieder anmelden.

## Für das ganze Team

Inhaber einer Organisation machen sie unter **Einstellungen → Team** für alle zur Pflicht. Wer noch keine hat, richtet sie beim nächsten Seitenaufruf ein.`,
      },
      {
        slug: "dsgvo-export-loeschung",
        title: "DSGVO: Export und Löschung",
        summary:
          "Wie Sie Anfragen von Gästen auf Auskunft und Löschung erledigen und wie lange Daten bleiben.",
        body: `# Export und Löschung

## Gast-Perspektive

Gäste können selbst:

- über den Link in ihrer Bestätigungsmail ihre Reservierung ansehen, ändern, zusagen und stornieren
- mit einem Gästekonto unter [/my](/my) ihre Reservierungen und Treuekarten ansehen, Newsletter abbestellen und Name, Telefonnummer und Sprache ändern
- in den Einstellungen des Gästekontos mit *Daten herunterladen* alles abrufen, was zu ihrem Konto gespeichert ist: die Kontodaten und, je Restaurant, Reservierungen, Treuekarten mit ihren Buchungen, Anmeldungen zu Veranstaltungen und gebuchte Aktivitäten. Ihre internen Notizen zum Gast sind nicht enthalten.
- dort mit *Konto löschen* das Gästekonto löschen. Dazu bestätigt der Gast sein Passwort; hat das Konto keines, meldet er sich kurz vorher über den Link aus seiner E-Mail neu an. Die Treuekarten bleiben gültig, wenn der Gast nicht ausdrücklich auch sie löscht. Wählt er das, werden seine Karten samt Verlauf gelöscht, und bei Ihnen steht unter **Einstellungen → Protokoll** der Eintrag *Treuekarte gelöscht* mit dem Gast als Auslöser.

Gäste ohne Gästekonto richten Anfragen nach Auskunft oder Löschung an Ihr Restaurant, und Sie erledigen sie im Gästeprofil. Löscht ein Gast sein Gästekonto, bleiben sein Gästeprofil und seine Reservierungen bei Ihrem Restaurant gespeichert, bis Sie sie löschen oder die Aufbewahrungsfrist endet (siehe unten). Das Profil ist danach mit keinem Konto mehr verknüpft, die Ausnahme für Gäste mit Gästekonto gilt für ihn also nicht mehr.

## Restaurant-Perspektive

Im Profil eines Gastes unter **Gäste** finden Sie:

- **Daten exportieren**: alles, was Ihr Restaurant über den Gast gespeichert hat, als Datei (JSON oder CSV).
- **Gast löschen**: entfernt Name, E-Mail, Telefon, Notizen und die Treuekarte des Gastes mit ihrem Verlauf. Die Reservierungen bleiben ohne Personenbezug für Ihre Statistik erhalten. Hat der Gast seine Karte in Apple Wallet oder Google Wallet abgelegt, nimmt platzeo den Namen vom Pass und macht ihn ungültig. Das kann dauern, bis das Handy wieder online ist. Der leere Pass bleibt dort, bis der Gast ihn entfernt. Das Löschen lässt sich nicht rückgängig machen. Solange der Gast noch eine offene Reservierung oder Buchung hat, ist das Löschen gesperrt.

Exportieren können Inhaber und Manager, löschen können nur Inhaber. Das Gästekonto eines Gastes bleibt dabei bestehen, es wird nur von Ihrem Restaurant getrennt.

## Aufbewahrung

platzeo anonymisiert Gästedaten automatisch ${GUEST_RETENTION_MONTHS} Monate nach dem letzten Besuch oder der letzten Buchung. Als Besuch oder Buchung zählen Reservierungen, Anmeldungen zu Veranstaltungen, Buchungen von Aktivitäten, ein Platz auf der Warteliste, eine regelmäßige Reservierung, ein gekaufter Gutschein und bei der Treuekarte ihre Ausgabe, jeder Stempel, jede Punktgutschrift und jede Einlösung.

Dabei werden Name, E-Mail, Telefon, Notizen, der Anlass und die Antworten auf Zusatzfelder entfernt. Die Reservierungen selbst (Datum, Uhrzeit, Personenzahl, Status) bleiben ohne Personenbezug für Ihre Statistik erhalten.

Ausgenommen sind Gäste mit einem verknüpften Gästekonto: Ihre Daten bleiben, solange das Konto besteht. Von Gästen, die Ihren Newsletter bekommen, bleiben nur Name, E-Mail-Adresse und Einwilligung, bis sie ihn abbestellen. Eine Treuekarte allein hält einen Gast nicht: Wurde sie ${GUEST_RETENTION_MONTHS} Monate lang weder gestempelt noch eingelöst, wird der Gast wie jeder andere anonymisiert. Die Prüfung läuft jede Nacht. platzeo hält dabei nur fest, wie viele Gäste anonymisiert wurden, nie wer.

## Aktivitätsprotokoll

Das Protokoll unter **Einstellungen → Protokoll** hält fest, wer im Restaurant was geändert hat. Einträge, die einen Gast nennen (Reservierungen, Gäste, Veranstaltungen, Aktivitäten, Treuekarten), werden nach 12 Monaten gelöscht. Einträge über Logins, auch fehlgeschlagene, bleiben 90 Tage, alle übrigen Einträge 24 Monate.`,
      },
    ],
  },
];

/**
 * Articles that earlier versions of this seed created and that are gone on
 * purpose, because they described something the product does not have.
 * Leaving a slug out of CATEGORIES does not remove its row from a database
 * that already has it; `--update all` and `--sql` do.
 */
const RETIRED_ARTICLES: string[] = [];

/** A PostgreSQL string literal that no article text can break out of. */
function sqlText(value: string): string {
  let tag = "doc";
  while (value.includes(`$${tag}$`)) tag += "x";
  return `$${tag}$${value}$${tag}$`;
}

/**
 * The statements of `--update all`, for a database this script must not open.
 * With `only`, just those articles: their categories are created when missing
 * but not overwritten, and nothing is deleted.
 */
function printSql(only: Set<string> | null): void {
  const out: string[] = only
    ? [
        `-- platzeo.de help articles: generated by \`npx tsx lib/db/seed-docs.ts --sql --update ${[...only].join(",")}\`.`,
        "-- Overwrites only these articles by slug. Nothing else changes.",
        "BEGIN;",
      ]
    : [
        "-- platzeo.de help articles: generated by `npx tsx lib/db/seed-docs.ts --sql`.",
        "-- Overwrites the seed's categories and articles by slug and deletes the",
        "-- retired ones. Articles and categories that are not in the seed stay.",
        "BEGIN;",
      ];
  CATEGORIES.forEach((cat, categoryIdx) => {
    const articles = cat.articles
      .map((a, articleIdx) => ({ a, articleIdx }))
      .filter(({ a }) => !only || only.has(a.slug));
    if (only && articles.length === 0) return;
    out.push(
      `INSERT INTO doc_categories (slug, title, description, icon, sort_order, published) VALUES (${sqlText(cat.slug)}, ${sqlText(cat.title)}, ${sqlText(cat.description)}, ${sqlText(cat.icon)}, ${categoryIdx}, true)`,
      only
        ? "  ON CONFLICT (slug) DO NOTHING;"
        : "  ON CONFLICT (slug) DO UPDATE SET title = EXCLUDED.title, description = EXCLUDED.description, icon = EXCLUDED.icon, updated_at = now();",
    );
    articles.forEach(({ a, articleIdx }) => {
      out.push(
        `INSERT INTO doc_articles (category_id, slug, title, summary, body, sort_order, published) VALUES ((SELECT id FROM doc_categories WHERE slug = ${sqlText(cat.slug)}), ${sqlText(a.slug)}, ${sqlText(a.title)}, ${sqlText(a.summary)}, ${sqlText(a.body)}, ${articleIdx}, true)`,
        "  ON CONFLICT (slug) DO UPDATE SET title = EXCLUDED.title, summary = EXCLUDED.summary, body = EXCLUDED.body, updated_at = now();",
      );
    });
  });
  if (only) {
    const known = new Set(CATEGORIES.flatMap((c) => c.articles.map((a) => a.slug)));
    const unknown = [...only].filter((slug) => !known.has(slug));
    if (unknown.length > 0) throw new Error(`Not in the seed: ${unknown.join(", ")}`);
  } else {
    for (const slug of RETIRED_ARTICLES) {
      out.push(`DELETE FROM doc_articles WHERE slug = ${sqlText(slug)};`);
    }
  }
  out.push("COMMIT;");
  console.log(out.join("\n"));
}

// Article slugs listed after `--update` are upserted (title, summary, body
// overwritten) instead of being skipped on conflict.
function parseUpdateSlugs(argv: string[]): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = arg.startsWith("--update=")
      ? arg.slice("--update=".length)
      : arg === "--update"
        ? argv[++i]
        : null;
    if (!value) continue;
    for (const s of value.split(",")) {
      const slug = s.trim();
      if (slug) out.add(slug);
    }
  }
  return out;
}

async function main() {
  if (process.argv.includes("--sql")) {
    const only = parseUpdateSlugs(process.argv.slice(2));
    printSql(only.size > 0 && !only.has("all") ? only : null);
    return;
  }

  // Same rule as the seed (lib/db/seed/guard.ts): the local docker databases
  // and nothing else, with no override. The documentation seed deletes
  // nothing, so it does not ask for ALLOW_SEED.
  const target = checkLocalDatabaseUrl(process.env.DATABASE_URL, "1");
  if (!target.ok) {
    console.error(`Refusing to run: ${target.reason}.`);
    console.error(
      `The documentation seed only runs against postgres://…@127.0.0.1:${LOCAL_DB_PORT}/{${LOCAL_DB_NAMES.join("|")}}, ` +
        "with DATABASE_URL set explicitly. `node scripts/local.mjs seed` runs it for the local database.",
    );
    process.exit(1);
  }
  const client = postgres(process.env.DATABASE_URL!, { max: 1 });
  const db = drizzle(client, { schema });
  const updateSlugs = parseUpdateSlugs(process.argv.slice(2));
  const updateAll = updateSlugs.delete("all");
  if (updateAll) {
    for (const cat of CATEGORIES) for (const a of cat.articles) updateSlugs.add(a.slug);
  }

  console.log("Seeding documentation…");
  if (updateAll) {
    console.log("  overwriting every article and the category texts");
  } else if (updateSlugs.size > 0) {
    console.log(`  overwriting: ${[...updateSlugs].join(", ")}`);
  }

  let categoryIdx = 0;
  for (const cat of CATEGORIES) {
    // Insert category if missing (slug-unique).
    const insertCategory = db.insert(schema.docCategories).values({
      slug: cat.slug,
      title: cat.title,
      description: cat.description,
      icon: cat.icon,
      sortOrder: categoryIdx,
      published: true,
    });
    if (updateAll) {
      await insertCategory.onConflictDoUpdate({
        target: schema.docCategories.slug,
        set: { title: cat.title, description: cat.description, icon: cat.icon, updatedAt: new Date() },
      });
    } else {
      await insertCategory.onConflictDoNothing({ target: schema.docCategories.slug });
    }

    const [row] = await db
      .select({ id: schema.docCategories.id })
      .from(schema.docCategories)
      .where(sql`${schema.docCategories.slug} = ${cat.slug}`)
      .limit(1);

    if (!row) {
      console.warn(`  ! Category ${cat.slug} not found after upsert`);
      continue;
    }

    let articleIdx = 0;
    for (const a of cat.articles) {
      const insert = db.insert(schema.docArticles).values({
        categoryId: row.id,
        slug: a.slug,
        title: a.title,
        summary: a.summary,
        body: a.body,
        sortOrder: articleIdx,
        published: true,
      });
      if (updateSlugs.has(a.slug)) {
        await insert.onConflictDoUpdate({
          target: schema.docArticles.slug,
          set: {
            title: a.title,
            summary: a.summary,
            body: a.body,
            updatedAt: new Date(),
          },
        });
        updateSlugs.delete(a.slug);
        console.log(`  ↻ ${a.slug} overwritten`);
      } else {
        await insert.onConflictDoNothing({ target: schema.docArticles.slug });
      }
      articleIdx++;
    }

    categoryIdx++;
    console.log(`  ✓ ${cat.slug} (${cat.articles.length} articles)`);
  }

  if (updateAll) {
    for (const slug of RETIRED_ARTICLES) {
      const removed = await db
        .delete(schema.docArticles)
        .where(sql`${schema.docArticles.slug} = ${slug}`)
        .returning({ id: schema.docArticles.id });
      if (removed.length > 0) console.log(`  ✗ ${slug} removed (retired)`);
    }
  }

  console.log("Done.");
  await client.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
