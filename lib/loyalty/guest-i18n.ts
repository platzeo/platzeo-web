/**
 * Everything a guest reads about loyalty cards and the guest account, in
 * German (formal "Sie") and English. Tenant pages take the restaurant's
 * booking language, like the booking page does (lib/booking-i18n.tsx); the
 * guest account on the root host takes the account's own language.
 *
 * Dependency-free: server pages, client forms, routes and the card mail all
 * read the same table.
 */

import { dativePlural } from "@/lib/loyalty/units";

export type GuestLang = "de" | "en";

export function resolveGuestLang(value: string | null | undefined): GuestLang {
  return typeof value === "string" && value.toLowerCase().startsWith("en") ? "en" : "de";
}

/** The first language of an Accept-Language header that we have texts for. */
export function guestLangFromHeader(header: string | null | undefined): GuestLang {
  if (!header) return "de";
  for (const part of header.split(",")) {
    const tag = part.split(";")[0]?.trim().toLowerCase() ?? "";
    if (tag.startsWith("de")) return "de";
    if (tag.startsWith("en")) return "en";
  }
  return "de";
}

interface UnitNames {
  singular: string;
  plural: string;
}

export interface LoyaltyGuestStrings {
  htmlLang: GuestLang;
  locale: string;

  // ── shared ──
  programme: string;
  card: string;
  imprint: string;
  privacy: string;
  toBooking: string;

  // ── sign-up page ──
  signupPageTitle: (restaurant: string) => string;
  signupHeading: string;
  signupIntro: string;
  signupIntroWallet: string;
  collectStamps: (n: number, unit: string, reward: string) => string;
  collectPoints: (n: number, unit: string, reward: string) => string;
  moreRewards: string;
  rewardCost: (n: number, units: string) => string;
  signupStaffOnly: string;
  signupPaused: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  phoneOptional: string;
  consentDefault: string;
  consentRequired: string;
  submit: string;
  submitting: string;
  doneTitle: string;
  doneBody: (email: string) => string;
  doneBodyWallet: string;
  doneNoMailTitle: string;
  doneNoMailBody: string;
  terms: string;

  // ── errors of the sign-up endpoint ──
  errRateLimited: string;
  errUnreadable: string;
  errFirstName: string;
  errLastName: string;
  errEmail: string;
  errPhoneRequired: string;
  errPhoneLength: string;
  errConsent: string;
  errUnavailable: string;
  errStaffOnly: string;
  errGeneric: string;
  errConnection: string;

  // ── card page ──
  cardPageTitle: (restaurant: string) => string;
  cardNumber: string;
  balance: (n: number, units: UnitNames) => string;
  ofTarget: (current: number, target: number, units: UnitNames) => string;
  rewardReady: string;
  rewardReadyHint: string;
  missing: (n: number, units: UnitNames, reward: string) => string;
  redeemedTimes: (n: number) => string;
  validUntil: (day: string) => string;
  qrAlt: string;
  qrHint: string;
  blockedTitle: string;
  blockedBody: string;
  expiredTitle: string;
  expiredBody: string;
  pausedBody: string;
  saveToWallet: string;
  appleAlt: string;
  googleAlt: string;
  accountPrompt: string;
  accountLink: string;
  accountPromptRest: string;
  yourRewards: string;

  // ── wallet answers ──
  walletUnavailableTitle: (wallet: string) => string;
  walletUnavailableBody: (wallet: string) => string;
  walletFailedTitle: (wallet: string) => string;
  walletFailedBody: string;
  walletCardMissingTitle: string;
  walletCardMissingBody: string;
  walletCardInactiveTitle: string;
  walletCardInactiveBody: (wallet: string) => string;
  walletBackToCard: string;
  /** The page behind the card mail's Google Wallet link: nothing is sent before the button. */
  walletGoogleConfirmTitle: string;
  walletGoogleConfirmBody: string;
  /** The button's token was used or had expired; it now carries a fresh one. */
  walletGoogleTapAgain: string;
  /** The button could not reach the server. */
  walletGoogleOffline: string;
  /** Without JavaScript the button cannot send. */
  walletGoogleNoScript: string;

  // ── card mail ──
  mailSubject: (restaurant: string) => string;
  mailTitle: (restaurant: string) => string;
  mailHello: (firstName: string) => string;
  mailIntroSignup: (restaurant: string) => string;
  mailIntroStaff: (restaurant: string) => string;
  mailReward: string;
  mailBalance: string;
  mailValidUntil: string;
  mailOpenCard: string;
  mailOpenCardHint: string;
  mailWalletHint: string;
  mailBlocked: string;
  mailFooter: (restaurant: string) => string;

  // ── guest account (/my) ──
  my: {
    navCards: string;
    navCardsShort: string;
    navSettings: string;
    login: string;
    register: string;
    logout: string;
    loggingOut: string;
    hello: (firstName: string) => string;
    cardCount: (n: number) => string;
    noCardsTitle: string;
    noCardsBody: string;
    allCards: string;
    blocked: string;
    expired: string;
    pageNotFoundTitle: string;
    pageNotFoundBody: string;
    loginTitle: string;
    loginSubtitle: string;
    next: string;
    emailPlaceholder: string;
    linkTitle: string;
    linkBody: string;
    linkSend: string;
    pleaseWait: string;
    or: string;
    passwordTitle: string;
    passwordBody: string;
    password: string;
    wrongLogin: string;
    notVerified: string;
    genericError: string;
    tooManyAttempts: string;
    mailSentTitle: string;
    mailSentBody: (email: string) => string;
    mailSentValidity: string;
    noAccountYet: string;
    signupTitle: string;
    signupSubtitle: string;
    passwordOptional: string;
    passwordPlaceholder: string;
    passwordHint: string;
    signupMissing: string;
    signupPasswordShort: string;
    signupFailed: string;
    signupSubmitting: string;
    signupSubmit: string;
    haveAccount: string;
    checkMailTitle: string;
    checkMailBody: (email: string) => string;
    checkMailHint: string;
    magicInvalidTitle: string;
    magicInvalidBody: string;
    magicNewLink: string;
    magicWorking: string;
    passwordDropped: string;
    passwordDroppedLink: string;
    settingsTitle: string;
    settingsSubtitle: string;
    personalData: string;
    emailFixed: string;
    language: string;
    languageGerman: string;
    languageEnglish: string;
    save: string;
    saving: string;
    saved: string;
    saveFailed: string;
    nameRequired: string;
    // ── own data: export and deleting the account ──
    dataTitle: string;
    exportBody: string;
    exportButton: string;
    deleteTitle: string;
    deleteBody: string;
    deleteCardsLabel: string;
    deleteCardsHint: string;
    deletePasswordLabel: string;
    deleteFreshLoginBody: string;
    deleteSendLink: string;
    deleteLinkSent: (email: string) => string;
    deleteOpen: string;
    deleteConfirm: string;
    deleting: string;
    deleteWrongPassword: string;
    deleteFailed: string;
    deletedNotice: string;
    // ── newsletter consents, withdrawn per restaurant ──
    newsletterTitle: string;
    newsletterBody: string;
    newsletterNone: string;
    newsletterSince: (date: string) => string;
    newsletterWithdraw: string;
    newsletterWithdrawLabel: (restaurant: string) => string;
    newsletterWithdrawn: (restaurant: string) => string;
    newsletterFailed: string;
  };
}

const plural = (n: number, units: UnitNames) => (n === 1 ? units.singular : units.plural);

const DE: LoyaltyGuestStrings = {
  htmlLang: "de",
  locale: "de-DE",

  programme: "Treueprogramm",
  card: "Treuekarte",
  imprint: "Impressum",
  privacy: "Datenschutz",
  toBooking: "Tisch reservieren",

  signupPageTitle: (r) => `Treuekarte – ${r}`,
  signupHeading: "Treuekarte anfordern",
  signupIntro: "Wir senden Ihnen Ihre Karte per E-Mail. Sie zeigen sie bei jedem Besuch vor.",
  signupIntroWallet: "Sie können die Karte auch in Ihrer Wallet-App speichern.",
  collectStamps: (n, unit, reward) => `Für ${n} ${unit} erhalten Sie: ${reward}.`,
  collectPoints: (n, unit, reward) => `Für ${n} ${unit} erhalten Sie: ${reward}.`,
  moreRewards: "Weitere Belohnungen",
  rewardCost: (n, units) => `${n} ${units}`,
  signupStaffOnly:
    "Treuekarten gibt unser Team direkt im Restaurant aus. Sprechen Sie uns bei Ihrem nächsten Besuch gern an.",
  signupPaused: "Zurzeit geben wir keine neuen Treuekarten aus. Bestehende Karten behalten ihr Guthaben.",
  firstName: "Vorname",
  lastName: "Nachname",
  email: "E-Mail",
  phone: "Telefon",
  phoneOptional: "Telefon (optional)",
  consentDefault:
    "Ich bin einverstanden, dass meine Angaben gespeichert werden, um meine Treuekarte zu führen.",
  consentRequired: "Bitte stimmen Sie der Speicherung Ihrer Angaben zu.",
  submit: "Karte anfordern",
  submitting: "Wird gesendet…",
  doneTitle: "Ihre Karte ist unterwegs",
  doneBody: (email) => `Wir haben Ihre Treuekarte an ${email} geschickt. Bitte sehen Sie auch im Spam-Ordner nach.`,
  doneBodyWallet: "Öffnen Sie die E-Mail auf Ihrem Handy, um die Karte in Ihrer Wallet-App zu speichern.",
  doneNoMailTitle: "Ihre Karte ist angelegt",
  doneNoMailBody:
    "Die E-Mail mit Ihrer Karte konnte gerade nicht gesendet werden. Bitte wenden Sie sich an das Restaurant, dann erhalten Sie den Link erneut.",
  terms: "Bedingungen",

  errRateLimited: "Zu viele Anfragen. Bitte versuchen Sie es in einer Stunde erneut.",
  errUnreadable: "Die Anfrage konnte nicht gelesen werden. Bitte laden Sie die Seite neu.",
  errFirstName: "Bitte geben Sie Ihren Vornamen ein (höchstens 100 Zeichen).",
  errLastName: "Bitte geben Sie Ihren Nachnamen ein (höchstens 100 Zeichen).",
  errEmail: "Bitte geben Sie eine vollständige E-Mail-Adresse ein, zum Beispiel name@beispiel.de.",
  errPhoneRequired: "Bitte geben Sie Ihre Telefonnummer ein.",
  errPhoneLength: "Die Telefonnummer ist zu lang (höchstens 50 Zeichen).",
  errConsent: "Bitte stimmen Sie der Speicherung Ihrer Angaben zu.",
  errUnavailable: "Zurzeit werden hier keine Treuekarten ausgegeben.",
  errStaffOnly: "Treuekarten gibt das Team direkt im Restaurant aus.",
  errGeneric: "Das hat leider nicht geklappt. Bitte versuchen Sie es in einem Moment erneut.",
  errConnection: "Keine Verbindung. Bitte prüfen Sie Ihre Internetverbindung und versuchen Sie es erneut.",

  cardPageTitle: (r) => `Treuekarte – ${r}`,
  cardNumber: "Kartennummer",
  balance: (n, units) => `${n} ${plural(n, units)}`,
  // After "von" the unit takes the dative: "8 von 10 Mühlrädern" (S3CE-04).
  ofTarget: (current, target, units) => `${current} von ${target} ${target === 1 ? units.singular : dativePlural(units.plural)}`,
  rewardReady: "Ihre Belohnung ist bereit",
  rewardReadyHint: "Zeigen Sie die Karte bei Ihrem nächsten Besuch vor, um sie einzulösen.",
  missing: (n, units, reward) => `Noch ${n} ${plural(n, units)} bis: ${reward}`,
  redeemedTimes: (n) => (n === 1 ? "1 Belohnung eingelöst" : `${n} Belohnungen eingelöst`),
  validUntil: (day) => `Gültig bis ${day}`,
  qrAlt: "QR-Code Ihrer Treuekarte",
  qrHint: "Zeigen Sie diesen Code im Restaurant vor.",
  blockedTitle: "Karte gesperrt",
  blockedBody:
    "Diese Treuekarte wurde gesperrt und kann zurzeit nicht verwendet werden. Bitte wenden Sie sich an das Restaurant.",
  expiredTitle: "Karte abgelaufen",
  expiredBody:
    "Diese Treuekarte ist abgelaufen und kann nicht mehr verwendet werden. Bitte wenden Sie sich an das Restaurant.",
  pausedBody: "Das Treueprogramm pausiert zurzeit. Ihr Guthaben bleibt erhalten.",
  saveToWallet: "Karte auf dem Handy speichern",
  appleAlt: "Zu Apple Wallet hinzufügen",
  googleAlt: "Zu Google Wallet hinzufügen",
  accountPrompt: "Mehrere Treuekarten?",
  accountLink: "Erstellen Sie ein Konto",
  accountPromptRest: "und finden Sie alle Ihre Karten an einem Ort.",
  yourRewards: "Belohnungen im Überblick",

  walletUnavailableTitle: (w) => `${w} ist hier nicht verfügbar`,
  walletUnavailableBody: (w) =>
    `Für diese Treuekarte gibt es keinen Pass für ${w}. Ihre Karte mit dem QR-Code können Sie jederzeit im Browser öffnen.`,
  walletFailedTitle: (w) => `Der Pass für ${w} konnte nicht erstellt werden`,
  walletFailedBody:
    "Bitte versuchen Sie es später erneut. Ihre Karte mit dem QR-Code können Sie jederzeit im Browser öffnen.",
  walletCardMissingTitle: "Karte nicht gefunden",
  walletCardMissingBody: "Diese Treuekarte gibt es nicht, oder sie gehört nicht zu diesem Restaurant.",
  walletCardInactiveTitle: "Karte nicht mehr aktiv",
  walletCardInactiveBody: (w) =>
    `Diese Treuekarte ist gesperrt oder abgelaufen und kann nicht zu ${w} hinzugefügt werden.`,
  walletBackToCard: "Karte im Browser öffnen",
  walletGoogleConfirmTitle: "Karte in Google Wallet speichern",
  walletGoogleConfirmBody:
    "Mit „Zu Google Wallet hinzufügen“ übermitteln wir Ihre Karte (Name, Kartennummer, QR-Code und Stand) an Google und leiten Sie zu Google Wallet weiter.",
  walletGoogleTapAgain: "Der Knopf war abgelaufen. Bitte tippen Sie noch einmal darauf.",
  walletGoogleOffline: "Die Verbindung ist fehlgeschlagen. Bitte versuchen Sie es noch einmal.",
  walletGoogleNoScript: "Zum Speichern in Google Wallet braucht diese Seite JavaScript.",

  mailSubject: (r) => `Ihre Treuekarte für ${r}`,
  mailTitle: (r) => `Ihre Treuekarte für ${r}`,
  mailHello: (n) => `Guten Tag ${n},`,
  mailIntroSignup: (r) => `vielen Dank für Ihre Anmeldung. Hier ist Ihre persönliche Treuekarte für ${r}.`,
  mailIntroStaff: (r) => `hier ist Ihre persönliche Treuekarte für ${r}.`,
  mailReward: "Belohnung",
  mailBalance: "Guthaben",
  mailValidUntil: "Gültig bis",
  mailOpenCard: "Karte öffnen",
  mailOpenCardHint: "Zeigen Sie den QR-Code auf der Karte bei jedem Besuch vor.",
  mailWalletHint: "Oder speichern Sie die Karte in Ihrer Wallet-App:",
  mailBlocked: "Diese Karte ist zurzeit gesperrt. Bitte wenden Sie sich an das Restaurant.",
  mailFooter: (r) =>
    `Sie erhalten diese E-Mail, weil für Sie eine Treuekarte bei ${r} angelegt wurde. Bei Fragen zu Ihrer Karte wenden Sie sich bitte direkt an das Restaurant.`,

  my: {
    navCards: "Übersicht",
    navCardsShort: "Übersicht",
    navSettings: "Einstellungen",
    login: "Anmelden",
    register: "Registrieren",
    logout: "Abmelden",
    loggingOut: "Abmelden…",
    hello: (n) => `Guten Tag, ${n}`,
    cardCount: (n) => (n === 1 ? "1 Treuekarte" : `${n} Treuekarten`),
    noCardsTitle: "Noch keine Treuekarten",
    noCardsBody:
      "Wenn Sie bei einem Restaurant eine Treuekarte mit dieser E-Mail-Adresse erhalten, erscheint sie hier.",
    allCards: "Alle Karten",
    blocked: "Gesperrt",
    expired: "Abgelaufen",
    pageNotFoundTitle: "Diese Seite gibt es nicht",
    pageNotFoundBody:
      "Unter dieser Adresse ist in Ihrem Konto nichts zu finden. Eine Karte, die hier fehlt, wurde gelöscht oder gehört zu einem anderen Konto.",
    loginTitle: "Anmelden",
    loginSubtitle: "Alle Ihre Treuekarten an einem Ort",
    next: "Weiter",
    emailPlaceholder: "name@beispiel.de",
    linkTitle: "Anmeldelink per E-Mail",
    linkBody: "Wir senden Ihnen einen Link, mit dem Sie sich einmalig anmelden. Ein Passwort brauchen Sie nicht.",
    linkSend: "Link senden",
    pleaseWait: "Bitte warten…",
    or: "oder",
    passwordTitle: "Mit Passwort",
    passwordBody: "Wenn Sie bei der Registrierung ein Passwort festgelegt haben.",
    password: "Passwort",
    wrongLogin: "E-Mail-Adresse oder Passwort stimmen nicht.",
    notVerified:
      "Bitte bestätigen Sie zuerst Ihre E-Mail-Adresse. Wir haben Ihnen den Link dafür gerade noch einmal geschickt.",
    genericError: "Das hat nicht geklappt. Bitte versuchen Sie es erneut.",
    tooManyAttempts: "Zu viele Versuche. Bitte versuchen Sie es in einigen Minuten erneut.",
    mailSentTitle: "E-Mail gesendet",
    mailSentBody: (email) =>
      `Wenn es ein Konto mit der Adresse ${email} gibt, haben wir Ihnen einen Anmeldelink geschickt. Bitte sehen Sie in Ihrem Postfach nach.`,
    mailSentValidity: "Der Link ist 15 Minuten gültig.",
    noAccountYet: "Noch kein Konto?",
    signupTitle: "Konto erstellen",
    signupSubtitle: "Alle Ihre Treuekarten an einem Ort",
    passwordOptional: "Passwort (optional)",
    passwordPlaceholder: "Mindestens 8 Zeichen",
    passwordHint: "Ohne Passwort melden Sie sich jederzeit mit einem Link per E-Mail an.",
    signupMissing: "Bitte geben Sie Vorname, Nachname und E-Mail-Adresse ein.",
    signupPasswordShort: "Das Passwort braucht mindestens 8 Zeichen.",
    signupFailed: "Die Registrierung hat nicht geklappt. Bitte versuchen Sie es erneut.",
    signupSubmitting: "Konto wird erstellt…",
    signupSubmit: "Konto erstellen",
    haveAccount: "Schon ein Konto?",
    checkMailTitle: "Bitte bestätigen Sie Ihre E-Mail-Adresse",
    checkMailBody: (email) =>
      `Wir haben eine E-Mail an ${email} geschickt. Öffnen Sie den Link darin, um Ihr Konto zu bestätigen. Danach sehen Sie Ihre Treuekarten.`,
    checkMailHint: "Keine E-Mail erhalten? Sehen Sie im Spam-Ordner nach, oder melden Sie sich an: Sie erhalten dann einen neuen Link.",
    magicInvalidTitle: "Dieser Link gilt nicht mehr",
    magicInvalidBody: "Der Anmeldelink ist abgelaufen oder wurde schon verwendet.",
    magicNewLink: "Neuen Link anfordern",
    magicWorking: "Sie werden angemeldet…",
    passwordDropped:
      "Ihre E-Mail-Adresse ist bestätigt. Aus Sicherheitsgründen gilt das Passwort, das bei der Registrierung gewählt wurde, nicht mehr. Bitte legen Sie ein neues fest; bis dahin melden Sie sich mit einem Link per E-Mail an.",
    passwordDroppedLink: "Neues Passwort festlegen",
    settingsTitle: "Einstellungen",
    settingsSubtitle: "Ihre Kontodaten.",
    personalData: "Persönliche Daten",
    emailFixed: "Die E-Mail-Adresse lässt sich nicht ändern.",
    language: "Sprache",
    languageGerman: "Deutsch",
    languageEnglish: "English",
    save: "Speichern",
    saving: "Wird gespeichert…",
    saved: "Gespeichert",
    saveFailed: "Das Speichern hat nicht geklappt. Bitte versuchen Sie es erneut.",
    nameRequired: "Bitte geben Sie Vor- und Nachnamen ein.",
    dataTitle: "Ihre Daten",
    exportBody:
      "Laden Sie herunter, was zu Ihrem Konto gespeichert ist: Ihre Kontodaten und, je Restaurant, Reservierungen, Treuekarten mit ihren Buchungen, Anmeldungen zu Veranstaltungen und gebuchte Aktivitäten.",
    exportButton: "Daten herunterladen",
    deleteTitle: "Konto löschen",
    deleteBody:
      "Ihr Konto wird sofort gelöscht und Sie werden auf allen Geräten abgemeldet. Ihre Treuekarten bleiben gültig: Sie erreichen sie weiter über den Link aus der E-Mail zur Karte. Reservierungen bleiben bei den Restaurants gespeichert und werden dort nach den üblichen Fristen gelöscht; auf Wunsch löscht jedes Restaurant Ihre Daten früher.",
    deleteCardsLabel: "Auch meine Treuekarten löschen",
    deleteCardsHint: "Das Guthaben auf den Karten geht dabei verloren. Das lässt sich nicht rückgängig machen.",
    deletePasswordLabel: "Ihr Passwort zur Bestätigung",
    deleteFreshLoginBody:
      "Zur Sicherheit bestätigen Sie das Löschen mit einer neuen Anmeldung: Wir senden Ihnen einen Anmeldelink. Danach können Sie das Konto hier 15 Minuten lang löschen.",
    deleteSendLink: "Anmeldelink senden",
    deleteLinkSent: (email) => `Wir haben einen Anmeldelink an ${email} geschickt. Öffnen Sie ihn und kommen Sie hierher zurück.`,
    deleteOpen: "Konto löschen …",
    deleteConfirm: "Konto endgültig löschen",
    deleting: "Wird gelöscht…",
    deleteWrongPassword: "Das Passwort stimmt nicht.",
    deleteFailed: "Das Konto konnte nicht gelöscht werden. Bitte versuchen Sie es erneut.",
    deletedNotice: "Ihr Konto wurde gelöscht.",
    newsletterTitle: "Newsletter",
    newsletterBody:
      "Bei diesen Restaurants haben Sie bei einer Reservierung dem Newsletter zugestimmt. Mit „Abbestellen“ widerrufen Sie die Zustimmung sofort.",
    newsletterNone: "Sie haben bei keinem Restaurant dem Newsletter zugestimmt.",
    newsletterSince: (date) => `Zugestimmt am ${date}`,
    newsletterWithdraw: "Abbestellen",
    newsletterWithdrawLabel: (restaurant) => `Newsletter von ${restaurant} abbestellen`,
    newsletterWithdrawn: (restaurant) => `Der Newsletter von ${restaurant} ist abbestellt.`,
    newsletterFailed: "Das Abbestellen hat nicht geklappt. Bitte versuchen Sie es erneut.",
  },
};

const EN: LoyaltyGuestStrings = {
  htmlLang: "en",
  locale: "en-GB",

  programme: "Loyalty programme",
  card: "Loyalty card",
  imprint: "Legal notice",
  privacy: "Privacy",
  toBooking: "Book a table",

  signupPageTitle: (r) => `Loyalty card – ${r}`,
  signupHeading: "Get your loyalty card",
  signupIntro: "We will send your card by e-mail. Show it every time you visit.",
  signupIntroWallet: "You can also save the card in your wallet app.",
  collectStamps: (n, unit, reward) => `For ${n} ${unit} you get: ${reward}.`,
  collectPoints: (n, unit, reward) => `For ${n} ${unit} you get: ${reward}.`,
  moreRewards: "More rewards",
  rewardCost: (n, units) => `${n} ${units}`,
  signupStaffOnly: "Our team hands out loyalty cards at the restaurant. Just ask us on your next visit.",
  signupPaused: "We are not issuing new loyalty cards at the moment. Existing cards keep their balance.",
  firstName: "First name",
  lastName: "Last name",
  email: "E-mail",
  phone: "Phone",
  phoneOptional: "Phone (optional)",
  consentDefault: "I agree that my details are stored to run my loyalty card.",
  consentRequired: "Please agree to your details being stored.",
  submit: "Request card",
  submitting: "Sending…",
  doneTitle: "Your card is on its way",
  doneBody: (email) => `We have sent your loyalty card to ${email}. Please check your spam folder as well.`,
  doneBodyWallet: "Open the e-mail on your phone to save the card in your wallet app.",
  doneNoMailTitle: "Your card has been created",
  doneNoMailBody:
    "The e-mail with your card could not be sent just now. Please contact the restaurant and they will send you the link again.",
  terms: "Terms",

  errRateLimited: "Too many requests. Please try again in an hour.",
  errUnreadable: "The request could not be read. Please reload the page.",
  errFirstName: "Please enter your first name (100 characters at most).",
  errLastName: "Please enter your last name (100 characters at most).",
  errEmail: "Please enter a complete e-mail address, for example name@example.com.",
  errPhoneRequired: "Please enter your phone number.",
  errPhoneLength: "The phone number is too long (50 characters at most).",
  errConsent: "Please agree to your details being stored.",
  errUnavailable: "No loyalty cards are being issued here at the moment.",
  errStaffOnly: "Loyalty cards are handed out by the team at the restaurant.",
  errGeneric: "That did not work. Please try again in a moment.",
  errConnection: "No connection. Please check your internet connection and try again.",

  cardPageTitle: (r) => `Loyalty card – ${r}`,
  cardNumber: "Card number",
  balance: (n, units) => `${n} ${plural(n, units)}`,
  ofTarget: (current, target, units) => `${current} of ${target} ${units.plural}`,
  rewardReady: "Your reward is ready",
  rewardReadyHint: "Show this card on your next visit to redeem it.",
  missing: (n, units, reward) => `${n} more ${plural(n, units)} until: ${reward}`,
  redeemedTimes: (n) => (n === 1 ? "1 reward redeemed" : `${n} rewards redeemed`),
  validUntil: (day) => `Valid until ${day}`,
  qrAlt: "QR code of your loyalty card",
  qrHint: "Show this code at the restaurant.",
  blockedTitle: "Card blocked",
  blockedBody: "This loyalty card has been blocked and cannot be used at the moment. Please contact the restaurant.",
  expiredTitle: "Card expired",
  expiredBody: "This loyalty card has expired and can no longer be used. Please contact the restaurant.",
  pausedBody: "The loyalty programme is paused at the moment. Your balance is kept.",
  saveToWallet: "Save the card on your phone",
  appleAlt: "Add to Apple Wallet",
  googleAlt: "Add to Google Wallet",
  accountPrompt: "More than one loyalty card?",
  accountLink: "Create an account",
  accountPromptRest: "and find all your cards in one place.",
  yourRewards: "Rewards at a glance",

  walletUnavailableTitle: (w) => `${w} is not available here`,
  walletUnavailableBody: (w) =>
    `There is no ${w} pass for this loyalty card. You can open your card with its QR code in the browser at any time.`,
  walletFailedTitle: (w) => `The ${w} pass could not be created`,
  walletFailedBody: "Please try again later. You can open your card with its QR code in the browser at any time.",
  walletCardMissingTitle: "Card not found",
  walletCardMissingBody: "This loyalty card does not exist, or it does not belong to this restaurant.",
  walletCardInactiveTitle: "Card no longer active",
  walletCardInactiveBody: (w) => `This loyalty card is blocked or has expired and cannot be added to ${w}.`,
  walletBackToCard: "Open the card in the browser",
  walletGoogleConfirmTitle: "Save the card in Google Wallet",
  walletGoogleConfirmBody:
    "When you choose “Add to Google Wallet”, we send your card (name, card number, QR code and balance) to Google and take you to Google Wallet.",
  walletGoogleTapAgain: "The button had expired. Please tap it once more.",
  walletGoogleOffline: "The connection failed. Please try again.",
  walletGoogleNoScript: "Saving to Google Wallet needs JavaScript on this page.",

  mailSubject: (r) => `Your loyalty card for ${r}`,
  mailTitle: (r) => `Your loyalty card for ${r}`,
  mailHello: (n) => `Hello ${n},`,
  mailIntroSignup: (r) => `thank you for signing up. Here is your personal loyalty card for ${r}.`,
  mailIntroStaff: (r) => `here is your personal loyalty card for ${r}.`,
  mailReward: "Reward",
  mailBalance: "Balance",
  mailValidUntil: "Valid until",
  mailOpenCard: "Open card",
  mailOpenCardHint: "Show the QR code on the card every time you visit.",
  mailWalletHint: "Or save the card in your wallet app:",
  mailBlocked: "This card is blocked at the moment. Please contact the restaurant.",
  mailFooter: (r) =>
    `You are receiving this e-mail because a loyalty card was created for you at ${r}. If you have questions about your card, please contact the restaurant directly.`,

  my: {
    navCards: "Overview",
    navCardsShort: "Overview",
    navSettings: "Settings",
    login: "Sign in",
    register: "Sign up",
    logout: "Sign out",
    loggingOut: "Signing out…",
    hello: (n) => `Hello, ${n}`,
    cardCount: (n) => (n === 1 ? "1 loyalty card" : `${n} loyalty cards`),
    noCardsTitle: "No loyalty cards yet",
    noCardsBody: "When a restaurant issues a loyalty card to this e-mail address, it appears here.",
    allCards: "All cards",
    blocked: "Blocked",
    expired: "Expired",
    pageNotFoundTitle: "This page does not exist",
    pageNotFoundBody:
      "There is nothing at this address in your account. A card that is missing here was deleted or belongs to another account.",
    loginTitle: "Sign in",
    loginSubtitle: "All your loyalty cards in one place",
    next: "Continue",
    emailPlaceholder: "name@example.com",
    linkTitle: "Sign-in link by e-mail",
    linkBody: "We send you a link that signs you in once. You do not need a password.",
    linkSend: "Send link",
    pleaseWait: "Please wait…",
    or: "or",
    passwordTitle: "With a password",
    passwordBody: "If you set a password when you signed up.",
    password: "Password",
    wrongLogin: "E-mail address or password are not correct.",
    notVerified: "Please confirm your e-mail address first. We have just sent you the link again.",
    genericError: "That did not work. Please try again.",
    tooManyAttempts: "Too many attempts. Please try again in a few minutes.",
    mailSentTitle: "E-mail sent",
    mailSentBody: (email) =>
      `If there is an account with the address ${email}, we have sent you a sign-in link. Please check your inbox.`,
    mailSentValidity: "The link is valid for 15 minutes.",
    noAccountYet: "No account yet?",
    signupTitle: "Create an account",
    signupSubtitle: "All your loyalty cards in one place",
    passwordOptional: "Password (optional)",
    passwordPlaceholder: "At least 8 characters",
    passwordHint: "Without a password you can always sign in with a link by e-mail.",
    signupMissing: "Please enter your first name, last name and e-mail address.",
    signupPasswordShort: "The password needs at least 8 characters.",
    signupFailed: "Signing up did not work. Please try again.",
    signupSubmitting: "Creating account…",
    signupSubmit: "Create account",
    haveAccount: "Already have an account?",
    checkMailTitle: "Please confirm your e-mail address",
    checkMailBody: (email) =>
      `We have sent an e-mail to ${email}. Open the link in it to confirm your account. After that you will see your loyalty cards.`,
    checkMailHint: "No e-mail? Check your spam folder, or sign in: you will then get a new link.",
    magicInvalidTitle: "This link is no longer valid",
    magicInvalidBody: "The sign-in link has expired or has already been used.",
    magicNewLink: "Request a new link",
    magicWorking: "Signing you in…",
    passwordDropped:
      "Your e-mail address is confirmed. For security reasons, the password chosen when the account was created no longer works. Please set a new one; until then, sign in with a link by e-mail.",
    passwordDroppedLink: "Set a new password",
    settingsTitle: "Settings",
    settingsSubtitle: "Your account details.",
    personalData: "Personal details",
    emailFixed: "The e-mail address cannot be changed.",
    language: "Language",
    languageGerman: "Deutsch",
    languageEnglish: "English",
    save: "Save",
    saving: "Saving…",
    saved: "Saved",
    saveFailed: "Saving did not work. Please try again.",
    nameRequired: "Please enter your first and last name.",
    dataTitle: "Your data",
    exportBody:
      "Download what is stored for your account: your account details and, per restaurant, reservations, loyalty cards with their history, event sign-ups and activity bookings.",
    exportButton: "Download my data",
    deleteTitle: "Delete account",
    deleteBody:
      "Your account is deleted at once and you are signed out on every device. Your loyalty cards stay valid: you can still open them with the link from the card e-mail. Reservations stay with the restaurants and are deleted there after the usual periods; every restaurant deletes your data earlier if you ask.",
    deleteCardsLabel: "Delete my loyalty cards as well",
    deleteCardsHint: "The balance on the cards is lost. This cannot be undone.",
    deletePasswordLabel: "Your password to confirm",
    deleteFreshLoginBody:
      "For your safety you confirm the deletion by signing in again: we send you a sign-in link. After that you can delete the account here for 15 minutes.",
    deleteSendLink: "Send sign-in link",
    deleteLinkSent: (email) => `We have sent a sign-in link to ${email}. Open it and come back here.`,
    deleteOpen: "Delete account …",
    deleteConfirm: "Delete account for good",
    deleting: "Deleting…",
    deleteWrongPassword: "The password is not correct.",
    deleteFailed: "The account could not be deleted. Please try again.",
    deletedNotice: "Your account has been deleted.",
    newsletterTitle: "Newsletter",
    newsletterBody:
      "You agreed to the newsletter of these restaurants when you booked. “Unsubscribe” withdraws your consent at once.",
    newsletterNone: "You have not agreed to any restaurant's newsletter.",
    newsletterSince: (date) => `Agreed on ${date}`,
    newsletterWithdraw: "Unsubscribe",
    newsletterWithdrawLabel: (restaurant) => `Unsubscribe from the newsletter of ${restaurant}`,
    newsletterWithdrawn: (restaurant) => `You have unsubscribed from the newsletter of ${restaurant}.`,
    newsletterFailed: "Unsubscribing did not work. Please try again.",
  },
};

const STRINGS: Record<GuestLang, LoyaltyGuestStrings> = { de: DE, en: EN };

export function getLoyaltyStrings(lang: string | null | undefined): LoyaltyGuestStrings {
  return STRINGS[resolveGuestLang(lang)];
}

/** The unit names a guest reads: the restaurant's own, else the language's default. */
export function guestUnitNames(
  program: { mode: "stamp" | "points"; unitNameSingular: string | null; unitNamePlural: string | null },
  lang: GuestLang,
): UnitNames {
  const fallback =
    lang === "en"
      ? program.mode === "stamp"
        ? { singular: "stamp", plural: "stamps" }
        : { singular: "point", plural: "points" }
      : program.mode === "stamp"
        ? { singular: "Stempel", plural: "Stempel" }
        : { singular: "Punkt", plural: "Punkte" };
  const pluralName = program.unitNamePlural?.trim() || fallback.plural;
  return {
    singular: program.unitNameSingular?.trim() || (program.unitNamePlural?.trim() ? pluralName : fallback.singular),
    plural: pluralName,
  };
}

/** "31.12.2026" / "31 December 2026": a card's last day on the restaurant's calendar. */
export function formatGuestDay(instant: Date | string, lang: GuestLang, timeZone: string): string {
  const d = new Date(instant);
  return lang === "en"
    ? d.toLocaleDateString("en-GB", { timeZone, day: "numeric", month: "long", year: "numeric" })
    : d.toLocaleDateString("de-DE", { timeZone, day: "2-digit", month: "2-digit", year: "numeric" });
}
