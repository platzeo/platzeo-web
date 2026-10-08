/**
 * What a guest reads while resetting the password of the guest account
 * (/my/forgot-password, /my/reset-password), in German (formal "Sie") and
 * English.
 *
 * Dependency-free, so the server pages, the client forms and the routes read
 * the same table.
 */

export type GuestAccountLang = "de" | "en";

/** "en…" is English, everything else German. */
export function guestAccountLang(value: string | null | undefined): GuestAccountLang {
  return typeof value === "string" && value.trim().toLowerCase().startsWith("en") ? "en" : "de";
}

/**
 * The language of a page nobody is signed in on: the first language of the
 * Accept-Language header that we have texts for, like the rest of /my. (The
 * reset mail itself is written in the language stored with the account.)
 */
export function guestAccountLangFromHeader(acceptLanguage: string | null | undefined): GuestAccountLang {
  for (const part of (acceptLanguage ?? "").split(",")) {
    const tag = part.split(";")[0]?.trim().toLowerCase() ?? "";
    if (tag.startsWith("de")) return "de";
    if (tag.startsWith("en")) return "en";
  }
  return "de";
}

export interface GuestResetStrings {
  lang: GuestAccountLang;

  // ── link on the login page ──
  forgotLink: string;

  // ── request page ──
  forgotTitle: string;
  forgotIntro: string;
  email: string;
  emailPlaceholder: string;
  send: string;
  pleaseWait: string;
  sentTitle: string;
  sentBody: (email: string) => string;
  sentValidity: string;
  backToLogin: string;

  // ── page behind the link ──
  resetTitle: string;
  resetIntro: string;
  newPassword: string;
  newPasswordPlaceholder: string;
  repeatPassword: string;
  save: string;
  saving: string;
  doneTitle: string;
  doneBody: string;
  toAccount: string;
  linkInvalidTitle: string;
  linkInvalidBody: string;
  requestNewLink: string;

  // ── errors ──
  errEmail: string;
  errPasswordShort: string;
  errPasswordLong: string;
  errPasswordMismatch: string;
  errTooMany: (minutes: number) => string;
  errGeneric: string;
}

const DE: GuestResetStrings = {
  lang: "de",

  forgotLink: "Passwort vergessen?",

  forgotTitle: "Passwort zurücksetzen",
  forgotIntro:
    "Geben Sie die E-Mail-Adresse Ihres Kontos ein. Wir senden Ihnen einen Link, mit dem Sie ein neues Passwort festlegen.",
  email: "E-Mail",
  emailPlaceholder: "name@beispiel.de",
  send: "Link senden",
  pleaseWait: "Bitte warten…",
  sentTitle: "E-Mail gesendet",
  sentBody: (email) =>
    `Wenn es ein Konto mit der Adresse ${email} gibt, haben wir einen Link zum Zurücksetzen dorthin geschickt. Bitte sehen Sie in Ihrem Postfach nach.`,
  sentValidity: "Der Link ist eine Stunde gültig.",
  backToLogin: "Zurück zur Anmeldung",

  resetTitle: "Neues Passwort festlegen",
  resetIntro: "Danach sind Sie hier angemeldet. Auf anderen Geräten werden Sie abgemeldet.",
  newPassword: "Neues Passwort",
  newPasswordPlaceholder: "Mindestens 8 Zeichen",
  repeatPassword: "Passwort wiederholen",
  save: "Passwort speichern",
  saving: "Wird gespeichert…",
  doneTitle: "Passwort geändert",
  doneBody: "Ihr neues Passwort gilt ab sofort. Sie sind angemeldet.",
  toAccount: "Zu meinen Karten",
  linkInvalidTitle: "Dieser Link gilt nicht mehr",
  linkInvalidBody: "Der Link ist abgelaufen oder wurde schon verwendet. Fordern Sie einfach einen neuen an.",
  requestNewLink: "Neuen Link anfordern",

  errEmail: "Bitte geben Sie eine gültige E-Mail-Adresse ein.",
  errPasswordShort: "Das Passwort braucht mindestens 8 Zeichen.",
  errPasswordLong: "Das Passwort darf höchstens 200 Zeichen haben.",
  errPasswordMismatch: "Die beiden Passwörter stimmen nicht überein.",
  errTooMany: (minutes) =>
    minutes <= 1
      ? "Zu viele Versuche. Bitte versuchen Sie es in einer Minute erneut."
      : `Zu viele Versuche. Bitte versuchen Sie es in ${minutes} Minuten erneut.`,
  errGeneric: "Das hat nicht geklappt. Bitte versuchen Sie es erneut.",
};

const EN: GuestResetStrings = {
  lang: "en",

  forgotLink: "Forgot your password?",

  forgotTitle: "Reset your password",
  forgotIntro: "Enter the e-mail address of your account. We will send you a link to set a new password.",
  email: "E-mail",
  emailPlaceholder: "name@example.com",
  send: "Send link",
  pleaseWait: "Please wait…",
  sentTitle: "E-mail sent",
  sentBody: (email) =>
    `If there is an account for ${email}, we have sent a reset link to that address. Please check your inbox.`,
  sentValidity: "The link is valid for one hour.",
  backToLogin: "Back to sign-in",

  resetTitle: "Set a new password",
  resetIntro: "You will be signed in here afterwards, and signed out on other devices.",
  newPassword: "New password",
  newPasswordPlaceholder: "At least 8 characters",
  repeatPassword: "Repeat password",
  save: "Save password",
  saving: "Saving…",
  doneTitle: "Password changed",
  doneBody: "Your new password works from now on. You are signed in.",
  toAccount: "To my cards",
  linkInvalidTitle: "This link no longer works",
  linkInvalidBody: "The link has expired or was already used. Just request a new one.",
  requestNewLink: "Request a new link",

  errEmail: "Please enter a valid e-mail address.",
  errPasswordShort: "The password needs at least 8 characters.",
  errPasswordLong: "The password can have at most 200 characters.",
  errPasswordMismatch: "The two passwords do not match.",
  errTooMany: (minutes) =>
    minutes <= 1
      ? "Too many attempts. Please try again in a minute."
      : `Too many attempts. Please try again in ${minutes} minutes.`,
  errGeneric: "That did not work. Please try again.",
};

export function guestResetStrings(lang: string | null | undefined): GuestResetStrings {
  return guestAccountLang(lang) === "en" ? EN : DE;
}
