/**
 * What a support request is about. The first choice on the "Neue Anfrage"
 * page: it picks the help articles shown before the form, and it goes to the
 * helpdesk as a tag, so the team can sort requests without reading them
 * first. No server imports: the admin pages use this file.
 */
export type SupportTopic = {
  id: string;
  label: string;
  /** One line under the label. */
  hint: string;
  /** Slugs of help articles (lib/db/seed-docs.ts) that often answer it. */
  articles: string[];
};

export const SUPPORT_TOPICS: readonly SupportTopic[] = [
  {
    id: "reservierungen",
    label: "Reservierungen",
    hint: "Buchungen, Bestätigungen, Stornos, No-Shows",
    articles: ["reservierungsfluss", "manuelle-buchung", "no-shows-stornos"],
  },
  {
    id: "buchungsseite",
    label: "Buchungsseite und Website",
    hint: "Ihre Seite, Design, Widget, WordPress",
    articles: ["buchungsseite-aktivieren", "design-anpassen", "js-widget", "wordpress-plugin"],
  },
  {
    id: "einrichtung",
    label: "Tische, Zeiten und Einstellungen",
    hint: "Öffnungszeiten, Tischplan, Bereiche",
    articles: ["oeffnungszeiten", "tische-bereiche", "floor-plan-editor"],
  },
  {
    id: "abrechnung",
    label: "Tarif und Rechnung",
    hint: "Abo, Zahlung, Rechnungen, Kündigung",
    articles: ["billing"],
  },
  {
    id: "staff-app",
    label: "Staff App",
    hint: "Installation, Geräte, Tischstatus",
    articles: ["staff-app-installieren", "staff-app-screens"],
  },
  {
    id: "konto",
    label: "Konto und Team",
    hint: "Anmeldung, Mitarbeitende, Rollen, Datenschutz",
    articles: ["rollen", "dsgvo-export-loeschung"],
  },
  {
    id: "sonstiges",
    label: "Etwas anderes",
    hint: "Fragen, Wünsche, Ideen",
    articles: [],
  },
];

export function supportTopic(id: string | null | undefined): SupportTopic | null {
  return SUPPORT_TOPICS.find((t) => t.id === id) ?? null;
}

/** Attachments of a request or a reply. */
export const SUPPORT_MAX_FILES = 5;
export const SUPPORT_MAX_FILE_BYTES = 8 * 1024 * 1024;
export const SUPPORT_ALLOWED_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf", "text/plain"];
export const SUPPORT_SUBJECT_MAX = 120;
export const SUPPORT_BODY_MAX = 20000;
