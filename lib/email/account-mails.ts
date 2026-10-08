/**
 * Mails about a staff account: the invitation into a restaurant's team and
 * the mails around a changed login address.
 *
 * German only, like the admin; the two notices to a guest at the end are in
 * the language of the guest's account. They use the layout and building blocks of
 * the other templates. Each `…Html` function is pure (facts in, HTML out);
 * the `send…` functions resolve to whether the mail went out.
 */
import { escapeHtml as h } from "@/lib/security";
import { sendMail } from "./transport";
import {
  TEXT_MUTED,
  TEXT_PRIMARY,
  headline,
  layout,
  linkFallback,
  paragraph,
  primaryButton,
} from "./templates";

function small(html: string): string {
  return `<p style="margin:16px 0 0;font-size:14px;color:${TEXT_MUTED};line-height:1.6;">${html}</p>`;
}

const strong = (text: string) => `<strong style="color:${TEXT_PRIMARY};">${h(text)}</strong>`;

// ── Invitation into a team ────────────────────────────────────────

export type TeamInvitationMail = {
  email: string;
  firstName: string;
  restaurantName: string;
  roleName: string;
  /** Who sent it; left out when the account is gone. */
  inviterName: string | null;
  inviteUrl: string;
};

export function teamInvitationSubject(restaurantName: string): string {
  return `Einladung ins Team von ${restaurantName}`.replace(/[\r\n]+/g, " ").slice(0, 200);
}

/**
 * The same mail for an address with and without an account: what happens
 * next is decided on the page behind the link.
 */
export function teamInvitationHtml(data: TeamInvitationMail): string {
  const who = data.inviterName ? `${strong(data.inviterName)} l&auml;dt Sie ein` : "Sie sind eingeladen";
  return layout(
    `
    ${headline(`Einladung ins Team von ${h(data.restaurantName)}`)}
    ${paragraph(`Guten Tag ${h(data.firstName)},`)}
    ${paragraph(`${who}, im Team von ${strong(data.restaurantName)} bei platzeo mitzuarbeiten. Ihre Rolle dort: ${strong(data.roleName)}.`)}
    ${primaryButton(data.inviteUrl, "Einladung ansehen")}
    ${small("Auf der Seite nehmen Sie die Einladung an oder lehnen sie ab. Wenn Sie noch kein platzeo-Konto haben, legen Sie dort ein Passwort fest.")}
    ${small("Der Link ist <strong>72 Stunden</strong> g&uuml;ltig. Ohne Ihre Zustimmung erh&auml;lt niemand Zugang und es wird kein Konto angelegt. Wenn Sie das Restaurant nicht kennen, lehnen Sie die Einladung ab oder ignorieren Sie diese E-Mail.")}
    ${linkFallback(data.inviteUrl, "de")}
  `,
    "platform",
    "de",
    `Sie erhalten diese E-Mail, weil ${h(data.restaurantName)} Sie &uuml;ber platzeo.de in sein Team eingeladen hat.`,
  );
}

export async function sendTeamInvitationEmail(data: TeamInvitationMail): Promise<boolean> {
  return sendMail({
    to: data.email,
    subject: teamInvitationSubject(data.restaurantName),
    html: teamInvitationHtml(data),
    fromName: "platzeo",
  });
}

// ── Changing the login address ────────────────────────────────────

const ACCOUNT_NOTE =
  "Sie erhalten diese E-Mail, weil f&uuml;r ein platzeo-Konto eine &Auml;nderung der Anmelde-Adresse angefordert wurde.";

/**
 * To the NEW address: the change takes effect when this link is opened.
 * `requestedBy` names the person who started it for the account (an
 * organisation owner or platform staff); without it the account's own person
 * asked.
 */
export function emailChangeConfirmHtml(data: {
  firstName: string;
  newEmail: string;
  confirmUrl: string;
  requestedBy?: string | null;
}): string {
  const what = data.requestedBy
    ? `${strong(data.requestedBy)} hat f&uuml;r Ihr platzeo-Konto eine neue Anmelde-Adresse eingetragen: ${strong(data.newEmail)}. Bitte best&auml;tigen Sie, dass diese Adresse Ihnen geh&ouml;rt und dass Sie sich k&uuml;nftig damit anmelden m&ouml;chten.`
    : `Sie m&ouml;chten sich bei platzeo k&uuml;nftig mit ${strong(data.newEmail)} anmelden. Bitte best&auml;tigen Sie, dass diese Adresse Ihnen geh&ouml;rt.`;
  const ignore = data.requestedBy
    ? "Wenn Sie das nicht m&ouml;chten oder die Person nicht kennen, k&ouml;nnen Sie diese E-Mail ignorieren. Es &auml;ndert sich dann nichts."
    : "Wenn Sie diese &Auml;nderung nicht angefordert haben, k&ouml;nnen Sie diese E-Mail ignorieren. Es &auml;ndert sich dann nichts.";
  return layout(
    `
    ${headline("Neue Anmelde-Adresse best&auml;tigen")}
    ${paragraph(`Guten Tag ${h(data.firstName)},`)}
    ${paragraph(what)}
    ${primaryButton(data.confirmUrl, "Adresse bestätigen")}
    ${small("Der Link ist <strong>24 Stunden</strong> g&uuml;ltig. Bis Sie best&auml;tigt haben, melden Sie sich weiter mit Ihrer bisherigen Adresse an.")}
    ${small(ignore)}
    ${linkFallback(data.confirmUrl, "de")}
  `,
    "platform",
    "de",
    ACCOUNT_NOTE,
  );
}

export async function sendEmailChangeConfirmEmail(data: {
  firstName: string;
  newEmail: string;
  confirmUrl: string;
  requestedBy?: string | null;
}): Promise<boolean> {
  return sendMail({
    to: data.newEmail,
    subject: "Bitte bestätigen Sie Ihre neue Anmelde-Adresse bei platzeo",
    html: emailChangeConfirmHtml(data),
    fromName: "platzeo",
  });
}

/** To the OLD address: what was asked for, and the way to stop it. */
export function emailChangeNoticeHtml(data: {
  firstName: string;
  newEmail: string;
  objectUrl: string;
  requestedBy?: string | null;
}): string {
  const who = data.requestedBy
    ? `${strong(data.requestedBy)} hat f&uuml;r Ihr platzeo-Konto eine neue Anmelde-Adresse eingetragen`
    : "f&uuml;r Ihr platzeo-Konto wurde eine neue Anmelde-Adresse angefordert";
  return layout(
    `
    ${headline("Ihre Anmelde-Adresse soll ge&auml;ndert werden")}
    ${paragraph(`Guten Tag ${h(data.firstName)},`)}
    ${paragraph(`${who}: ${strong(data.newEmail)}. Die &Auml;nderung gilt, sobald sie &uuml;ber einen Link best&auml;tigt wurde, den wir an die neue Adresse gesendet haben. Bis dahin melden Sie sich wie bisher an.`)}
    ${paragraph(data.requestedBy ? "Wenn Sie damit einverstanden sind, m&uuml;ssen Sie hier nichts tun." : "Wenn Sie das waren, m&uuml;ssen Sie hier nichts tun.")}
    ${primaryButton(data.objectUrl, data.requestedBy ? "Das möchte ich nicht" : "Das war ich nicht")}
    ${small("&Uuml;ber diesen Link verwerfen Sie die &Auml;nderung, auch wenn sie schon best&auml;tigt wurde oder die Adresse danach noch einmal ge&auml;ndert wurde, und sichern Ihr Konto: Diese Adresse ist dann wieder Ihre Anmelde-Adresse, alle Sitzungen werden beendet und Sie erhalten einen Link f&uuml;r ein neues Passwort. Der Link ist <strong>7 Tage</strong> g&uuml;ltig.")}
    ${linkFallback(data.objectUrl, "de")}
  `,
    "platform",
    "de",
    ACCOUNT_NOTE,
  );
}

export async function sendEmailChangeNoticeEmail(data: {
  oldEmail: string;
  firstName: string;
  newEmail: string;
  objectUrl: string;
  requestedBy?: string | null;
}): Promise<boolean> {
  return sendMail({
    to: data.oldEmail,
    subject: "Ihre Anmelde-Adresse bei platzeo soll geändert werden",
    html: emailChangeNoticeHtml(data),
    fromName: "platzeo",
  });
}

/**
 * To an address that somebody wanted as their new login address although it
 * already belongs to another account. The person who asked is told nothing
 * about that; the owner of the address is.
 */
export function emailChangeTakenHtml(data: { firstName: string; loginUrl: string }): string {
  return layout(
    `
    ${headline("Ihre Adresse wurde f&uuml;r ein anderes Konto angegeben")}
    ${paragraph(`Guten Tag ${h(data.firstName)},`)}
    ${paragraph("jemand wollte diese E-Mail-Adresse als Anmelde-Adresse eines anderen platzeo-Kontos verwenden. Zu der Adresse gibt es bereits Ihr Konto, deshalb wurde nichts ge&auml;ndert.")}
    ${paragraph("Sie m&uuml;ssen nichts tun. Wenn Sie das selbst waren: Eine Adresse kann nur zu einem Konto geh&ouml;ren.")}
    ${primaryButton(data.loginUrl, "Zur Anmeldung")}
  `,
    "platform",
    "de",
    "Sie erhalten diese E-Mail, weil diese Adresse zu einem platzeo-Konto geh&ouml;rt.",
  );
}

export async function sendEmailChangeTakenEmail(data: {
  email: string;
  firstName: string;
  loginUrl: string;
}): Promise<boolean> {
  return sendMail({
    to: data.email,
    subject: "Ihre E-Mail-Adresse wurde für ein anderes platzeo-Konto angegeben",
    html: emailChangeTakenHtml(data),
    fromName: "platzeo",
  });
}

// ── Guest account: notices after a change the guest cannot take back ──

type GuestNoticeLang = "de" | "en";

const guestNoticeLang = (lang: string | null | undefined): GuestNoticeLang => (lang === "en" ? "en" : "de");

/** The line of the mail for the reader who did not do it themselves. */
const SUPPORT_ADDRESS = "support@platzeo.de";

const GUEST_NOTICE_FOOTER: Record<GuestNoticeLang, string> = {
  de: "Sie erhalten diese E-Mail, weil sich an Ihrem G&auml;stekonto bei platzeo etwas ge&auml;ndert hat.",
  en: "You are receiving this email because something changed in your platzeo guest account.",
};

export type GuestFirstPasswordMail = {
  email: string;
  firstName: string;
  lang?: string | null;
  /** The page behind the link (/my/reset-password?token=…). */
  setUrl: string;
};

export function guestFirstPasswordSubject(lang: string | null | undefined): string {
  return guestNoticeLang(lang) === "en" ? "Set a password – platzeo" : "Passwort festlegen – platzeo";
}

/**
 * The link for an account that has no password yet (it signs in by link
 * only). The same link as in the reset mail, but nothing is being reset:
 * the guest sets a first password.
 */
export function guestFirstPasswordHtml(data: Omit<GuestFirstPasswordMail, "email">): string {
  const lang = guestNoticeLang(data.lang);
  const t =
    lang === "en"
      ? {
          title: "Set a password",
          hello: `Hello ${h(data.firstName)},`,
          intro:
            "your platzeo guest account has no password so far: you sign in with a link by email. Use the button below to set a password as well.",
          button: "Set a password",
          validity:
            "This link is valid for <strong>1 hour</strong> and can only be used once. If you did not ask for this, you can ignore this email: nothing changes, and you keep signing in by link.",
        }
      : {
          title: "Passwort festlegen",
          hello: `Guten Tag ${h(data.firstName)},`,
          intro:
            "Ihr G&auml;stekonto bei platzeo hat bisher kein Passwort: Sie melden sich mit einem Link per E-Mail an. Mit dem folgenden Button legen Sie zus&auml;tzlich ein Passwort fest.",
          button: "Passwort festlegen",
          validity:
            "Dieser Link ist <strong>1 Stunde</strong> g&uuml;ltig und kann nur einmal verwendet werden. Wenn Sie das nicht angefordert haben, k&ouml;nnen Sie diese E-Mail ignorieren: Es &auml;ndert sich nichts, und Sie melden sich weiter per Link an.",
        };
  return layout(
    `
    ${headline(t.title)}
    ${paragraph(t.hello)}
    ${paragraph(t.intro)}
    ${primaryButton(data.setUrl, t.button)}
    ${small(t.validity)}
    ${linkFallback(data.setUrl, lang)}
  `,
    "platform",
    lang,
  );
}

export async function sendGuestFirstPasswordEmail(data: GuestFirstPasswordMail): Promise<boolean> {
  return sendMail({
    to: data.email,
    subject: guestFirstPasswordSubject(data.lang),
    html: guestFirstPasswordHtml(data),
    fromName: "platzeo",
  });
}

export type GuestPasswordChangedMail = {
  email: string;
  firstName: string;
  lang?: string | null;
  /** The page where a new password can be asked for (/my/forgot-password). */
  resetUrl: string;
  /** True when the password was set with a link from a reset mail. */
  byResetLink?: boolean;
};

export function guestPasswordChangedSubject(lang: string | null | undefined): string {
  return guestNoticeLang(lang) === "en"
    ? "Your platzeo password was changed"
    : "Ihr Passwort bei platzeo wurde geändert";
}

/**
 * To the guest after the password of the account was changed, in the
 * settings or with a reset link. Whoever changed it is signed in; the mail
 * is for the owner of the address in case that was somebody else.
 */
export function guestPasswordChangedHtml(data: Omit<GuestPasswordChangedMail, "email">): string {
  const lang = guestNoticeLang(data.lang);
  const t =
    lang === "en"
      ? {
          title: "Your password was changed",
          hello: `Hello ${h(data.firstName)},`,
          what: data.byResetLink
            ? "the password of your platzeo guest account was just set with a link from an email."
            : "the password of your platzeo guest account was just changed in the account settings.",
          effect: "Every other device was signed out. If this was you, there is nothing more to do.",
          notYou:
            "If this was not you, set a new password right away. That signs out everybody else. Your email account may be affected too: please change its password as well.",
          button: "Set a new password",
        }
      : {
          title: "Ihr Passwort wurde ge&auml;ndert",
          hello: `Guten Tag ${h(data.firstName)},`,
          what: data.byResetLink
            ? "das Passwort Ihres G&auml;stekontos bei platzeo wurde soeben &uuml;ber einen Link aus einer E-Mail festgelegt."
            : "das Passwort Ihres G&auml;stekontos bei platzeo wurde soeben in den Kontoeinstellungen ge&auml;ndert.",
          effect: "Alle anderen Ger&auml;te wurden abgemeldet. Wenn Sie das waren, m&uuml;ssen Sie nichts weiter tun.",
          notYou:
            "Wenn Sie das nicht waren, legen Sie bitte gleich ein neues Passwort fest. Damit werden alle anderen abgemeldet. M&ouml;glicherweise ist auch Ihr E-Mail-Postfach betroffen: &Auml;ndern Sie bitte auch dessen Passwort.",
          button: "Neues Passwort festlegen",
        };
  return layout(
    `
    ${headline(t.title)}
    ${paragraph(t.hello)}
    ${paragraph(t.what)}
    ${paragraph(t.effect)}
    ${primaryButton(data.resetUrl, t.button)}
    ${small(t.notYou)}
    ${linkFallback(data.resetUrl, lang)}
  `,
    "platform",
    lang,
    GUEST_NOTICE_FOOTER[lang],
  );
}

export async function sendGuestPasswordChangedEmail(data: GuestPasswordChangedMail): Promise<boolean> {
  return sendMail({
    to: data.email,
    subject: guestPasswordChangedSubject(data.lang),
    html: guestPasswordChangedHtml(data),
    fromName: "platzeo",
  });
}

export type GuestAccountDeletedMail = {
  email: string;
  firstName: string;
  lang?: string | null;
  /** How many loyalty cards were deleted with the account (0: they were kept). */
  cardsDeleted: number;
};

export function guestAccountDeletedSubject(lang: string | null | undefined): string {
  return guestNoticeLang(lang) === "en"
    ? "Your platzeo guest account was deleted"
    : "Ihr Gästekonto bei platzeo wurde gelöscht";
}

/**
 * To the guest after the account was deleted. It says what is gone and what
 * stays where, as the settings page did before the guest confirmed, and has
 * no link: there is no account left to open.
 */
export function guestAccountDeletedHtml(data: Omit<GuestAccountDeletedMail, "email">): string {
  const lang = guestNoticeLang(data.lang);
  const t =
    lang === "en"
      ? {
          title: "Your guest account was deleted",
          hello: `Hello ${h(data.firstName)},`,
          what: "your platzeo guest account was just deleted, and you were signed out on every device.",
          cards:
            data.cardsDeleted > 0
              ? "Your loyalty cards were deleted with it, as you chose. Their balance is gone."
              : "Your loyalty cards stay valid. You still reach each one through the link in the email you got for that card.",
          rest: "Reservations stay with the restaurants and are deleted there after the usual periods. Each restaurant deletes your data sooner if you ask it to.",
          notYou: `If this was not you, please write to ${SUPPORT_ADDRESS}.`,
        }
      : {
          title: "Ihr G&auml;stekonto wurde gel&ouml;scht",
          hello: `Guten Tag ${h(data.firstName)},`,
          what: "Ihr G&auml;stekonto bei platzeo wurde soeben gel&ouml;scht, und Sie wurden auf allen Ger&auml;ten abgemeldet.",
          cards:
            data.cardsDeleted > 0
              ? "Ihre Treuekarten wurden wie gew&uuml;nscht mit gel&ouml;scht. Das Guthaben darauf ist verfallen."
              : "Ihre Treuekarten bleiben g&uuml;ltig. Sie erreichen jede weiter &uuml;ber den Link aus der E-Mail zur Karte.",
          rest: "Reservierungen bleiben bei den Restaurants gespeichert und werden dort nach den &uuml;blichen Fristen gel&ouml;scht. Auf Wunsch l&ouml;scht jedes Restaurant Ihre Daten fr&uuml;her.",
          notYou: `Wenn Sie das nicht waren, schreiben Sie bitte an ${SUPPORT_ADDRESS}.`,
        };
  return layout(
    `
    ${headline(t.title)}
    ${paragraph(t.hello)}
    ${paragraph(t.what)}
    ${paragraph(t.cards)}
    ${paragraph(t.rest)}
    ${small(t.notYou)}
  `,
    "platform",
    lang,
    GUEST_NOTICE_FOOTER[lang],
  );
}

export async function sendGuestAccountDeletedEmail(data: GuestAccountDeletedMail): Promise<boolean> {
  return sendMail({
    to: data.email,
    subject: guestAccountDeletedSubject(data.lang),
    html: guestAccountDeletedHtml(data),
    fromName: "platzeo",
  });
}
