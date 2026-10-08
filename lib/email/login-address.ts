/**
 * The mail that lets the owner of a staff account in while the account's
 * login ceiling is reached (lib/api-rate-limit.ts, `loginAttemptLimit`).
 *
 * It only goes out after a login with the right password from a client
 * address the account has not used before. German only, like the admin.
 */
import { escapeHtml as h } from "@/lib/security";
import { sendMail } from "./transport";
import { TEXT_MUTED, TEXT_PRIMARY, headline, layout, linkFallback, paragraph, primaryButton } from "./templates";

function small(html: string): string {
  return `<p style="margin:16px 0 0;font-size:14px;color:${TEXT_MUTED};line-height:1.6;">${html}</p>`;
}

export type LoginAddressMail = {
  email: string;
  firstName: string;
  /** The client address the login came from, as the limiter counts it. */
  address: string;
  confirmUrl: string;
};

export function loginAddressConfirmHtml(data: LoginAddressMail): string {
  return layout(
    `
    ${headline("Anmeldung best&auml;tigen")}
    ${paragraph(`Guten Tag ${h(data.firstName)},`)}
    ${paragraph("f&uuml;r Ihr platzeo-Konto gab es in der letzten Stunde sehr viele Anmeldeversuche. Deshalb fragen wir nach, bevor eine Anmeldung aus einem Netz gelingt, aus dem Sie sich bisher nicht angemeldet haben.")}
    ${paragraph(`Gerade hat sich jemand mit Ihrem richtigen Passwort angemeldet, von der Internet-Adresse <strong style="color:${TEXT_PRIMARY};">${h(data.address)}</strong>. Wenn Sie das waren, best&auml;tigen Sie es bitte und melden Sie sich danach noch einmal an.`)}
    ${primaryButton(data.confirmUrl, "Anmeldung bestätigen")}
    ${small("Der Link ist <strong>30 Minuten</strong> g&uuml;ltig.")}
    ${small("Wenn Sie das nicht waren, &ouml;ffnen Sie den Link nicht und legen Sie &uuml;ber &bdquo;Passwort vergessen&ldquo; auf der Anmeldeseite ein neues Passwort fest: Wer sich angemeldet hat, kennt Ihr jetziges.")}
    ${linkFallback(data.confirmUrl, "de")}
  `,
    "platform",
    "de",
    "Sie erhalten diese E-Mail, weil sich jemand mit dem Passwort Ihres platzeo-Kontos angemeldet hat.",
  );
}

export async function sendLoginAddressConfirmEmail(data: LoginAddressMail): Promise<boolean> {
  return sendMail({
    to: data.email,
    subject: "Bitte bestätigen Sie Ihre Anmeldung bei platzeo",
    html: loginAddressConfirmHtml(data),
    fromName: "platzeo",
  });
}
