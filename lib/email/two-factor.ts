/**
 * Mails about the two-factor login of a staff account: the person is told
 * about every change, so one they did not make does not go unnoticed.
 */
import { appBaseUrl, escapeHtml as h } from "@/lib/security";
import { sendMail } from "./transport";
import { TEXT_MUTED, headline, layout, paragraph, primaryButton } from "./templates";

export type TwoFactorNotice =
  | { kind: "enabled" }
  | { kind: "disabled" }
  | { kind: "backup_codes_renewed" }
  | { kind: "backup_code_used"; left: number }
  | { kind: "reset" };

function codesLeft(left: number): string {
  if (left === 0) return "Es ist kein Ersatzcode mehr &uuml;brig.";
  return left === 1 ? "Es ist noch ein Ersatzcode &uuml;brig." : `Es sind noch ${left} Ersatzcodes &uuml;brig.`;
}

/** Subject, heading and text of one notice. */
export function twoFactorNotice(notice: TwoFactorNotice): { subject: string; title: string; text: string } {
  switch (notice.kind) {
    case "enabled":
      return {
        subject: "Zwei-Faktor-Anmeldung eingeschaltet",
        title: "Zwei-Faktor-Anmeldung eingeschaltet",
        text: "Ab jetzt fragt die Anmeldung bei Ihrem platzeo-Konto nach einem Code aus Ihrer Authenticator-App. Alle anderen Browser wurden abgemeldet.",
      };
    case "disabled":
      return {
        subject: "Zwei-Faktor-Anmeldung ausgeschaltet",
        title: "Zwei-Faktor-Anmeldung ausgeschaltet",
        text: "Die Anmeldung bei Ihrem platzeo-Konto fragt nicht mehr nach einem Code. Alle anderen Browser wurden abgemeldet.",
      };
    case "backup_codes_renewed":
      return {
        subject: "Neue Ersatzcodes für Ihre Anmeldung",
        title: "Neue Ersatzcodes",
        text: "F&uuml;r Ihr platzeo-Konto wurden neue Ersatzcodes erstellt. Die bisherigen gelten nicht mehr. Alle anderen Browser wurden abgemeldet.",
      };
    case "backup_code_used":
      return {
        subject: "Anmeldung mit einem Ersatzcode",
        title: "Anmeldung mit einem Ersatzcode",
        text: `Bei Ihrem platzeo-Konto hat sich gerade jemand mit einem Ihrer Ersatzcodes angemeldet. ${codesLeft(notice.left)} Neue erstellen Sie in Ihrem Konto unter &bdquo;Zwei-Faktor-Anmeldung&ldquo;.`,
      };
    case "reset":
      return {
        subject: "Zwei-Faktor-Anmeldung zurückgesetzt",
        title: "Zwei-Faktor-Anmeldung zur&uuml;ckgesetzt",
        text: "Der Platzeo-Support hat die Zwei-Faktor-Anmeldung Ihres Kontos zur&uuml;ckgesetzt. Sie melden sich jetzt ohne Code an und k&ouml;nnen sie danach neu einrichten. Alle Browser, Ger&auml;te der Staff App und verbundenen Anwendungen wurden abgemeldet.",
      };
  }
}

export function twoFactorNoticeHtml(firstName: string, notice: TwoFactorNotice): string {
  const { title, text } = twoFactorNotice(notice);
  return layout(
    `
    ${headline(title)}
    ${paragraph(`Guten Tag ${h(firstName)},`)}
    ${paragraph(text)}
    ${paragraph("Wenn Sie das nicht waren, legen Sie bitte sofort ein neues Passwort fest und schreiben Sie an support@platzeo.de.")}
    ${primaryButton(`${appBaseUrl()}/forgot-password`, "Neues Passwort festlegen")}
    <p style="margin:16px 0 0;font-size:14px;color:${TEXT_MUTED};line-height:1.6;">Wenn Sie das waren, m&uuml;ssen Sie nichts tun.</p>
  `,
    "platform",
    "de",
    "Sie erhalten diese E-Mail, weil sich an der Anmeldung Ihres platzeo-Kontos etwas ge&auml;ndert hat.",
  );
}

/** Resolves to whether the mail went out; never throws. */
export async function sendTwoFactorMail(
  user: { email: string; firstName: string },
  notice: TwoFactorNotice,
): Promise<boolean> {
  try {
    return await sendMail({
      to: user.email,
      subject: twoFactorNotice(notice).subject,
      html: twoFactorNoticeHtml(user.firstName, notice),
      fromName: "platzeo",
    });
  } catch (err) {
    console.error("[two-factor] could not send a notice:", err);
    return false;
  }
}
