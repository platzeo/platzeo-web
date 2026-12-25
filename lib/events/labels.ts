/**
 * How the audit page words the diff of an entry: German names for the
 * fields and readable values. No imports, client components use this file.
 *
 * A field without a label is shown by its key; that is a gap in this list,
 * not an error.
 */

export const FIELD_LABELS: Record<string, string> = {
  // Reservations, signups, activity bookings
  status: "Status",
  date: "Datum",
  time: "Uhrzeit",
  partySize: "Personen",
  durationMinutes: "Dauer (Minuten)",
  occasion: "Anlass",
  table: "Tisch",
  notes: "Notizen",
  source: "Quelle",

  // Tables, areas, tags, floor plan
  name: "Name",
  minCapacity: "Min. Personen",
  maxCapacity: "Max. Personen",
  isOnlineBookable: "Online buchbar",
  isCombinable: "Kombinierbar",
  sortOrder: "Reihenfolge",
  area: "Bereich",
  tags: "Merkmale",
  combinableWith: "Kombinierbar mit",
  combiSeatsLost: "Sitzplatzverlust bei Kombination",
  posX: "Position (waagerecht)",
  posY: "Position (senkrecht)",
  rotation: "Drehung",
  shape: "Form",
  floorShape: "Form",
  size: "Größe",
  floorWidth: "Breite im Raumplan",
  floorHeight: "Höhe im Raumplan",
  seatLayout: "Sitzanordnung",
  isActive: "Aktiv",
  color: "Farbe",
  floorPlanElements: "Raumplan-Elemente",
  tablePresets: "Tischvorlagen",

  // Restaurant profile
  slug: "Web-Adresse",
  description: "Beschreibung",
  address: "Adresse",
  city: "Ort",
  country: "Land",
  phone: "Telefon",
  email: "E-Mail",

  // Booking rules
  minAdvanceHours: "Mindestvorlauf (Stunden)",
  maxAdvanceDays: "Buchbar im Voraus (Tage)",
  slotIntervalMinutes: "Zeitraster (Minuten)",
  defaultTurnoverMinutes: "Aufenthaltsdauer (Minuten)",
  turnoverByPartySize: "Aufenthaltsdauer nach Gruppengröße",
  bufferMinutes: "Puffer (Minuten)",
  minPartySize: "Kleinste Gruppengröße",
  maxPartySize: "Max. Gruppengröße",
  sameDayCutoff: "Buchungen für heute bis",
  noShowWarnAfter: "Warnung ab No-Shows",
  noShowAsksFirst: "Online-Buchung nach No-Shows erst anfragen",
  autoNoShowMinutes: "No-Show von selbst nach (Minuten)",
  reminderSendAt: "Erinnerung an den Besuch",
  vip: "VIP",
  allergies: "Allergien",
  federalState: "Bundesland",
  guestChangeHours: "Änderung durch den Gast bis (Stunden vorher)",
  waitlistEnabled: "Warteliste",
  waitlistOfferMinutes: "Zeit zum Annehmen eines Tisches (Minuten)",
  areaChoiceEnabled: "Gäste wählen den Bereich",
  groupRequestsEnabled: "Anfragen größerer Gruppen",
  smsConfirmation: "SMS zur Bestätigung",
  smsReminder: "SMS zur Erinnerung",
  smsChanges: "SMS bei kurzfristigen Änderungen",
  smsSender: "Absender der SMS",
  smsFromNumber: "SMS von einer Nummer",
  reviewsEnabled: "Nach Bewertungen fragen",
  reviewsUrl: "Adresse der Bewertungsseite",
  reviewsSendAt: "Zeitpunkt der E-Mail",
  requestModeAbovePartySize: "Anfrage ab Gruppengröße",
  confirmationMode: "Bestätigung",
  requireEmailVerification: "E-Mail-Bestätigung erforderlich",
  guaranteeMode: "No-Show-Schutz",
  guaranteeCentsPerPerson: "No-Show-Schutz: Cent pro Person",
  guaranteeFromPartySize: "No-Show-Schutz: ab Personenzahl",
  guaranteeDeadlineHours: "No-Show-Schutz: Stunden vor dem Besuch",
  guaranteePayHours: "No-Show-Schutz: Stunden zum Bezahlen nach der Zusage",
  vouchersEnabled: "Gutscheine verkaufen",
  voucherAmounts: "Beträge der Gutscheine",
  voucherMin: "Kleinster freier Betrag",
  voucherMax: "Größter freier Betrag",
  capacityUnit: "Kapazität zählt in",
  tableWarningMinutes: "Tischwarnung (Minuten)",

  // E-mail notifications to the restaurant
  recipients: "Empfänger",
  newRequest: "E-Mail bei neuer Anfrage",
  newReservation: "E-Mail bei neuer Reservierung",
  guestCancellation: "E-Mail bei Stornierung durch den Gast",
  eventSignup: "E-Mail bei Anmeldung zu einer Veranstaltung",
  activityBooking: "E-Mail bei Buchung einer Aktivität",

  // Booking page
  primaryColor: "Primärfarbe",
  logoUrl: "Logo",
  heroImageUrl: "Titelbild",
  ogImageUrl: "Vorschaubild",
  bookingPageActive: "Buchungsseite aktiv",
  deactivationMessage: "Hinweis bei deaktivierter Seite",
  themeMode: "Farbschema",
  fontFamily: "Schriftart",
  cornerRadius: "Eckenradius",
  buttonStyle: "Schaltflächen",
  heroStyle: "Hero-Stil",
  customCss: "Eigenes CSS",
  pageTitle: "Seitentitel",
  welcomeText: "Begrüßungstext",
  formHeading: "Formularüberschrift",
  stepLabels: "Schrittbezeichnungen",
  confirmationMsg: "Bestätigungstext",
  pendingMsg: "Text bei Anfrage",
  footerText: "Fußzeile",
  bookingLanguage: "Sprache",
  phoneVisible: "Telefonfeld",
  phoneRequired: "Telefonnummer ist Pflicht",
  notesVisible: "Anmerkungsfeld",
  occasionVisible: "Anlassfeld",
  occasionOptions: "Anlässe",
  customFields: "Eigene Felder",
  termsEnabled: "AGB-Zustimmung",
  termsUrl: "AGB-Link",
  impressumUrl: "Impressum-Link",
  privacyUrl: "Datenschutz-Link",
  impressum: "Angaben für das Impressum",
  newsletterEnabled: "Newsletter-Abfrage",
  newsletterLabel: "Newsletter-Text",
  guestCountStyle: "Auswahl Personenzahl",
  timeSlotStyle: "Auswahl Uhrzeit",
  ogTitle: "Vorschautitel",
  ogDescription: "Vorschautext",
  directoryListed: "Im Verzeichnis gezeigt",
  cuisines: "Küche",
  directoryText: "Satz für das Verzeichnis",
  directoryImages: "Bilder für das Verzeichnis",
  menuUrl: "Link zur Speisekarte",

  // Events
  title: "Titel",
  startsAt: "Beginn",
  endsAt: "Ende",
  published: "Veröffentlicht",
  signupEnabled: "Anmeldung aktiv",
  signupCapacity: "Plätze",
  signupClosesAt: "Anmeldeschluss",
  signupPriceCents: "Preis",
  paymentMode: "Bezahlung",
  refundHours: "Erstattung bis (Stunden vorher)",
  payWithinHours: "Zeit zum Bezahlen (Stunden)",
  blockEnabled: "Tische sperren",
  blockWholeHouse: "Ganzes Haus sperren",
  blockedTableIds: "Gesperrte Tische",
  imageUrl: "Bild",

  // Activities
  category: "Kategorie",
  quantity: "Anzahl",
  minDurationMinutes: "Mindestdauer (Minuten)",
  maxDurationMinutes: "Höchstdauer (Minuten)",
  priceMode: "Preismodell",
  priceCents: "Preis",
  taxRate: "MwSt.-Satz",
  cancellationHours: "Stornofrist (Stunden)",
  useRestaurantHours: "Öffnungszeiten des Restaurants",
  icon: "Symbol",

  // Guests and people
  firstName: "Vorname",
  lastName: "Nachname",

  // Billing
  billingStatus: "Abo-Status",
  pausedReason: "Grund der Pause",
  plan: "Tarif",
  pendingPlan: "Vorgemerkter Tarif",
  pendingPlanFrom: "Tarifwechsel zum",
  effectiveAt: "Gilt ab",
  cancelAtPeriodEnd: "Zum Periodenende gekündigt",
  pastDueSince: "Zahlung offen seit",
  addonLoyalty: "Treueprogramm-Zusatz",
  addonLoyaltyEndedAt: "Treueprogramm-Zusatz endet am",
  billingExempt: "Kostenlos freigeschaltet",
  foundingPartner: "Gründungspartner",
  smallBusiness: "Kleinunternehmer nach § 19 UStG",
  requireTwoFactor: "Zwei-Faktor-Anmeldung für alle Pflicht",
  foundingPartnerDiscount: "Gründungspartner-Rabatt",
  trialEndsAt: "Ende der Testphase",
  packCredits: "Paketguthaben",
  smsCredits: "SMS-Guthaben",
  restaurantsOverLimit: "Restaurants über dem Tariflimit",
  keepRestaurants: "Restaurants, die online bleiben",

  // Loyalty
  balance: "Guthaben",
  reason: "Grund",
  expiresAt: "Gültig bis",
  adminNotes: "Interne Notiz",
  active: "Aktiv",
  mode: "Modus",
  stampsRequired: "Stempel bis zur Belohnung",
  pointsPerVisit: "Punkte pro Besuch",
  rewardTitle: "Titel der Belohnung",
  rewardDescription: "Beschreibung der Belohnung",
  expiryMonths: "Gültigkeit der Karten (Monate)",
  earnMode: "Art der Gutschrift",
  earnCooldownMinutes: "Wartezeit zwischen Gutschriften (Minuten)",
  minSpendCents: "Mindestumsatz",
  pointsPerEuro: "Punkte pro Euro",
  maxEarnPerDay: "Gutschriften pro Tag (max.)",
  welcomeBonus: "Willkommensbonus",
  birthdayBonus: "Geburtstagsbonus",
  rewardAutoRedeem: "Belohnung automatisch einlösen",
  rewardResetsProgress: "Guthaben nach Einlösung abziehen",
  rewardPointsCost: "Punktekosten der Belohnung",
  signupPublic: "Öffentliche Anmeldung",
  signupRequirePhone: "Telefonnummer erforderlich",
  signupRequireBirthday: "Geburtstag erforderlich",
  inactivityMonths: "Inaktivität (Monate)",
  remindBeforeExpiryDays: "Erinnerung vor Ablauf (Tage)",
  notifyOnReward: "Benachrichtigung bei Belohnung",
  notifyOnEarn: "Benachrichtigung bei Gutschrift",
  passBackPhone: "Telefon auf der Kartenrückseite",
  passBackWebsite: "Website auf der Kartenrückseite",
  passBackInstagram: "Instagram auf der Kartenrückseite",
  unitNameSingular: "Einheit (Einzahl)",
  unitNamePlural: "Einheit (Mehrzahl)",
  terms: "Teilnahmebedingungen",
  heroUrl: "Titelbild",
  signupConsentText: "Einwilligungstext",
  signupWelcomeMessage: "Willkommensnachricht",
  cardHeroMessage: "Text auf der Karte",
  passTextColor: "Textfarbe der Wallet-Karte",
  passExtraInfo: "Zusatzinfo auf der Kartenrückseite",
  kind: "Art",
  cost: "Kosten",
  couponType: "Gutscheinart",
  couponValue: "Gutscheinwert",
  couponCode: "Gutscheincode",
  maxRedemptions: "Einlösungen insgesamt (max.)",
  maxPerCard: "Einlösungen pro Karte (max.)",
  validFrom: "Gültig ab",
  validUntil: "Gültig bis",

  // API keys, webhooks, connected applications
  scopes: "Berechtigungen",
  url: "URL",
  events: "Ereignisse",
  method: "HTTP-Methode",
  payloadTemplate: "Datenformat",
  retryEnabled: "Wiederholen bei Fehler",
  maxRetries: "Wiederholungen (max.)",
  timeoutMs: "Zeitlimit (ms)",
  contentType: "Content-Type",
  headers: "Zusätzliche Header",

  // Roles and devices
  permissions: "Rechte",
  permissionsAdded: "Rechte hinzugefügt",
  permissionsRemoved: "Rechte entfernt",
  locked: "Gesperrt",
  lockedReason: "Grund der Sperre",

  // Platform
  customDomain: "Eigene Domain",
  organisation: "Organisation",
  ownerEmail: "E-Mail des Inhabers",
  billingEmail: "Rechnungs-E-Mail",
  role: "Rolle",
  restaurantRole: "Rolle im Restaurant",
  accountRole: "Rolle auf Konto-Ebene",
  summary: "Kurzbeschreibung",
  body: "Text",
  lockReason: "Grund der Sperre",
  unlockNote: "Anmerkung zur Freigabe",
  creditNote: "Grund der Guthabenänderung",
};

/** Amounts stored in cents. */
const CENT_FIELDS = new Set(["signupPriceCents", "priceCents", "minSpendCents"]);

const STATUS_VALUES: Record<string, string> = {
  pending: "Offen",
  confirmed: "Bestätigt",
  seated: "Platziert",
  completed: "Abgeschlossen",
  cancelled: "Storniert",
  no_show: "Nicht erschienen",
  free: "Frei",
  occupied: "Besetzt",
  reserved: "Reserviert",
  maintenance: "Gesperrt",
  active: "Aktiv",
  suspended: "Gesperrt",
  setup: "In Einrichtung",
  blocked: "Gesperrt",
  expired: "Abgelaufen",
  trialing: "Testphase",
  past_due: "Zahlung offen",
  paused: "Pausiert",
  exempt: "Freigestellt",
  waitlist: "Warteliste",
};

/** Values of other fields that are keys, not text. */
const KEY_VALUES: Record<string, string> = {
  starter: "Starter",
  pro: "Pro",
  // The plan id "kette" is the plan customers know as "Max" (lib/billing/plans.ts).
  kette: "Max",
  max: "Max",
  instant: "Sofort bestätigt",
  request: "Auf Anfrage",
  online: "Online",
  phone: "Telefon",
  walkin: "Walk-in",
  directory: "Verzeichnis",
  stamp: "Stempel",
  points: "Punkte",
  covers: "Personen",
  tables: "Tische",
  each: "Jede einzeln",
  daily: "Als Übersicht am Morgen",
  off: "Aus",
};

export function fieldLabel(field: string): string {
  return FIELD_LABELS[field] ?? field;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** A stored diff value as the page shows it. */
export function formatChangeValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "leer";
  if (typeof value === "boolean") return value ? "Ja" : "Nein";
  if (typeof value === "number") {
    if (CENT_FIELDS.has(field)) {
      return new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(value / 100);
    }
    return String(value).replace(".", ",");
  }
  if (typeof value === "string") {
    if (/status$/i.test(field) && STATUS_VALUES[value]) return STATUS_VALUES[value];
    if (KEY_VALUES[value]) return KEY_VALUES[value];
    if (ISO_DATE.test(value)) {
      const [y, m, d] = value.split("-");
      return `${d}.${m}.${y}`;
    }
    if (ISO_DATETIME.test(value)) {
      const at = new Date(value);
      if (!Number.isNaN(at.getTime())) {
        return new Intl.DateTimeFormat("de-DE", {
          timeZone: "Europe/Berlin",
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        }).format(at);
      }
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.length === 0 ? "leer" : value.map((v) => formatChangeValue(field, v)).join(", ");
  }
  try {
    return JSON.stringify(value);
  } catch {
    return "(geändert)";
  }
}
