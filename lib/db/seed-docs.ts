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
  PLAN_LIST,
  QUOTA_WARNING_SHARE,
  RESERVATION_PACK,
  STAFF_ENTRY_GRACE_DAYS,
  TRIAL_DAYS,
  TRIAL_REMINDER_DAYS,
} from "../billing/plans";
// Relative import of a module without imports of its own, like the plans.
import { GUEST_RETENTION_MONTHS } from "../guests/retention-period";
import {
  GRACE_BY_PLAN,
  LOYALTY_PRICE,
  PACK_PRICE,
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
        title: "Account anlegen & erstes Restaurant",
        summary:
          "In unter fünf Minuten vom Signup bis zur aktiven Buchungsseite.",
        body: `# Willkommen bei platzeo.de

Dieser Leitfaden führt Sie vom Erstellen Ihres Accounts bis zur ersten angenommenen Reservierung.

## 1. Registrieren

Gehen Sie auf [/signup](/signup) und legen Sie Ihren Account mit Ihrer E-Mail-Adresse an. Ein Passwort vergeben Sie dabei noch nicht: Sie erhalten eine E-Mail mit dem Link *Konto aktivieren*. Der Link ist 72 Stunden gültig. Darüber legen Sie Ihr Passwort fest und melden sich danach an.

Mit der Registrierung beginnt die kostenlose Testphase von ${TRIAL_DAYS} Tagen. Sie hat kein Reservierungslimit und enthält das Treueprogramm. Es wird nichts automatisch abgebucht; einen Tarif buchen Sie unter **Abrechnung** (siehe [Abrechnung und Tarife](/dokumentation/billing)).

> Tipp: Nutzen Sie eine Sammel-E-Mail wie \`reservierung@ihr-restaurant.de\`, damit das ganze Team Benachrichtigungen mitliest.

## 2. Restaurant-Grunddaten

Nach dem ersten Login landen Sie im Admin-Dashboard. Unter **Einstellungen → Restaurant** hinterlegen Sie:

- Name, Adresse und Kontakt
- Primärfarbe und Logo (für Buchungsseite und Wallet-Pässe)
- Standard-Sprache (Deutsch oder Englisch)

## 3. Öffnungszeiten & Schichten

Öffnungszeiten sind die Grundlage für alle Verfügbarkeiten. Legen Sie unter **Einstellungen → Öffnungszeiten** pro Wochentag an:

1. Mittags- und Abendservice getrennt als Schichten
2. Letzte Annahmezeit pro Schicht
3. Pausen oder geschlossene Tage

## 4. Tische anlegen

Unter **Tische** können Sie pro Bereich (z. B. *Innen*, *Terrasse*) Tische mit Kapazität hinzufügen. Der visuelle Grundriss-Editor hilft beim Positionieren.

## 5. Buchungsseite aktivieren

Sobald Öffnungszeiten und Tische stehen, öffnen Sie Ihre öffentliche Buchungsseite unter \`ihr-slug.platzeo.de\`. Die Seite ist sofort live.

## Nächste Schritte

- [Öffnungszeiten und Schichten einrichten](/dokumentation/oeffnungszeiten)
- [Tische und Bereiche definieren](/dokumentation/tische-bereiche)
- [Buchungsseite aktivieren und anpassen](/dokumentation/buchungsseite-aktivieren)`,
      },
      {
        slug: "oeffnungszeiten",
        title: "Öffnungszeiten und Schichten einrichten",
        summary:
          "Wochenplan, Schichten, letzte Annahmezeit und geschlossene Tage.",
        body: `# Öffnungszeiten und Schichten

Öffnungszeiten steuern, wann Gäste reservieren können und welche Slots Ihre Buchungsseite anzeigt.

## Schichten verstehen

Eine *Schicht* ist ein durchgehender Servicezeitraum. Typische Konfigurationen:

- Mittagsservice 12:00 – 14:30
- Abendservice 18:00 – 22:30

Innerhalb einer Schicht werden Slots im Intervall Ihrer **Slot-Intervall**-Einstellung angeboten (z. B. alle 30 Minuten).

## Pro Wochentag

Unter **Einstellungen → Öffnungszeiten** setzen Sie für jeden Wochentag eine oder mehrere Schichten. Ruhetage markieren Sie als *geschlossen*.

## Letzte Annahme

Die *Letzte Annahmezeit* legt fest, wann der letzte Slot einer Schicht buchbar ist. Gäste, die später kommen wollen, sehen diesen Slot nicht mehr.

## Vorlaufzeit

Zwei Stellschrauben steuern, wie spät noch gebucht werden darf:

- **Mindest-Vorlaufzeit** (Stunden) – Default 2 Stunden
- **Maximale Vorlaufzeit** (Tage) – Default 60 Tage

## Sonderfälle

Feiertage und Sonderöffnungszeiten pflegen Sie über die *Ausnahmen*-Liste: Datum + Zeiten oder *geschlossen*. Ausnahmen überschreiben die Wochenregel.`,
      },
      {
        slug: "tische-bereiche",
        title: "Tische und Bereiche definieren",
        summary:
          "Bereiche (Innen, Terrasse), Kapazitäten, Kombinierbarkeit und Grundriss.",
        body: `# Tische und Bereiche

## Bereiche

Ein *Bereich* gruppiert Tische mit ähnlichen Eigenschaften, z. B. *Innen*, *Terrasse*, *Bar*. Unter **Tische → Bereiche** legen Sie sie an und sortieren sie.

## Tisch-Eigenschaften

Jeder Tisch hat:

- Name (Anzeige intern + optional öffentlich)
- Kapazität (min / max Gäste)
- Form (rund, rechteckig, quadratisch)
- Optionaler Turnover (Standarddauer pro Sitzung)

## Kombinierbare Tische

Zwei oder mehr Tische können zu einer größeren Einheit zusammengelegt werden. Das System erkennt automatisch: Ist der Kombi-Tisch gebucht, werden die Einzeltische blockiert (und umgekehrt).

## Grundriss-Editor

Unter **Tische → Grundriss** positionieren Sie Tische per Drag-and-Drop auf einem Canvas. Wände, Trennelemente und Beschriftungen helfen dem Team, sich zu orientieren. Der Grundriss ist identisch in der Web-Admin und in der Staff-App.

## Tischwarnung

Das Feld *Tischwarnung (Minuten)* zeigt auf der Tisch-Ansicht ein Warnsymbol, wenn ein Tisch länger als die eingestellte Zeit über seine Plan-Dauer hinaus besetzt ist.`,
      },
      {
        slug: "buchungsseite-aktivieren",
        title: "Buchungsseite aktivieren",
        summary:
          "Öffentliche URL, Aktivierungs-Toggle und Deaktivierungs-Hinweis.",
        body: `# Buchungsseite aktivieren

Jedes Restaurant erhält automatisch eine öffentliche Buchungsseite unter \`ihr-slug.platzeo.de\`.

## Slug ändern

Der Slug ist in den URLs enthalten. Änderungen unter **Einstellungen → Restaurant** schlagen auf die Buchungsseite und alle Embed-Integrationen durch.

## Aktiv / Inaktiv

Unter **Buchungsseite → Status** schalten Sie die Seite auf *aktiv* oder *inaktiv*. Eine inaktive Seite zeigt einen konfigurierbaren Hinweistext (**Einstellungen → Deaktivierungs-Hinweis**) und nimmt keine Reservierungen an.

## Custom Domain

Eine eigene Domain wie \`reservierung.ihr-restaurant.de\` ist in jedem Tarif möglich. Sie können sie nicht selbst einstellen: Der Support richtet sie auf Anfrage ein und unterstützt bei DNS und SSL-Zertifikat.`,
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
          "Vom eingehenden Online-Booking bis zum Check-out, inkl. Status-Lebenszyklus.",
        body: `# Reservierungsfluss

## Status-Lebenszyklus

Jede Reservierung durchläuft folgende Status:

1. **pending** – Gast hat reserviert, Restaurant hat noch nicht bestätigt. Nur im *Request*-Modus relevant.
2. **confirmed** – Bestätigt, Platz reserviert.
3. **seated** – Gast sitzt am Tisch.
4. **completed** – Service beendet, Tisch ist wieder frei.
5. **cancelled** – Durch Gast oder Restaurant storniert.
6. **no_show** – Gast ist nicht erschienen.

## Instant vs. Request

Unter **Einstellungen → Buchung** wählen Sie den Bestätigungsmodus:

- **Instant** – Reservierung ist sofort bestätigt.
- **Request** – Jede Buchung landet als \`pending\` im Dashboard und muss manuell bestätigt werden.

Sie können den Request-Modus auch nur *ab einer bestimmten Gästezahl* aktivieren, z. B. Gruppen ab 6 Personen.

## Benachrichtigungen

Gäste erhalten automatisch Bestätigungen per E-Mail. Änderungen am Status (Bestätigung, Stornierung) lösen ebenfalls E-Mails aus.

## Im Admin

Im Kalender ([/admin/calendar](/admin/calendar)) sehen Sie alle Reservierungen als Tages-, Wochen- oder Monatssicht. Ein Klick auf eine Reservierung öffnet das Detail-Panel mit allen Aktionen.`,
      },
      {
        slug: "manuelle-buchung",
        title: "Manuelle Buchungen und Walk-ins",
        summary:
          "Telefonreservierungen, Laufkundschaft und Sonderfälle schnell erfassen.",
        body: `# Manuelle Buchungen anlegen

Nicht jede Reservierung kommt online. Für Telefon- und Spontangäste stehen zwei Wege zur Verfügung.

## Neue Reservierung

Button *+ Neue Reservierung* (oben rechts im Admin) öffnet ein Formular:

1. Datum, Uhrzeit, Gästezahl
2. Gast anlegen oder aus Profilen auswählen
3. Optional: Anlass, Notizen, Tags
4. Tisch zuweisen oder offen lassen (Auto-Zuweisung)

Die Reservierung ist sofort \`confirmed\`.

## Walk-in

Für Laufkundschaft, die bereits am Tisch sitzt, nutzen Sie den Walk-in-Dialog. Der Gast bekommt keinen E-Mail-Flow; Start- und Endzeit basieren auf *jetzt*.

## Kapazitäts-Check

Wenn kein Tisch passt, warnt das System. Sie können trotzdem bestätigen (*Kapazität ignorieren*), Übersetzung: die Reservierung wird angenommen, auch wenn kein freier Tisch verfügbar ist.`,
      },
      {
        slug: "gaesteprofile",
        title: "Gästeprofile und Notizen",
        summary:
          "Stammgäste erkennen, Präferenzen und Notizen dauerhaft speichern.",
        body: `# Gästeprofile

platzeo.de legt zu jeder Reservierung ein Gastprofil an. Existiert die E-Mail bereits, werden alle Buchungen verknüpft.

## Was wird gespeichert

- Name, E-Mail, Telefon
- Notizen (intern)
- Tags (z. B. *Allergiker*, *VIP*)
- Besuchshistorie mit allen vergangenen Reservierungen
- Durchschnittliche Gruppengröße und Gesamtanzahl an Besuchen

## Tags verwalten

Unter **Gäste → Tags** legen Sie Tags an und vergeben Farben. Tags filtern die Gästeliste und können Reservierungen direkt zugeordnet werden.

## DSGVO und Löschung

Gäste können unter [/my](/my) selbst Datenexport und Löschung anfordern. Alternativ löscht das Personal ein Profil unter **Gäste → Detail → Löschen**; personenbezogene Daten werden anonymisiert, die Reservierungshistorie bleibt für Statistik erhalten.`,
      },
      {
        slug: "no-shows-stornos",
        title: "No-Shows und Stornierungen",
        summary:
          "Wie Sie mit nicht erschienenen Gästen und Last-Minute-Absagen umgehen.",
        body: `# No-Shows und Stornierungen

## Stornierung durch den Gast

Jede Bestätigungsmail enthält einen persönlichen Link zum Stornieren oder Ändern der Reservierung. Intern wird die Reservierung auf \`cancelled\` gesetzt, der Tisch wird frei.

## Stornierung durch das Restaurant

Im Detailpanel einer Reservierung finden Sie *Stornieren*. Ein optionaler Grund wird in den Notizen gespeichert, der Gast erhält eine Stornomail.

## No-Show markieren

Ist der Gast zur Zeit nicht erschienen, markieren Sie die Reservierung als \`no_show\`. Vorteil: die Kennzahl taucht in der Analytics auf, und das Gastprofil sammelt No-Show-Markierungen – hilft bei wiederholten Mustern.

## Automatische No-Show-Erkennung

Ab *Tischwarnung (Minuten)* nach der geplanten Startzeit zeigt die Tischansicht eine Warnung. Eine automatische Status-Änderung findet nicht statt – das bleibt manuell, um Fehlalarme zu vermeiden.`,
      },
    ],
  },

  {
    slug: "tische",
    title: "Tische & Grundriss",
    description:
      "Tische, Bereiche, Kombis und Live-Status während des Services.",
    icon: "Armchair",
    articles: [
      {
        slug: "floor-plan-editor",
        title: "Grundriss-Editor",
        summary:
          "Tische, Wände, Trenner und Labels auf einem Canvas positionieren.",
        body: `# Grundriss-Editor

Der Grundriss-Editor unter **Tische → Grundriss** bildet Ihren Gastraum ab.

## Elemente

- **Tische** – aus der Tischliste werden Rechtecke oder Kreise; Ziehen positioniert, Rotieren per Handle.
- **Wände** – durchgezogene Linien.
- **Trenner** – gestrichelte Linien (z. B. Raumteiler).
- **Labels** – Textbeschriftungen für Bereiche.

## Per-Kante-Sitzplätze

Für rechteckige Tische stellen Sie pro Kante (oben, unten, links, rechts) ein, wieviele Sitzplätze dort sein sollen. Wichtig für korrekte Anzeige in der Staff-App und für kombinierte Tische.

## Speichern

Änderungen werden lokal gesammelt und mit *Speichern* oben rechts persistiert. Andere Geräte sehen den neuen Grundriss sofort nach dem Laden.`,
      },
      {
        slug: "tisch-status",
        title: "Tisch-Status während des Services",
        summary:
          "free, reserved, occupied, maintenance – was bedeuten die Farben?",
        body: `# Tisch-Status

Im Live-Modus (Tagesansicht) hat jeder Tisch einen Status mit Farbcode:

- **Free** – neutrales Grau: kein Gast, keine anstehende Reservierung in der nächsten Stunde.
- **Reserved** – Gelb: Reservierung steht bevor, Tisch noch leer.
- **Occupied** – Grün: Gast sitzt (\`seated\` Status).
- **Maintenance** – Rot: Tisch ist manuell gesperrt (z. B. Defekt).

## Aktionen per Klick

Klick auf einen Tisch im Live-Modus öffnet das Aktionsmenü:

- *Einsetzen* – nächste Reservierung als \`seated\` markieren
- *Tisch frei* – laufende Reservierung auf \`completed\`
- *Wartung* – Tisch sperren

## Kombinierbare Tische

Wird ein Kombi-Tisch genutzt, werden die Einzeltische gesperrt und mit gestricheltem Rahmen angezeigt.`,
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
          "Farben, Schriftart, Corner-Radius, Hero-Stil und Custom CSS.",
        body: `# Design der Buchungsseite

Unter **Buchungsseite** bearbeiten Sie das Aussehen Ihrer öffentlichen Reservierungsseite ohne Code.

## Primärfarbe

Die Primärfarbe färbt Buttons, Akzente und Links. Wählen Sie einen Hex-Wert, der zu Ihrem Brand passt. platzeo errechnet automatisch passende Hell-/Dunkelvarianten.

## Theme & Typo

- **Theme-Modus** – light, dark oder automatisch nach Systemeinstellung des Besuchers.
- **Schriftart** – fünf Schriften zur Auswahl. platzeo liefert sie selbst aus, Ihre Gäste werden dafür mit keinem anderen Anbieter verbunden.
- **Corner Radius** – 0 bis 24 px, beeinflusst Inputs, Cards und Buttons.
- **Button-Stil** – *filled*, *outline* oder *text*.

## Hero

Der Hero-Bereich ist der obere Teil Ihrer Seite. Stile:

- **Gradient** – Farbverlauf aus Primärfarbe
- **Image** – Ihr Hero-Bild (vollflächig)
- **Minimal** – einfacher Header ohne großes Bild

## Custom CSS

Für Power-User: unter *Erweitert → Custom CSS* können Sie beliebige CSS-Regeln hinzufügen. Scope ist auf die Buchungsseite beschränkt.`,
      },
      {
        slug: "texte-anpassen",
        title: "Texte und Sprache",
        summary:
          "Überschriften, Schritte, Bestätigungen – alles frei editierbar.",
        body: `# Texte anpassen

Alle sichtbaren Texte auf der Buchungsseite sind editierbar. Unter **Buchungsseite → Inhalte** finden Sie:

- **Seitentitel** – Browser-Tab und OpenGraph
- **Begrüßungstext** – über der ersten Auswahl
- **Formular-Überschrift** – über Gast-Daten
- **Schritt-Labels** – \`Schritt 1\`, \`Schritt 2\`, \`Schritt 3\`
- **Bestätigungsnachricht** – nach erfolgreicher Buchung
- **Wartend-Nachricht** – im Request-Modus
- **Footer-Text** – unten auf der Seite

## Mehrsprachig

Die Oberfläche selbst wird in Deutsch oder Englisch ausgeliefert (**Buchungsseite → Sprache**). Ihre eigenen Texte gelten zweisprachig parallel, sofern Sie sie in beiden Sprachen pflegen.`,
      },
      {
        slug: "form-felder",
        title: "Formular-Felder konfigurieren",
        summary:
          "Telefon, Notizen, Anlass, AGB, Newsletter und Custom Fields.",
        body: `# Formular-Felder

Steuern Sie unter **Buchungsseite → Formular**, welche Felder der Gast ausfüllen muss.

## Standard-Felder

- **Telefon** – sichtbar / versteckt
- **Notizen** – optionales Freitextfeld
- **Anlass** – Geburtstag, Geschäftsessen, ... (Liste frei konfigurierbar)

## AGB und Newsletter

- **AGB akzeptieren** – Checkbox mit Link zu Ihrer AGB-Seite.
- **Newsletter-Opt-in** – mit eigener Label-Formulierung (Consent muss klar sein).

## Custom Fields

Fügen Sie eigene Felder hinzu: Label, Typ (Text, Auswahl, Checkbox), Pflicht ja/nein. Die Werte landen als JSON in den Reservierungsnotizen.

## Party Size Style

- **Buttons** – Gast tippt auf 2 / 3 / 4 / … (klar und schnell).
- **Stepper** – Plus-Minus-Widget (Platz-sparend auf Mobile).`,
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
          "Stempel vs. Punkte, Belohnungen, Gültigkeit und Startbonus.",
        body: `# Treueprogramm konfigurieren

Unter **Treueprogramm** aktivieren Sie das Loyalty-System. Pro Restaurant gibt es genau ein aktives Programm.

Das Treueprogramm ist in der Testphase enthalten. Danach ist es ein Add-on für ${LOYALTY_PRICE} pro Monat zusätzlich zum Tarif, das die Inhaberin oder der Inhaber unter **Abrechnung** bucht. Was nach einer Kündigung des Add-ons gilt, steht unter [Abrechnung und Tarife](/dokumentation/billing).

## Modus wählen

- **Stempelkarte** – Klassiker: Pro Besuch 1 Stempel, bei N Stempeln gibt es eine Belohnung.
- **Punkte** – flexibler: Pro Besuch X Punkte, Gast kann aus mehreren Belohnungen wählen.

## Einheitenname

Sie können die Einheit umbenennen: statt *Punkt / Punkte* z. B. *Stern / Sterne*, oder *Kaffee / Kaffees*. Einfluss auf alle Anzeigetexte.

## Belohnungen

Unter **Treueprogramm → Belohnungen** legen Sie an:

- Titel und Beschreibung
- Kostenstelle (Stempelanzahl oder Punkte)
- Gutschein-Typ: Prozent, Festbetrag, Gratisartikel, Custom
- Gültigkeitszeitraum und maximale Einlösungen

## Startbonus

Neue Gäste bekommen optional einen Startbonus bei der ersten Ausgabe der Karte (z. B. 1 Gratis-Stempel).`,
      },
      {
        slug: "wallet-paesse",
        title: "Apple und Google Wallet",
        summary:
          "Pässe direkt aufs Handy – Ausstellung, Updates und Push-Benachrichtigungen.",
        body: `# Wallet-Pässe

Treuekarten existieren als signierte Pässe in Apple Wallet und Google Wallet. Der Gast scannt einen QR-Code oder klickt einen Link – der Pass landet im Wallet.

## Apple Wallet

- Pässe werden mit einem Pass-Type-Identifier signiert (managed by platzeo).
- Nach dem Hinzufügen registriert das Gerät einen Push-Token. Änderungen (neuer Stempel, Einlösung) pushen wir per APNs an das Gerät – die Karte aktualisiert sich automatisch.

## Google Wallet

Google Wallet nutzt Loyalty-Class-IDs. Pass-Updates erfolgen über die Google Wallet API, ebenfalls automatisch.

## Pass-Design

Unter **Treueprogramm → Karten-Design** stellen Sie ein:

- Hintergrundfarbe
- Hero-Nachricht (eine Zeile, oben auf der Karte)
- Textfarbe
- Rückseiten-Felder: Telefon, Website, Instagram, Freitext`,
      },
      {
        slug: "stempel-buchen",
        title: "Stempel und Einlösungen (Staff-Flow)",
        summary:
          "Wie das Personal am Tisch Stempel vergibt und Belohnungen einlöst.",
        body: `# Stempeln und Einlösen

## Mit Staff-App

In der platzeo Staff-App gibt es den Button *QR scannen*. Das Handy öffnet die Kamera, der Gast zeigt seinen Wallet-Pass oder seine Karten-E-Mail.

- Nach dem Scan sehen Sie die Karte: aktuelle Stempel/Punkte, offene Belohnungen.
- *Stempel vergeben* – 1 Stempel / konfigurierbare Punktmenge wird gebucht.
- *Einlösen* – verfügbare Belohnung auswählen, Einlösung wird protokolliert.

## Mit Web-Admin

Unter **Treueprogramm → Karten** suchen Sie nach Gast oder Kartennummer und führen Stempel/Einlösung direkt aus. Praktisch, wenn der Gast sein Handy vergessen hat.

## Protokoll

Jede Transaktion wird in \`loyalty_transactions\` gespeichert (Typ: \`earn\`, \`redeem\`, \`adjust\`, \`expire\`). Sie sehen die Historie in der Kartenansicht und in Analytics.`,
      },
    ],
  },

  {
    slug: "staff-app",
    title: "Staff-App",
    description:
      "Mobile App für iOS und Android – Reservierungen, Tische, Loyalty unterwegs.",
    icon: "Smartphone",
    articles: [
      {
        slug: "staff-app-installieren",
        title: "Staff-App installieren",
        summary:
          "Android APK, iOS TestFlight und Geräte-Kopplung per QR-Code.",
        body: `# Staff-App installieren

Die platzeo Staff-App läuft auf iOS und Android. Sie ist auf den Service-Betrieb optimiert: groß, schnell, Touch-first.

## Installation

- **Android** – APK-Download unter **Admin → Staff-App** oder direkt aus [/admin/staff-app](/admin/staff-app).
- **iOS** – TestFlight-Einladung (auf Anfrage über den Support).

## Gerät koppeln

Nach dem ersten Start fordert die App einen Kopplungscode. Generieren Sie den Code im Web-Admin unter **Admin → Staff-App → Neues Gerät**. Der Code ist ein 6-stelliger QR, der in der App gescannt wird.

Alternativ: Login per E-Mail und Passwort des Staff-Accounts.

## Geräte-Management

Jedes gekoppelte Gerät wird unter **Admin → Staff-App → Geräte** aufgelistet. Sie sehen Gerätename, OS und letzten Einsatz. Im Verlust-Fall können Sie das Gerät remote abmelden (*Lock Device*); der Bearer-Token wird sofort ungültig.`,
      },
      {
        slug: "staff-app-screens",
        title: "Funktionen der Staff-App",
        summary:
          "Dashboard, Reservierungen, Tische, Kalender, Gäste und QR-Scanner.",
        body: `# Staff-App Funktionen

## Dashboard

Start-Screen pro Schicht: aktuelle Kennzahlen (heute erwartet, bereits gesessen, noch ausstehend), nächste Reservierungen und Quick-Actions (Walk-in, Neue Reservierung, QR scannen).

## Reservierungen

Tabellen-Ansicht mit Filter *Heute / Kommend / Vergangen*. Tap auf eine Reservierung öffnet das Detailsheet – bestätigen, stornieren, setzen, No-Show.

## Tische

Grundriss oder Liste. Pro Tisch Status-Ribbon in Echtzeit. Tap öffnet Aktionen (Einsetzen, Frei, Wartung).

## Kalender

Monatsübersicht mit Heatmap pro Tag. Tap auf Tag → Tagesliste.

## Gäste

Volltextsuche über Namen, E-Mail, Telefon. Detailprofil mit Historie und Notizen.

## QR scannen

Universal-Scanner: akzeptiert Staff-Login-Codes (Kopplung) und Gast-QRs (Check-in, Loyalty-Karte).`,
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

Ihre gehostete Buchungsseite liegt unter \`https://ihr-slug.platzeo.de\`. Für das Einbinden in Ihre eigene Website gibt es eine schlanke Variante ohne Kopfzeile: \`https://ihr-slug.platzeo.de/embed\`.

> Ersetzen Sie \`ihr-slug\` überall durch den Slug Ihres Restaurants (Admin → *Buchungsseite*).

## Snippet

\`\`\`
<iframe
  data-platzeo-embed
  src="https://ihr-slug.platzeo.de/embed?id=reservierung&theme=auto"
  title="Reservierung"
  style="width:100%;border:0;min-height:560px"></iframe>
<script async src="https://platzeo.de/widget.js"></script>
\`\`\`

Das Attribut \`data-platzeo-embed\` sorgt dafür, dass \`widget.js\` den iFrame erkennt und die **Höhe automatisch anpasst** – in jedem Schritt der Buchung, ohne Scrollbalken im iFrame. Ohne das Skript bleibt die Höhe fix; wählen Sie dann mindestens \`height="900"\`.

## URL-Parameter

Alle Parameter sind optional und werden an \`/embed?…\` angehängt:

- \`id\` – Instanz-Kennung, wird in allen Events mitgeschickt (wichtig bei mehreren iFrames auf einer Seite)
- \`theme\` – \`light\`, \`dark\` oder \`auto\` (folgt der Systemeinstellung des Gastes)
- \`primary\` – Hex-Farbe, überschreibt Ihre Primärfarbe (mit oder ohne \`#\`)
- \`lang\` – \`de\` oder \`en\`, überschreibt die Sprache der Buchungsseite
- \`compact=1\` – blendet den Kopfbereich (Logo, Begrüßungstext, Adresse) aus
- \`seamless=1\` – transparenter Hintergrund ohne Karte und Schatten, fügt sich in Ihr Layout ein

Beispiel: \`https://ihr-slug.platzeo.de/embed?lang=en&theme=dark&compact=1\`

## Events

\`widget.js\` löst auf \`document\` zwei Events aus, z. B. für Analytics oder eigene Dankeseiten:

\`\`\`
document.addEventListener("platzeo:booking-confirmed", (e) => {
  // e.detail = { id: "reservierung", slug: "ihr-slug", step: "done" }
});

document.addEventListener("platzeo:step-changed", (e) => {
  // e.detail.step: "datetime" | "guest" | "confirm" | "done"
});
\`\`\`

## Theming

Der iFrame verwendet Ihr komplettes Design aus dem Admin (Farben, Schrift, Ecken, eigenes CSS). Über \`primary\`, \`theme\` und \`seamless\` passen Sie die Darstellung pro Einbindung an, ohne die Einstellungen im Admin zu ändern.`,
      },
      {
        slug: "js-widget",
        title: "JavaScript-Widget",
        summary:
          "Zwei Zeilen HTML: das Widget rendert die Buchung direkt in Ihre Seite und passt die Höhe automatisch an.",
        body: `# JavaScript-Widget

Das Widget bindet die Buchungsseite an einer beliebigen Stelle Ihrer Website ein. Es lädt \`https://ihr-slug.platzeo.de/embed\` in einen iFrame, kümmert sich um die **automatische Höhe** und stellt Events bereit.

## Snippet

\`\`\`
<div data-platzeo-booking="ihr-slug"></div>
<script async src="https://platzeo.de/widget.js"></script>
\`\`\`

Fertig. Das Skript sucht beim Laden alle Elemente mit \`data-platzeo-booking\` und rendert dort das Buchungsformular. Mehrere Widgets auf einer Seite sind möglich.

## Konfiguration

Optionen als \`data\`-Attribute auf dem \`<div>\`:

- \`data-theme\` – \`light\`, \`dark\` oder \`auto\` (folgt der Systemeinstellung des Gastes)
- \`data-primary\` – Hex-Farbe, überschreibt Ihre Primärfarbe
- \`data-lang\` – \`de\` oder \`en\`
- \`data-compact="1"\` – blendet den Kopfbereich (Logo, Begrüßungstext, Adresse) aus
- \`data-seamless="1"\` – transparenter Hintergrund ohne Karte, fügt sich in Ihr Layout ein
- \`data-id\` – Instanz-Kennung, wird in Events mitgeschickt (Default \`platzeo-1\`, \`platzeo-2\`, …)
- \`data-min-height\` – Mindesthöhe in px, bevor die erste Höhenmeldung eintrifft (Default \`560\`)

Beispiel:

\`\`\`
<div data-platzeo-booking="ihr-slug"
     data-theme="auto"
     data-primary="#14422b"
     data-lang="en"
     data-compact="1"></div>
<script async src="https://platzeo.de/widget.js"></script>
\`\`\`

## JavaScript-API

Für dynamisch gerenderte Seiten (SPA, Tabs, Modals) steht \`window.Platzeo\` bereit:

\`\`\`
// Widget in ein Element mounten (Element oder CSS-Selektor)
Platzeo.mount("#reservierung", "ihr-slug", {
  theme: "auto",
  primary: "#14422b",
  lang: "de",
  compact: false,
  seamless: false,
  id: "reservierung",
  minHeight: 560,
});

// Neu hinzugefügte data-platzeo-booking-Elemente einsammeln
Platzeo.refresh();
\`\`\`

## Events abonnieren

Das Widget löst auf \`document\` zwei Events aus – z. B. für Analytics oder eine eigene Dankeseite:

\`\`\`
document.addEventListener("platzeo:booking-confirmed", (e) => {
  // e.detail = { id: "reservierung", slug: "ihr-slug", step: "done" }
});

document.addEventListener("platzeo:step-changed", (e) => {
  // e.detail = { id, slug, step }
  // step: "datetime" | "guest" | "confirm" | "done"
});
\`\`\`

## Eigener iFrame?

Wenn Sie den iFrame selbst schreiben möchten, ergänzen Sie \`data-platzeo-embed\` – dann übernimmt \`widget.js\` Höhe und Events auch dort. Details im Artikel *iFrame-Embed einbauen*.`,
      },
      {
        slug: "wordpress-plugin",
        title: "WordPress-Plugin",
        summary:
          "Gutenberg-Block oder Shortcode direkt in WordPress verwenden.",
        body: `# WordPress-Plugin

Das platzeo-Plugin ergänzt WordPress um einen Gutenberg-Block und einen Shortcode.

## Installation

1. Plugin von [/wordpress-plugin](/wordpress-plugin) herunterladen (ZIP).
2. In WordPress: *Plugins → Installieren → Plugin hochladen*.
3. Aktivieren.

## Einstellungen

Unter *Einstellungen → platzeo* tragen Sie ein:

- Restaurant-Slug
- Optional: Primärfarbe-Override

## Gutenberg-Block

Im Gutenberg-Editor gibt es den Block *platzeo Reservierung*. Einfügen → Slug bestätigen → fertig.

## Shortcode

\`\`\`
[platzeo slug="ihr-slug"]
\`\`\`

Zusätzliche Attribute: \`mode="inline"\` (iFrame) oder \`mode="button"\` (Widget-Stil).

## Fehlerbehebung

- Leere Darstellung? Prüfen Sie, dass der Slug korrekt ist und die Buchungsseite aktiv.
- Cache-Plugins? Löschen Sie den Cache nach Änderungen am Slug.`,
      },
    ],
  },

  {
    slug: "api",
    title: "API & Webhooks",
    description: "REST-API und ausgehende Event-Webhooks für eigene Integrationen.",
    icon: "Webhook",
    articles: [
      {
        slug: "api-authentifizierung",
        title: "API-Authentifizierung",
        summary:
          "API-Keys anlegen und Bearer-Token nutzen.",
        body: `# API-Authentifizierung

platzeo.de bietet eine REST-API, die mit API-Keys autorisiert wird.

## API-Key erstellen

1. **Admin → API-Keys → Neuer Key**
2. Name und Berechtigungs-Scope wählen (Read-only oder Full).
3. Der Key wird *einmalig* angezeigt – notieren und sicher speichern.

## Token-Austausch

Der API-Key wird gegen ein kurzlebiges Bearer-Token getauscht:

\`\`\`
POST /api/auth/token
Content-Type: application/json

{ "apiKey": "plz_live_..." }
\`\`\`

Antwort: \`{ "access_token": "...", "expires_in": 3600 }\`.

## Nutzung

Das Token wandert in den Authorization-Header:

\`\`\`
Authorization: Bearer <access_token>
\`\`\`

## Rate Limits

Standard: 60 Requests / Minute pro Key. In Analytics sehen Sie Verbrauch und Rejections. Pro Plan können höhere Limits freigeschaltet werden.`,
      },
      {
        slug: "webhook-events",
        title: "Webhook-Events",
        summary:
          "Echtzeit-Benachrichtigungen bei Reservierungs- und Loyalty-Ereignissen.",
        body: `# Webhook-Events

Webhooks sind HTTP-POST-Requests, die platzeo an Ihre Endpoints sendet, sobald etwas passiert.

## Registrieren

Unter **Admin → Webhooks → Neu**:

1. Ziel-URL (\`https://...\`)
2. Events abonnieren (Multi-Select)
3. Secret auto-generiert – mit HMAC-SHA256 signieren wir jeden Payload.

## Events

- \`reservation.created\`
- \`reservation.confirmed\`
- \`reservation.cancelled\`
- \`reservation.seated\`
- \`reservation.completed\`
- \`reservation.no_show\`
- \`loyalty.stamp_added\`
- \`loyalty.reward_redeemed\`

## Signaturprüfung

Header \`X-Platzeo-Signature\` enthält den HMAC. Verify in Node:

\`\`\`
const expected = crypto
  .createHmac("sha256", secret)
  .update(rawBody)
  .digest("hex");
const ok = crypto.timingSafeEqual(
  Buffer.from(expected),
  Buffer.from(received),
);
\`\`\`

## Retry

Nicht-2xx-Antworten werden mit exponentiellem Backoff bis zu 5 Mal wiederholt. Danach landet der Delivery-Attempt als *failed* im Webhook-Log.`,
      },
      {
        slug: "api-endpunkte",
        title: "Wichtige API-Endpunkte",
        summary:
          "Availability-Check, Reservierungen anlegen, Gäste, Loyalty.",
        body: `# Wichtige Endpunkte

Die vollständige Referenz finden Sie unter [/api-referenz](/api-referenz). Hier die häufigsten Aufrufe.

## Verfügbarkeit prüfen

\`\`\`
GET /api/booking/{slug}/availability?date=2026-05-01&partySize=4
\`\`\`

Antwort: Array von Slot-Objekten \`{ time, available, tableIds }\`.

## Reservierung anlegen

\`\`\`
POST /api/booking/{slug}/reservations
{
  "date": "2026-05-01",
  "time": "19:30",
  "partySize": 4,
  "firstName": "Erika",
  "lastName": "Mustermann",
  "email": "erika@example.com",
  "phone": "+49 151 1234567"
}
\`\`\`

## Reservierungen listen

\`\`\`
GET /api/reservations?date=2026-05-01&status=confirmed
\`\`\`

Authentifizierung per Bearer-Token erforderlich.

## Status ändern

\`\`\`
PATCH /api/reservations/{id}
{ "status": "seated", "tableId": "..." }
\`\`\`

## Loyalty stempeln

\`\`\`
POST /api/loyalty/{slug}/stamp
{ "cardId": "...", "delta": 1 }
\`\`\``,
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

Eine Organisation wird bei der Registrierung automatisch angelegt (Name = Name des Restaurants). Weitere Restaurants können Sie nicht selbst anlegen: Schreiben Sie dem Support, er richtet sie in Ihrer Organisation ein, soweit Ihr Tarif es zulässt.

## Tarife

Alle Tarife enthalten jede Funktion. Sie unterscheiden sich in der Zahl der Restaurants und im Monatskontingent:

${PLAN_LIST.map((p) => `- **${p.name}** – ${euro(p.priceCents)} pro Monat, ${restaurantsText(p)}, ${quotaText(p)}${p.reservationQuota == null ? ", priorisierter Support" : ""}.`).join("\n")}

Das Treueprogramm ist ein Add-on für ${LOYALTY_PRICE} pro Monat. Einzelheiten zu Kontingent, Paketen und Tarifwechsel stehen unter [Abrechnung und Tarife](/dokumentation/billing).

## Zentrale Rollen

Ein *Organisationsinhaber* hat Zugriff auf alle Restaurants der Organisation. *Inhaber* sind auf ihr eigenes Haus beschränkt.`,
      },
      {
        slug: "rollen",
        title: "Nutzer-Rollen",
        summary:
          "Organisationsinhaber, Inhaber, Manager, Empfang, Buchhaltung, Service – wer darf was.",
        body: `# Rollen und Rechte

## Rollen

- **Plattform-Admin** – Mitarbeiter von platzeo.de mit globalem Zugriff.
- **Organisationsinhaber** – alle Restaurants der eigenen Organisation, Abrechnung, Benutzer.
- **Inhaber** – alle Rechte in einem Restaurant, einschließlich Abrechnung, Team und Rollen.
- **Manager** – führt den Betrieb und richtet das Restaurant ein. Keine Abrechnung.
- **Empfang** – Reservierungen, Gäste, Tischstatus und Treuekarten im Tagesgeschäft, keine Konfiguration.
- **Buchhaltung** – sieht Abrechnung, Rechnungen und Auswertungen. Ändert nichts.
- **Service** – sieht den Tagesplan, ändert Reservierungs- und Tischstatus, stempelt Treuekarten.
- **Nur ansehen** – sieht den Tagesplan und die Tische, zum Beispiel in der Küche.

Tarif, Zahlungsmittel und Kündigung können nur Inhaber und Organisationsinhaber ändern. Die Rolle Buchhaltung kann die Seite **Abrechnung** lesen.

## Staff-App-Zugriff

Die Rolle Empfang ist für die Staff-App ausgelegt: minimale Rechte, maximale Geschwindigkeit.

## Einladungen

Neue Teammitglieder laden Sie per E-Mail ein: **Admin → Einstellungen → Team → Einladen**. Der Empfänger setzt sein Passwort über einen Link.`,
      },
      {
        slug: "impersonation",
        title: "Impersonation für Support",
        summary:
          "Platform-Admins können sich in ein Restaurant einloggen, ohne Rollen zu ändern.",
        body: `# Impersonation

Für Support-Fälle können Platform-Admins im Namen eines Restaurants agieren.

## Funktion aktivieren

Unter **Platform → Restaurants → [Name] → Impersonieren** setzt platzeo ein Cookie, das den aktiven Admin auf das ausgewählte Restaurant mappt.

## Sichtbarkeit

Ein gelbes Banner am oberen Bildschirmrand zeigt jederzeit, dass Sie impersonieren. Aktionen werden mit Ihrer Identität geloggt; in den Audit-Logs erscheint der Eintrag als *admin action on behalf of Y*.

## Beenden

Click auf *Impersonation beenden* im Banner oder Logout. Das Cookie wird gelöscht.`,
      },
      {
        slug: "billing",
        title: "Abrechnung und Tarife",
        summary:
          "Testphase, Tarife, Kontingent, Reservierungspakete, Rechnungen und Kündigung.",
        body: `# Abrechnung und Tarife

Alles zur Abrechnung finden Sie im Admin unter **Abrechnung**. Tarif, Zahlungsmittel und Kündigung können nur Inhaber und Organisationsinhaber ändern; die Rolle Buchhaltung kann die Seite lesen. Abgerechnet wird über Stripe, monatlich im Voraus. Eine jährliche Abrechnung gibt es nicht.

## Testphase

Jeder neue Account startet mit ${TRIAL_DAYS} Tagen Testphase, ohne Kreditkarte. In dieser Zeit gibt es kein Reservierungslimit, und das Treueprogramm ist enthalten. Die Testphase endet am ${TRIAL_DAYS}. Tag um 23:59 Uhr. Es wird nichts automatisch abgebucht. platzeo erinnert Sie per E-Mail: ${TRIAL_REMINDER_DAYS.filter((d) => d > 0).map((d) => (d === 1 ? "1 Tag" : `${d} Tage`)).join(" und ")} vor dem Ende und am letzten Tag.

Ohne Tarif wird die Online-Reservierung danach pausiert (siehe unten). Einen Tarif können Sie vor oder nach dem Ende der Testphase buchen.

## Tarife

Alle Tarife enthalten jede Funktion.

${PLAN_LIST.map((p) => `- **${p.name}** – ${euro(p.priceCents)} pro Monat, ${restaurantsText(p)}, ${quotaText(p)}${p.reservationQuota == null ? ", priorisierter Support" : ""}.`).join("\n")}

## Was zum Kontingent zählt

Gezählt werden Reservierungen, die Gäste selbst online vornehmen: über die Buchungsseite, das eingebettete Widget oder das WordPress Plugin. Reservierungen, die Ihr Team einträgt (Telefon, Walk-in), zählen nie, ebenso wenig Anmeldungen zu Veranstaltungen und Buchungen von Aktivitäten.

- Das Kontingent gilt je Kalendermonat nach deutscher Zeit und für alle Restaurants der Organisation zusammen.
- Maßgeblich ist der Tag, an dem die Reservierung eingeht, nicht der Tag des Besuchs.
- Wird eine Reservierung vor ihrem Beginn storniert, wird sie wieder gutgeschrieben.
- Nicht erschienene Gäste (No-Shows) zählen.

## Wenn das Kontingent aufgebraucht ist

1. Zuerst werden Reservierungen aus Ihrem Paket-Guthaben verbraucht.
2. Danach nimmt die Buchungsseite weitere Online-Reservierungen aus Kulanz kostenlos an (pro Monat: ${GRACE_BY_PLAN}).
3. Ist auch die Kulanz verbraucht, sehen Gäste bis zum Monatsende statt des Buchungsformulars den Hinweis, dass online derzeit nicht gebucht werden kann, zusammen mit Ihrer Telefonnummer.

Ihr Team kann in jedem Fall weiter Reservierungen eintragen. platzeo informiert Sie per E-Mail, wenn ${Math.round(QUOTA_WARNING_SHARE * 100)} % des Kontingents erreicht sind, wenn es aufgebraucht ist und wenn die Online-Reservierung geschlossen wird. Mit einem Reservierungspaket oder einem höheren Tarif ist sie sofort wieder offen.

## Reservierungspakete

Ein Paket enthält ${RESERVATION_PACK.size} Online-Reservierungen und kostet einmalig ${PACK_PRICE}. Pro Kauf sind bis zu ${RESERVATION_PACK.maxQuantity} Pakete möglich; Voraussetzung ist ein aktives Abonnement. Das Guthaben verfällt nicht und bleibt bei Tarifwechsel, Pause und Kündigung erhalten. Im Tarif ${UNLIMITED_PLAN?.name ?? ""} und in der Testphase wird es nicht verbraucht.

## Treueprogramm

Das Treueprogramm ist in der Testphase enthalten und danach ein Add-on für ${LOYALTY_PRICE} pro Monat. Wenn Sie es kündigen, läuft es bis zum Ende des Abrechnungszeitraums. Danach werden keine neuen Karten, Stempel oder Punkte mehr vergeben. Bestehende Karten und Wallet-Pässe bleiben sichtbar, und verdiente Prämien können noch ${LOYALTY_REDEEM_GRACE_DAYS} Tage eingelöst werden. Es wird nichts gelöscht: Wenn Sie das Add-on wieder buchen, ist alles wie zuvor.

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

- Gäste sehen auf der Buchungsseite, im Widget und im WordPress Plugin den Hinweis, dass online derzeit nicht gebucht werden kann, mit Ihrer Telefonnummer. Das gilt auch für Veranstaltungen und Aktivitäten.
- Admin und Staff-App bleiben nutzbar: Sie können alles einsehen, bestehende Reservierungen bestätigen, platzieren und stornieren und die Abrechnung öffnen.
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
          "Server in Frankfurt, verschlüsselte Backups, keine Third-Party-Tracker.",
        body: `# Datenverarbeitung

## Hosting

- Server in **Frankfurt am Main** (Deutschland)
- Datenbank-Backups täglich, verschlüsselt, 30 Tage Retention
- TLS 1.3 auf allen öffentlichen Endpoints
- Passwörter als bcrypt (Cost 12)

## Dritte

platzeo nutzt Sub-Auftragsverarbeiter nur zweckgebunden:

- **Stripe** (Irland) – Zahlungen
- **Nodemailer-SMTP-Anbieter** – Transaktionsmails
- **Apple / Google** – nur bei aktiviertem Wallet-Programm, minimale Daten

Das vollständige AVV-Dokument verschickt der Support auf Anfrage.

## Tracking

Die Buchungsseite enthält **keine** Third-Party-Tracker out-of-the-box. Sie können eigene Scripts via *Custom CSS/HTML* ergänzen – beachten Sie dann die Consent-Pflichten.`,
      },
      {
        slug: "dsgvo-export-loeschung",
        title: "DSGVO: Export und Löschung",
        summary:
          "Wie Gäste ihre Daten einsehen, exportieren oder löschen lassen.",
        body: `# Export und Löschung

## Gast-Perspektive

Unter [/my](/my) loggen sich Gäste ein und können:

- Alle Reservierungen einsehen
- JSON-Export aller personenbezogenen Daten
- Konto löschen (anonymisiert die Historie, entfernt E-Mail, Telefon, Notizen)

## Restaurant-Perspektive

Im Profil eines Gastes unter **Gäste** finden Sie:

- **Daten exportieren**: alles, was Ihr Restaurant über den Gast gespeichert hat, als Datei (JSON oder CSV).
- **Gast löschen**: entfernt Name, E-Mail, Telefon, Notizen und die Treuekarte des Gastes. Die Reservierungen bleiben ohne Personenbezug für Ihre Statistik erhalten. Das lässt sich nicht rückgängig machen. Solange der Gast noch eine offene Reservierung oder Buchung hat, ist das Löschen gesperrt.

## Aufbewahrung

platzeo anonymisiert Gästedaten automatisch ${GUEST_RETENTION_MONTHS} Monate nach dem letzten Besuch oder der letzten Buchung. Als Besuch oder Buchung zählen Reservierungen, Anmeldungen zu Veranstaltungen, Buchungen von Aktivitäten und jede Nutzung der Treuekarte.

Dabei werden Name, E-Mail, Telefon, Notizen, der Anlass und die Antworten auf Zusatzfelder entfernt. Die Reservierungen selbst (Datum, Uhrzeit, Personenzahl, Status) bleiben ohne Personenbezug für Ihre Statistik erhalten.

Ausgenommen sind Gäste mit einer aktiven Treuekarte oder einem verknüpften Gästekonto: Ihre Daten bleiben, solange Karte oder Konto bestehen. Die Prüfung läuft jede Nacht. platzeo hält dabei nur fest, wie viele Gäste anonymisiert wurden, nie wer.`,
      },
      {
        slug: "zwei-faktor",
        title: "Zwei-Faktor-Authentifizierung",
        summary:
          "TOTP-basiertes 2FA für Admin-Accounts.",
        body: `# Zwei-Faktor-Authentifizierung

Sie können 2FA pro Benutzer aktivieren.

## Aktivieren

Unter **Einstellungen → Sicherheit → 2FA aktivieren** wird ein QR-Code angezeigt. Scannen Sie ihn in Ihrer Authenticator-App (1Password, Authy, Google Authenticator).

Geben Sie den ersten Code ein – 2FA ist aktiv.

## Backup-Codes

Beim Aktivieren erhalten Sie 10 einmalige Backup-Codes. Notieren Sie sie. Pro Code einmal Login ohne Gerät.

## Deaktivieren

Passwort bestätigen plus aktueller TOTP-Code. Ohne beides kein Deaktivieren möglich.

## Erzwingen (Org-Level)

Org-Owner können unter **Platform → Sicherheit** 2FA für alle Nutzer erzwingen. Benutzer ohne aktives 2FA werden beim nächsten Login durch das Setup geführt.`,
      },
    ],
  },
];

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

  console.log("Seeding documentation…");
  if (updateSlugs.size > 0) {
    console.log(`  overwriting: ${[...updateSlugs].join(", ")}`);
  }

  let categoryIdx = 0;
  for (const cat of CATEGORIES) {
    // Insert category if missing (slug-unique).
    await db
      .insert(schema.docCategories)
      .values({
        slug: cat.slug,
        title: cat.title,
        description: cat.description,
        icon: cat.icon,
        sortOrder: categoryIdx,
        published: true,
      })
      .onConflictDoNothing({ target: schema.docCategories.slug });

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

  console.log("Done.");
  await client.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
