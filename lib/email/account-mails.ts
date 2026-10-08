/**
 * Mails about a staff account: the invitation into a restaurant's team and
 * the mails around a changed login address.
 *
 * German only, like the admin. They use the layout and building blocks of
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
