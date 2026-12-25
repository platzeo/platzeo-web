/**
 * Every action the event pipeline knows (lib/events/record.ts): the area it
 * is filed under in the audit log, its German label, and the realtime topic
 * it is published on, if any.
 *
 * No imports besides the permission types, so client components can use the
 * labels and the topic list.
 */
import type { RestaurantPermission } from "@/lib/permissions/catalogue";

// ── Areas (the filter on the audit pages) ─────────────────────────

export const AUDIT_AREAS = {
  reservations: "Reservierungen",
  tables: "Tische und Raumplan",
  guests: "Gäste",
  events: "Veranstaltungen",
  resources: "Aktivitäten",
  loyalty: "Treueprogramm",
  vouchers: "Gutscheine",
  settings: "Einstellungen",
  team: "Team und Rollen",
  devices: "Team-App",
  integrations: "Integrationen",
  billing: "Abrechnung",
  access: "Anmeldung und Zugang",
  platform: "Plattform",
} as const;

export type AuditArea = keyof typeof AUDIT_AREAS;

export function isAuditArea(value: unknown): value is AuditArea {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(AUDIT_AREAS, value);
}

/**
 * How long entries are kept, by what they contain (see
 * lib/events/retention.ts for the reasoning):
 *  - "guest": the entry names a guest.
 *  - "signin": sign-ins and failed sign-ins.
 *  - "business": settings, team, devices, billing, platform.
 */
export type RetentionClass = "guest" | "signin" | "business";

export const AREA_RETENTION: Record<AuditArea, RetentionClass> = {
  reservations: "guest",
  guests: "guest",
  events: "guest",
  resources: "guest",
  loyalty: "guest",
  // No names: part of the books.
  vouchers: "business",
  tables: "business",
  settings: "business",
  team: "business",
  devices: "business",
  integrations: "business",
  billing: "business",
  access: "business",
  platform: "business",
};

// ── Realtime topics ───────────────────────────────────────────────

/**
 * What a client subscribes to. An event says "something of this kind
 * changed" and names the id; the client refetches. The permission is what a
 * subscriber must hold to be sent the event at all.
 */
export const REALTIME_TOPICS = {
  reservation: "reservations.read",
  table: "tables.read",
  guest: "guests.read",
  event: "events.read",
  resource: "resources.read",
  loyalty: "loyalty.read",
  settings: "settings.read",
  team: "staff.read",
  device: "devices.read",
  integration: "webhooks.read",
  billing: "billing.read",
} as const satisfies Record<string, RestaurantPermission>;

export type RealtimeTopic = keyof typeof REALTIME_TOPICS;

export const REALTIME_TOPIC_KEYS = Object.keys(REALTIME_TOPICS) as RealtimeTopic[];

/** Open streams per person and per device, in one server process. */
export const MAX_STREAMS_PER_USER = 6;
export const MAX_STREAMS_PER_DEVICE = 2;

/** Any of these is enough to open the stream. */
export const STREAM_PERMISSIONS: readonly RestaurantPermission[] = [
  ...new Set<RestaurantPermission>(Object.values(REALTIME_TOPICS)),
];

// ── Actions ───────────────────────────────────────────────────────

type ActionDef = {
  area: AuditArea;
  /** German, reads as a finished action: "Tisch angelegt". */
  label: string;
  topic?: RealtimeTopic;
};

function a(area: AuditArea, label: string, topic?: RealtimeTopic): ActionDef {
  return topic ? { area, label, topic } : { area, label };
}

export const ACTIONS = {
  // Reservations
  "reservation.created": a("reservations", "Reservierung angelegt", "reservation"),
  "reservation.updated": a("reservations", "Reservierung geändert", "reservation"),
  "reservation.status": a("reservations", "Status der Reservierung geändert", "reservation"),
  "reservation.cancelled": a("reservations", "Reservierung storniert", "reservation"),
  "reservation.verified": a("reservations", "E-Mail-Adresse der Reservierung bestätigt", "reservation"),
  "reservation.paid": a("reservations", "Karte hinterlegt oder Anzahlung bezahlt", "reservation"),
  "reservation.invited": a("reservations", "Zugesagt, der Gast hat einen Link für Karte oder Anzahlung bekommen", "reservation"),
  "reservation.expired": a("reservations", "Reservierung verfallen", "reservation"),
  "reservation.mail_failed": a("reservations", "E-Mail an den Gast nicht zugestellt", "reservation"),
  "reservation.sms_failed": a("reservations", "SMS an den Gast nicht zugestellt", "reservation"),
  "reservation.mail_resent": a("reservations", "E-Mail an den Gast erneut gesendet", "reservation"),
  "reservation.guest_coming": a("reservations", "Gast hat zugesagt", "reservation"),
  "reservation.change_requested": a("reservations", "Gast möchte die Reservierung ändern", "reservation"),
  "reservation.change_declined": a("reservations", "Gewünschte Änderung abgelehnt", "reservation"),
  "reservation.series_gaps": a("reservations", "Termine einer Serie ohne Tisch oder ausgelassen", "reservation"),
  "waitlist.joined": a("reservations", "Auf die Warteliste gesetzt", "reservation"),
  "waitlist.fits": a("reservations", "Tisch frei für die Warteliste", "reservation"),
  "waitlist.offered": a("reservations", "Tisch von der Warteliste angeboten", "reservation"),
  "waitlist.offer_ended": a("reservations", "Angebot an die Warteliste beendet", "reservation"),
  "waitlist.removed": a("reservations", "Von der Warteliste genommen", "reservation"),
  "waitlist.mail_failed": a("reservations", "E-Mail zur Warteliste nicht zugestellt", "reservation"),
  "reservation.exported": a("reservations", "Reservierungen exportiert"),

  // Tables, areas, tags, floor plan
  "table.created": a("tables", "Tisch angelegt", "table"),
  "table.updated": a("tables", "Tisch geändert", "table"),
  "table.status": a("tables", "Tischstatus geändert", "table"),
  "table.moved": a("tables", "Tisch im Raumplan verschoben", "table"),
  "table.deleted": a("tables", "Tisch gelöscht", "table"),
  "area.created": a("tables", "Bereich angelegt", "table"),
  "area.updated": a("tables", "Bereich geändert", "table"),
  "area.deleted": a("tables", "Bereich gelöscht", "table"),
  "tag.created": a("tables", "Tisch-Merkmal angelegt", "table"),
  "tag.updated": a("tables", "Tisch-Merkmal geändert", "table"),
  "tag.deleted": a("tables", "Tisch-Merkmal gelöscht", "table"),
  "floorplan.updated": a("tables", "Raumplan geändert", "table"),

  // Guests
  "guest.updated": a("guests", "Gast geändert", "guest"),
  "guest.exported": a("guests", "Gästedaten exportiert"),
  "guest.merged": a("guests", "Gäste zusammengeführt", "guest"),
  "guest.imported": a("guests", "Daten importiert", "guest"),
  "guest.import_undone": a("guests", "Import rückgängig gemacht", "guest"),
  "guest.deleted": a("guests", "Gast gelöscht (Daten anonymisiert)", "guest"),
  "guest.reviews_ended": a("guests", "Gast möchte keine E-Mails zu Bewertungen", "guest"),
  "guest.retention": a("guests", "Gästedaten nach Ablauf der Aufbewahrungsfrist anonymisiert"),

  // Events
  "event.created": a("events", "Veranstaltung angelegt", "event"),
  "event.updated": a("events", "Veranstaltung geändert", "event"),
  "event.deleted": a("events", "Veranstaltung gelöscht", "event"),
  "event.cancelled": a("events", "Veranstaltung abgesagt", "event"),
  "event.signup.paid": a("events", "Anmeldung bezahlt", "event"),
  "event.signup.expired": a("events", "Anmeldung verfallen, nicht bezahlt", "event"),
  "event.signup.arrived": a("events", "Gast ist da", "event"),
  "event.signup.not_arrived": a("events", "Gast doch nicht da", "event"),
  "event.signup.created": a("events", "Anmeldung eingegangen", "event"),
  "event.signup.updated": a("events", "Anmeldung geändert", "event"),
  "event.signup.deleted": a("events", "Anmeldung gelöscht", "event"),
  "event.signup.mail_failed": a("events", "E-Mail zur Anmeldung nicht zugestellt", "event"),

  // Resources (activities)
  "resource.created": a("resources", "Aktivität angelegt", "resource"),
  "resource.updated": a("resources", "Aktivität geändert", "resource"),
  "resource.deleted": a("resources", "Aktivität gelöscht", "resource"),
  "resource.hours.updated": a("resources", "Zeiten der Aktivität geändert", "resource"),
  "resource.category.created": a("resources", "Kategorie angelegt", "resource"),
  "resource.category.updated": a("resources", "Kategorie geändert", "resource"),
  "resource.category.deleted": a("resources", "Kategorie gelöscht", "resource"),
  "resource.booking.invited": a("resources", "Zugesagt, der Gast hat einen Link zum Bezahlen bekommen", "resource"),
  "resource.booking.paid": a("resources", "Buchung bezahlt", "resource"),
  "resource.booking.expired": a("resources", "Buchung verfallen, nicht bezahlt", "resource"),
  "resource.booking.created": a("resources", "Buchung eingegangen", "resource"),
  "resource.booking.updated": a("resources", "Buchung geändert", "resource"),
  "resource.booking.cancelled": a("resources", "Buchung storniert", "resource"),
  "resource.booking.deleted": a("resources", "Buchung gelöscht", "resource"),
  "resource.booking.mail_failed": a("resources", "E-Mail zur Buchung nicht zugestellt", "resource"),

  // Loyalty
  "loyalty.program.updated": a("loyalty", "Treueprogramm geändert", "loyalty"),
  "loyalty.reward.created": a("loyalty", "Belohnung angelegt", "loyalty"),
  "loyalty.reward.updated": a("loyalty", "Belohnung geändert", "loyalty"),
  "loyalty.reward.deleted": a("loyalty", "Belohnung gelöscht", "loyalty"),
  "loyalty.card.issued": a("loyalty", "Treuekarte ausgestellt", "loyalty"),
  "loyalty.card.signup": a("loyalty", "Treuekarte online angelegt", "loyalty"),
  "loyalty.card.updated": a("loyalty", "Treuekarte geändert", "loyalty"),
  "loyalty.card.deleted": a("loyalty", "Treuekarte gelöscht", "loyalty"),
  "loyalty.card.mail_failed": a("loyalty", "E-Mail mit der Treuekarte nicht zugestellt", "loyalty"),
  "loyalty.stamped": a("loyalty", "Stempel oder Punkte gutgeschrieben", "loyalty"),
  "loyalty.redeemed": a("loyalty", "Belohnung eingelöst", "loyalty"),
  "loyalty.adjusted": a("loyalty", "Guthaben korrigiert", "loyalty"),

  // Settings
  "settings.profile.updated": a("settings", "Stammdaten geändert", "settings"),
  "settings.booking_rules.updated": a("settings", "Buchungsregeln geändert", "settings"),
  "settings.booking_page.updated": a("settings", "Buchungsseite geändert", "settings"),
  "settings.domain.updated": a("settings", "Eigene Domain geändert", "settings"),
  "settings.domain.checked": a("settings", "Eigene Domain geprüft", "settings"),
  "settings.hours.updated": a("settings", "Öffnungszeiten geändert", "settings"),
  "settings.notifications.updated": a("settings", "E-Mail-Benachrichtigungen geändert", "settings"),
  "settings.guest_texts.updated": a("settings", "Eigene Texte an Gäste geändert", "settings"),
  "settings.sms.updated": a("settings", "SMS an Gäste geändert", "settings"),
  "settings.reviews.updated": a("settings", "E-Mail zu Bewertungen geändert", "settings"),
  "settings.image.uploaded": a("settings", "Bild hochgeladen", "settings"),
  "settings.image.removed": a("settings", "Bild entfernt", "settings"),
  "settings.menu.uploaded": a("settings", "Speisekarte hochgeladen", "settings"),
  "settings.exported": a("settings", "Alle Daten des Restaurants exportiert"),

  // Team and roles
  "team.member.added": a("team", "Teammitglied hinzugefügt", "team"),
  "team.member.role_changed": a("team", "Rolle geändert", "team"),
  "team.member.removed": a("team", "Teammitglied entfernt", "team"),
  "team.invite.resent": a("team", "Einladung erneut gesendet"),
  "team.invitation.sent": a("team", "Einladung ins Team gesendet", "team"),
  "team.invitation.withdrawn": a("team", "Einladung zurückgezogen", "team"),
  "team.invitation.accepted": a("team", "Einladung angenommen, Teammitglied hinzugefügt", "team"),
  "team.invitation.declined": a("team", "Einladung abgelehnt", "team"),
  "role.created": a("team", "Rolle angelegt", "team"),
  "role.updated": a("team", "Rolle geändert", "team"),
  "role.deleted": a("team", "Rolle gelöscht", "team"),
  "role.copied": a("team", "Rolle kopiert", "team"),

  // Staff app devices
  "device.pairing.created": a("devices", "Kopplungscode erzeugt"),
  "device.paired": a("devices", "Gerät gekoppelt", "device"),
  "device.updated": a("devices", "Gerät geändert", "device"),
  "device.permissions.updated": a("devices", "Rechte des Geräts geändert", "device"),
  "device.locked": a("devices", "Gerät gesperrt", "device"),
  "device.unlocked": a("devices", "Gerät entsperrt", "device"),
  "device.removed": a("devices", "Gerät entfernt", "device"),
  "device.sessions.revoked": a("devices", "Sitzungen des Geräts beendet", "device"),

  // API keys, webhooks, OAuth
  "apikey.created": a("integrations", "API-Schlüssel erstellt", "integration"),
  "apikey.revoked": a("integrations", "API-Schlüssel widerrufen", "integration"),
  "webhook.created": a("integrations", "Webhook angelegt", "integration"),
  "webhook.updated": a("integrations", "Webhook geändert", "integration"),
  "webhook.deleted": a("integrations", "Webhook gelöscht", "integration"),
  "webhook.resent": a("integrations", "Webhook-Zustellung noch einmal gesendet"),
  "channel.created": a("integrations", "Team-Kanal verbunden", "integration"),
  "channel.connected": a("integrations", "Chat mit dem Team-Kanal verbunden", "integration"),
  "channel.updated": a("integrations", "Team-Kanal geändert", "integration"),
  "channel.deleted": a("integrations", "Team-Kanal getrennt", "integration"),
  "connection.created": a("integrations", "Dienst verbunden", "integration"),
  "connection.updated": a("integrations", "Verbindung geändert", "integration"),
  "connection.deleted": a("integrations", "Verbindung getrennt", "integration"),
  "calendar.created": a("integrations", "Kalender-Abo eingerichtet"),
  "calendar.updated": a("integrations", "Kalender-Abo geändert"),
  "calendar.renewed": a("integrations", "Adresse des Kalender-Abos erneuert"),
  "calendar.deleted": a("integrations", "Kalender-Abo beendet"),
  "webhook.secret.rotated": a("integrations", "Webhook-Secret erneuert", "integration"),
  "oauth.granted": a("integrations", "Anwendung verbunden"),
  "oauth.revoked": a("integrations", "Verbindung einer Anwendung getrennt"),

  // Billing
  "billing.checkout.started": a("billing", "Abo-Abschluss begonnen"),
  "billing.plan.changed": a("billing", "Tarif geändert", "billing"),
  "billing.plan.keep_choice": a("billing", "Auswahl der Restaurants nach dem Tarifwechsel geändert"),
  "billing.addon.changed": a("billing", "Treueprogramm-Zusatz geändert", "billing"),
  "billing.pack.started": a("billing", "Kauf eines Reservierungspakets begonnen"),
  "billing.pack.purchased": a("billing", "Reservierungspaket gekauft", "billing"),
  "billing.cancelled": a("billing", "Abo gekündigt", "billing"),
  "billing.reactivated": a("billing", "Abo fortgesetzt", "billing"),
  "billing.portal.opened": a("billing", "Zahlungsportal geöffnet"),
  "billing.state.changed": a("billing", "Abo-Status geändert", "billing"),
  "billing.credits.changed": a("billing", "Paketguthaben geändert", "billing"),

  // Payments by guests: filed under the reservation they are about
  "voucher.sold": a("vouchers", "Gutschein verkauft"),
  "voucher.redeemed": a("vouchers", "Vom Gutschein eingelöst"),
  "voucher.undone": a("vouchers", "Einlösung zurückgenommen"),
  "voucher.paid_out": a("vouchers", "Gutschein ausgezahlt"),
  "voucher.code_replaced": a("vouchers", "Neuer Code für einen Gutschein"),
  "voucher.address_changed": a("vouchers", "Andere Adresse für einen Gutschein"),
  "voucher.printed": a("vouchers", "Gutschein gedruckt"),
  "voucher.forgotten": a("vouchers", "Namen und Adressen von einem Gutschein entfernt"),
  "voucher.withdrawn": a("vouchers", "Kauf eines Gutscheins widerrufen"),
  "voucher.withdrawal_settled": a("vouchers", "Widerruf erledigt"),
  "voucher.sent": a("vouchers", "Gutschein noch einmal gesendet"),
  "voucher.mail_failed": a("vouchers", "E-Mail mit dem Gutschein nicht zugestellt"),
  "voucher.exported": a("vouchers", "Gutscheine exportiert"),
  "settings.vouchers.updated": a("vouchers", "Verkauf von Gutscheinen geändert"),
  "payment.account.started": a("settings", "Stripe-Konto angelegt"),
  "payment.account.changed": a("settings", "Stripe-Konto geändert"),
  "payment.account.disconnected": a("settings", "Stripe-Konto getrennt"),
  "payment.collect_started": a("reservations", "Gebühr wird eingezogen", "reservation"),
  "payment.waits_for_guest": a("reservations", "Gebühr abgelehnt, der Gast hat einen Link zum Bezahlen bekommen", "reservation"),
  "payment.collected": a("reservations", "Gebühr eingezogen", "reservation"),
  "payment.not_collected": a("reservations", "Gebühr nicht eingezogen", "reservation"),
  "payment.refund_requested": a("reservations", "Rückerstattung veranlasst", "reservation"),
  "payment.refunded": a("reservations", "Betrag erstattet", "reservation"),
  "payment.refund_failed": a("reservations", "Rückerstattung gescheitert", "reservation"),
  "payment.disputed": a("reservations", "Zahlung vom Gast bei der Bank beanstandet", "reservation"),
  "payment.exported": a("settings", "Zahlungen exportiert"),
  "payment.deducted": a("reservations", "Anzahlung von der Rechnung abgezogen", "reservation"),
  "payment.not_deducted": a("reservations", "Anzahlung doch nicht abgezogen", "reservation"),

  // Sign-in and access
  "auth.login": a("access", "Angemeldet"),
  "auth.login_failed": a("access", "Anmeldung fehlgeschlagen"),
  "auth.login_address_confirmed": a("access", "Anmeldung aus einem neuen Netz per E-Mail bestätigt"),
  "auth.password_changed": a("access", "Passwort geändert"),
  "auth.password_reset": a("access", "Passwort zurückgesetzt"),
  "auth.invite_accepted": a("access", "Einladung angenommen"),
  "account.updated": a("access", "Konto geändert"),
  "account.email_change.requested": a("access", "Neue Anmelde-Adresse angefordert"),
  "account.email_change.confirmed": a("access", "Anmelde-Adresse geändert"),
  "account.email_change.cancelled": a("access", "Änderung der Anmelde-Adresse abgebrochen"),
  "account.email_change.objected": a("access", "Änderung der Anmelde-Adresse abgelehnt, Konto gesichert"),
  "account.two_factor.enabled": a("access", "Zwei-Faktor-Anmeldung eingeschaltet"),
  "account.two_factor.disabled": a("access", "Zwei-Faktor-Anmeldung ausgeschaltet"),
  "account.two_factor.backup_codes_renewed": a("access", "Neue Ersatzcodes für die Anmeldung erstellt"),
  "organisation.vat.changed": a("settings", "Umsatzsteuer der Organisation geändert"),
  "organisation.two_factor_rule.changed": a("access", "Zwei-Faktor-Pflicht der Organisation geändert"),
  "access.entered": a("access", "Restaurant geöffnet"),
  "access.left": a("access", "Restaurant verlassen"),

  // Platform actions on tenants
  "signup.completed": a("platform", "Registrierung abgeschlossen"),
  "platform.restaurant.created": a("platform", "Restaurant angelegt"),
  "organisation.restaurant.created": a("platform", "Weiteres Restaurant angelegt"),
  "restaurant.setup.completed": a("settings", "Einrichtung abgeschlossen, Buchungsseite eingeschaltet", "settings"),
  "platform.restaurant.updated": a("platform", "Restaurant geändert", "settings"),
  "platform.restaurant.status": a("platform", "Status des Restaurants geändert", "settings"),
  "organisation.restaurant.archived": a("platform", "Restaurant archiviert", "settings"),
  "organisation.restaurant.restored": a("platform", "Restaurant wiederhergestellt", "settings"),
  "platform.organisation.created": a("platform", "Organisation angelegt"),
  "platform.organisation.updated": a("platform", "Organisation geändert"),
  "platform.organisation.deleted": a("platform", "Organisation gelöscht"),
  "platform.billing.updated": a("platform", "Abrechnung der Organisation geändert", "billing"),
  "platform.billing.replayed": a("platform", "Stripe-Ereignis erneut verarbeitet"),
  "platform.user.invited": a("platform", "Nutzer eingeladen"),
  "platform.user.updated": a("platform", "Nutzer geändert"),
  "platform.user.deleted": a("platform", "Nutzer gelöscht"),
  "platform.user.password_set": a("platform", "Passwort eines Nutzers gesetzt"),
  "platform.user.two_factor_reset": a("platform", "Zwei-Faktor-Anmeldung eines Nutzers zurückgesetzt"),
  "platform.user.reset_sent": a("platform", "Link zum Zurücksetzen gesendet"),
  "platform.user.invite_resent": a("platform", "Einladung erneut gesendet"),
  "platform.membership.added": a("platform", "Nutzer einem Restaurant zugeordnet", "team"),
  "platform.membership.changed": a("platform", "Rolle im Restaurant geändert", "team"),
  "platform.membership.removed": a("platform", "Zuordnung zum Restaurant entfernt", "team"),
  // The help articles are public pages: who put what online is on record.
  "platform.docs.article.created": a("platform", "Hilfe-Artikel angelegt"),
  "platform.docs.article.updated": a("platform", "Hilfe-Artikel geändert"),
  "platform.docs.article.deleted": a("platform", "Hilfe-Artikel gelöscht"),
  "platform.docs.category.created": a("platform", "Hilfe-Kategorie angelegt"),
  "platform.docs.category.updated": a("platform", "Hilfe-Kategorie geändert"),
  "platform.docs.category.deleted": a("platform", "Hilfe-Kategorie gelöscht"),
} as const satisfies Record<string, ActionDef>;

export type AuditAction = keyof typeof ACTIONS;

export function actionDef(action: AuditAction): ActionDef {
  return ACTIONS[action];
}

export function actionLabel(action: string): string {
  return (ACTIONS as Record<string, ActionDef | undefined>)[action]?.label ?? action;
}

// ── Actors ────────────────────────────────────────────────────────

export type ActorKind = "user" | "device" | "api_key" | "oauth" | "guest" | "system" | "unknown";

export const ACTOR_KIND_LABELS: Record<ActorKind, string> = {
  user: "Person",
  device: "Gerät",
  api_key: "API-Schlüssel",
  oauth: "Verbundene Anwendung",
  guest: "Gast",
  system: "System",
  unknown: "Unbekannt",
};

/** How a person got to act in the restaurant, when it is not plain membership. */
export const ACTOR_VIA_LABELS: Record<string, string> = {
  impersonation: "Plattform-Admin",
  support: "Plattform-Support",
  platform: "Plattform",
  organisation: "Organisationsinhaber",
};
