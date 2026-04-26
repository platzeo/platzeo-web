import { escapeHtml, escapeUrl } from "@/lib/security";

interface ReservationEmailData {
  guestName: string;
  restaurantName: string;
  restaurantAddress: string;
  restaurantPhone: string;
  date: string; // formatted, e.g. "15. April 2026"
  time: string; // e.g. "19:00"
  partySize: number;
  manageUrl?: string;
}

const BRAND_GREEN = "#14422b";
const TEXT_PRIMARY = "#1a1a1a";
const TEXT_SECONDARY = "#4a4a4a";
const TEXT_MUTED = "#6b6b6b";
const BORDER_COLOR = "#e5e7eb";
const SURFACE = "#f7f7f5";

// Short aliases for readability in templates.
const h = escapeHtml;
const u = escapeUrl;

function baseUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL || "https://platzeo.de";
}

function header(): string {
  const logoUrl = `${baseUrl()}/logos/platzeo-header.svg`;
  return `<tr><td style="padding:28px 40px;background-color:#ffffff;border-bottom:1px solid ${BORDER_COLOR};">
  <a href="${u(baseUrl())}" style="text-decoration:none;display:inline-block;">
    <img src="${u(logoUrl)}" alt="platzeo" height="34" style="display:block;border:0;outline:none;height:34px;" />
  </a>
</td></tr>`;
}

function footer(context: "reservation" | "platform"): string {
  const contextNote = context === "reservation"
    ? "Sie erhalten diese E-Mail, weil eine Reservierung in Ihrem Namen erstellt wurde. Bei Fragen zu Ihrer Reservierung wenden Sie sich bitte direkt an das Restaurant."
    : "Sie erhalten diese E-Mail als registrierter Nutzer von platzeo.";

  return `<tr><td style="padding:24px 40px;background-color:${SURFACE};border-top:1px solid ${BORDER_COLOR};">
  <p style="margin:0 0 12px;font-size:12px;color:${TEXT_MUTED};line-height:1.6;">
    ${contextNote}
  </p>
  <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
    <tr>
      <td style="padding-top:8px;border-top:1px solid ${BORDER_COLOR};">
        <p style="margin:0 0 6px;font-size:12px;color:${TEXT_SECONDARY};line-height:1.6;">
          <strong style="color:${TEXT_PRIMARY};">platzeo.de</strong> &ndash; ein Service der Rath &amp; Blume GbR
        </p>
        <p style="margin:0 0 6px;font-size:12px;color:${TEXT_MUTED};line-height:1.6;">
          Rath &amp; Blume GbR &middot; Weing&auml;rten 22 &middot; 31134 Hildesheim &middot; Germany<br>
          Zweigstelle: Am Dornbusch 23 &middot; 23730 Altenkrempe<br>
          Telefon:
          <a href="tel:+4951219570704" style="color:${TEXT_MUTED};text-decoration:none;">+49 5121 9570704</a>
        </p>
      </td>
    </tr>
  </table>
</td></tr>`;
}

function layout(body: string, context: "reservation" | "platform" = "reservation"): string {
  return `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
</head>
<body style="margin:0;padding:0;background-color:#eceae4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background-color:#eceae4;padding:32px 0;">
<tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" role="presentation" style="background-color:#ffffff;border-radius:10px;overflow:hidden;max-width:100%;box-shadow:0 1px 3px rgba(0,0,0,0.04);">
${header()}
<tr><td style="padding:36px 40px;background-color:#ffffff;">
  ${body}
</td></tr>
${footer(context)}
</table>
</td></tr>
</table>
</body>
</html>`;
}

function formatDateDE(dateStr: string): string {
  const months = [
    "Januar", "Februar", "M\u00e4rz", "April", "Mai", "Juni",
    "Juli", "August", "September", "Oktober", "November", "Dezember",
  ];
  const [year, month, day] = dateStr.split("-").map(Number);
  return `${day}. ${months[month - 1]} ${year}`;
}

function detailsBlock(data: ReservationEmailData): string {
  return `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background-color:${SURFACE};border:1px solid ${BORDER_COLOR};border-radius:8px;margin:20px 0;">
<tr><td style="padding:20px 24px;">
  <p style="margin:0 0 6px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:0.5px;">Restaurant</p>
  <p style="margin:0 0 18px;font-size:16px;font-weight:600;color:${TEXT_PRIMARY};">${h(data.restaurantName)}</p>
  <p style="margin:0 0 6px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:0.5px;">Datum &amp; Uhrzeit</p>
  <p style="margin:0 0 18px;font-size:16px;font-weight:600;color:${TEXT_PRIMARY};">${h(data.date)}, ${h(data.time)} Uhr</p>
  <p style="margin:0 0 6px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:0.5px;">Personen</p>
  <p style="margin:0 0 18px;font-size:16px;font-weight:600;color:${TEXT_PRIMARY};">${h(data.partySize)}</p>
  <p style="margin:0 0 6px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:0.5px;">Adresse</p>
  <p style="margin:0;font-size:15px;color:${TEXT_SECONDARY};line-height:1.5;">${h(data.restaurantAddress)}</p>
</td></tr>
</table>`;
}

function primaryButton(href: string, label: string): string {
  return `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:28px 0 8px;">
<tr><td align="center">
  <a href="${u(href)}" style="display:inline-block;padding:14px 36px;background-color:${BRAND_GREEN};color:#ffffff;text-decoration:none;border-radius:6px;font-size:15px;font-weight:600;letter-spacing:0.2px;">
    ${h(label)}
  </a>
</td></tr>
</table>`;
}

function manageBlock(manageUrl?: string): string {
  if (!manageUrl) return "";
  return `${primaryButton(manageUrl, "Reservierung verwalten")}
<p style="margin:0;font-size:13px;color:${TEXT_MUTED};line-height:1.5;text-align:center;">
  Hier k&ouml;nnen Sie Ihre Reservierung einsehen oder stornieren.
</p>`;
}

function restaurantContactLine(data: ReservationEmailData, intro: string): string {
  const hasPhone = !!data.restaurantPhone;
  const phoneLink = hasPhone
    ? ` unter <a href="tel:${h(data.restaurantPhone)}" style="color:${BRAND_GREEN};text-decoration:none;font-weight:600;">${h(data.restaurantPhone)}</a>`
    : "";
  return `<p style="margin:24px 0 0;padding-top:20px;border-top:1px solid ${BORDER_COLOR};font-size:14px;color:${TEXT_SECONDARY};line-height:1.6;">
  ${intro} <strong>${h(data.restaurantName)}</strong>${phoneLink}.
</p>`;
}

export function bookingConfirmedHtml(data: ReservationEmailData): string {
  return layout(`
    <p style="margin:0 0 8px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:1px;font-weight:600;">Best&auml;tigung</p>
    <h1 style="margin:0 0 16px;font-size:24px;font-weight:600;color:${BRAND_GREEN};line-height:1.3;">Ihre Reservierung ist best&auml;tigt</h1>
    <p style="margin:0 0 8px;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">
      Guten Tag ${h(data.guestName)},
    </p>
    <p style="margin:0 0 8px;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">
      wir freuen uns, Ihre Reservierung bei <strong style="color:${TEXT_PRIMARY};">${h(data.restaurantName)}</strong> best&auml;tigen zu d&uuml;rfen. Wir freuen uns auf Ihren Besuch.
    </p>
    ${detailsBlock(data)}
    ${manageBlock(data.manageUrl)}
    ${restaurantContactLine(data, "Bei Fragen oder &Auml;nderungsw&uuml;nschen erreichen Sie")}
  `);
}

export function bookingPendingHtml(data: ReservationEmailData): string {
  return layout(`
    <p style="margin:0 0 8px;font-size:13px;color:#b8860b;text-transform:uppercase;letter-spacing:1px;font-weight:600;">Anfrage eingegangen</p>
    <h1 style="margin:0 0 16px;font-size:24px;font-weight:600;color:${BRAND_GREEN};line-height:1.3;">Ihre Reservierungsanfrage liegt vor</h1>
    <p style="margin:0 0 8px;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">
      Guten Tag ${h(data.guestName)},
    </p>
    <p style="margin:0 0 8px;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">
      vielen Dank f&uuml;r Ihre Reservierungsanfrage bei <strong style="color:${TEXT_PRIMARY};">${h(data.restaurantName)}</strong>. Sobald das Restaurant Ihre Anfrage gepr&uuml;ft hat, erhalten Sie eine gesonderte Best&auml;tigung per E-Mail.
    </p>
    ${detailsBlock(data)}
    ${manageBlock(data.manageUrl)}
    ${restaurantContactLine(data, "Bei Fragen zu Ihrer Anfrage erreichen Sie")}
  `);
}

export function bookingCancelledHtml(data: ReservationEmailData): string {
  return layout(`
    <p style="margin:0 0 8px;font-size:13px;color:#c0392b;text-transform:uppercase;letter-spacing:1px;font-weight:600;">Stornierung</p>
    <h1 style="margin:0 0 16px;font-size:24px;font-weight:600;color:${TEXT_PRIMARY};line-height:1.3;">Ihre Reservierung wurde storniert</h1>
    <p style="margin:0 0 8px;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">
      Guten Tag ${h(data.guestName)},
    </p>
    <p style="margin:0 0 8px;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">
      Ihre Reservierung bei <strong style="color:${TEXT_PRIMARY};">${h(data.restaurantName)}</strong> wurde storniert. Schade, dass es dieses Mal nicht geklappt hat.
    </p>
    ${detailsBlock(data)}
    ${restaurantContactLine(data, "F&uuml;r einen neuen Termin wenden Sie sich gerne direkt an")}
  `);
}

export function bookingReminderHtml(data: ReservationEmailData): string {
  return layout(`
    <p style="margin:0 0 8px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:1px;font-weight:600;">Erinnerung</p>
    <h1 style="margin:0 0 16px;font-size:24px;font-weight:600;color:${BRAND_GREEN};line-height:1.3;">Wir freuen uns auf morgen</h1>
    <p style="margin:0 0 8px;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">
      Guten Tag ${h(data.guestName)},
    </p>
    <p style="margin:0 0 8px;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">
      eine kurze Erinnerung an Ihre Reservierung <strong>morgen</strong> bei <strong style="color:${TEXT_PRIMARY};">${h(data.restaurantName)}</strong>. Das Team freut sich auf Ihren Besuch.
    </p>
    ${detailsBlock(data)}
    ${manageBlock(data.manageUrl)}
    ${restaurantContactLine(data, "Sollten Sie verhindert sein, stornieren Sie bitte &uuml;ber den obigen Link oder kontaktieren Sie")}
  `);
}

export function userInviteHtml(data: { firstName: string; inviteUrl: string }): string {
  return layout(`
    <p style="margin:0 0 8px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:1px;font-weight:600;">Einladung</p>
    <h1 style="margin:0 0 16px;font-size:24px;font-weight:600;color:${BRAND_GREEN};line-height:1.3;">Willkommen bei platzeo</h1>
    <p style="margin:0 0 8px;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">
      Guten Tag ${h(data.firstName)},
    </p>
    <p style="margin:0 0 8px;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">
      Sie wurden zu platzeo eingeladen. Bitte aktivieren Sie Ihr Konto und legen Sie ein Passwort fest.
    </p>
    ${primaryButton(data.inviteUrl, "Konto aktivieren")}
    <p style="margin:16px 0 0;font-size:14px;color:${TEXT_MUTED};line-height:1.6;">
      Dieser Link ist <strong>72 Stunden</strong> g&uuml;ltig. Bei Fragen wenden Sie sich an Ihren Administrator.
    </p>
    <p style="margin:16px 0 0;padding-top:16px;border-top:1px solid ${BORDER_COLOR};font-size:12px;color:${TEXT_MUTED};line-height:1.6;word-break:break-all;">
      Falls der Button nicht funktioniert, kopieren Sie diesen Link in Ihren Browser:<br>
      <span style="color:${TEXT_SECONDARY};">${h(data.inviteUrl)}</span>
    </p>
  `, "platform");
}

export function bookingVerificationHtml(data: { guestName: string; restaurantName: string; verifyUrl: string; date: string; time: string; partySize: number }): string {
  return layout(`
    <p style="margin:0 0 8px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:1px;font-weight:600;">Best&auml;tigung erforderlich</p>
    <h1 style="margin:0 0 16px;font-size:24px;font-weight:600;color:${BRAND_GREEN};line-height:1.3;">Bitte best&auml;tigen Sie Ihre Reservierung</h1>
    <p style="margin:0 0 8px;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">
      Guten Tag ${h(data.guestName)},
    </p>
    <p style="margin:0 0 8px;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">
      um Ihre Reservierung bei <strong style="color:${TEXT_PRIMARY};">${h(data.restaurantName)}</strong> abzuschlie&szlig;en, best&auml;tigen Sie bitte Ihre E-Mail-Adresse.
    </p>
    <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background-color:${SURFACE};border:1px solid ${BORDER_COLOR};border-radius:8px;margin:20px 0;">
    <tr><td style="padding:20px 24px;">
      <p style="margin:0 0 6px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:0.5px;">Datum &amp; Uhrzeit</p>
      <p style="margin:0 0 18px;font-size:16px;font-weight:600;color:${TEXT_PRIMARY};">${h(data.date)}, ${h(data.time)} Uhr</p>
      <p style="margin:0 0 6px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:0.5px;">Personen</p>
      <p style="margin:0;font-size:16px;font-weight:600;color:${TEXT_PRIMARY};">${h(data.partySize)}</p>
    </td></tr>
    </table>
    ${primaryButton(data.verifyUrl, "Reservierung best\u00e4tigen")}
    <p style="margin:16px 0 0;font-size:14px;color:${TEXT_MUTED};line-height:1.6;">
      Dieser Link ist <strong>30 Minuten</strong> g&uuml;ltig. Ohne Best&auml;tigung wird Ihre Reservierung automatisch storniert.
    </p>
    <p style="margin:16px 0 0;padding-top:16px;border-top:1px solid ${BORDER_COLOR};font-size:12px;color:${TEXT_MUTED};line-height:1.6;word-break:break-all;">
      Falls der Button nicht funktioniert, kopieren Sie diesen Link in Ihren Browser:<br>
      <span style="color:${TEXT_SECONDARY};">${h(data.verifyUrl)}</span>
    </p>
  `);
}

export function passwordResetHtml(data: { firstName: string; resetUrl: string }): string {
  return layout(`
    <p style="margin:0 0 8px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:1px;font-weight:600;">Passwort</p>
    <h1 style="margin:0 0 16px;font-size:24px;font-weight:600;color:${BRAND_GREEN};line-height:1.3;">Passwort zur&uuml;cksetzen</h1>
    <p style="margin:0 0 8px;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">
      Guten Tag ${h(data.firstName)},
    </p>
    <p style="margin:0 0 8px;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">
      Sie haben angefordert, Ihr Passwort zur&uuml;ckzusetzen. Klicken Sie auf den folgenden Button, um ein neues Passwort festzulegen.
    </p>
    ${primaryButton(data.resetUrl, "Neues Passwort festlegen")}
    <p style="margin:16px 0 0;font-size:14px;color:${TEXT_MUTED};line-height:1.6;">
      Dieser Link ist <strong>1 Stunde</strong> g&uuml;ltig. Wenn Sie diese Anfrage nicht gestellt haben, k&ouml;nnen Sie diese E-Mail ignorieren.
    </p>
    <p style="margin:16px 0 0;padding-top:16px;border-top:1px solid ${BORDER_COLOR};font-size:12px;color:${TEXT_MUTED};line-height:1.6;word-break:break-all;">
      Falls der Button nicht funktioniert, kopieren Sie diesen Link in Ihren Browser:<br>
      <span style="color:${TEXT_SECONDARY};">${h(data.resetUrl)}</span>
    </p>
  `, "platform");
}

export function guestMagicLinkHtml(data: { firstName: string; loginUrl: string }): string {
  return layout(`
    <p style="margin:0 0 8px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:1px;font-weight:600;">Anmeldung</p>
    <h1 style="margin:0 0 16px;font-size:24px;font-weight:600;color:${BRAND_GREEN};line-height:1.3;">Anmelden bei platzeo</h1>
    <p style="margin:0 0 8px;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">
      Hallo ${h(data.firstName)},
    </p>
    <p style="margin:0 0 8px;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">
      klicken Sie auf den folgenden Button, um sich in Ihrem platzeo-Konto anzumelden.
    </p>
    ${primaryButton(data.loginUrl, "Jetzt anmelden")}
    <p style="margin:16px 0 0;font-size:14px;color:${TEXT_MUTED};line-height:1.6;">
      Dieser Link ist <strong>15 Minuten</strong> g&uuml;ltig und kann nur einmal verwendet werden. Wenn Sie diese Anmeldung nicht angefordert haben, k&ouml;nnen Sie diese E-Mail ignorieren.
    </p>
    <p style="margin:16px 0 0;padding-top:16px;border-top:1px solid ${BORDER_COLOR};font-size:12px;color:${TEXT_MUTED};line-height:1.6;word-break:break-all;">
      Falls der Button nicht funktioniert, kopieren Sie diesen Link in Ihren Browser:<br>
      <span style="color:${TEXT_SECONDARY};">${h(data.loginUrl)}</span>
    </p>
  `, "platform");
}

export function guestLoyaltyCardIssuedHtml(data: {
  firstName: string;
  restaurantName: string;
  cardNumber: string;
  cardUrl: string;
  appleWalletUrl?: string;
  googleWalletUrl?: string;
  rewardTitle: string;
  createAccountUrl?: string;
}): string {
  const walletButtons: string[] = [];
  if (data.appleWalletUrl) {
    walletButtons.push(
      `<a href="${u(data.appleWalletUrl)}" style="display:inline-block;margin:6px;text-decoration:none;vertical-align:middle;">
        <img src="${u(baseUrl() + "/logos/wallet-badges/add-to-apple-wallet.svg")}" alt="Zu Apple Wallet hinzuf\u00fcgen" width="173" height="54" style="display:block;border:0;outline:none;width:173px;height:54px;" />
      </a>`,
    );
  }
  if (data.googleWalletUrl) {
    walletButtons.push(
      `<a href="${u(data.googleWalletUrl)}" style="display:inline-block;margin:6px;text-decoration:none;vertical-align:middle;">
        <img src="${u(baseUrl() + "/logos/wallet-badges/add-to-google-wallet.svg")}" alt="Zu Google Wallet hinzuf\u00fcgen" width="195" height="54" style="display:block;border:0;outline:none;width:195px;height:54px;" />
      </a>`,
    );
  }

  const accountCta = data.createAccountUrl
    ? `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:28px 0 0;background-color:${SURFACE};border:1px solid ${BORDER_COLOR};border-radius:8px;">
    <tr><td style="padding:20px 24px;">
      <p style="margin:0 0 8px;font-size:16px;color:${TEXT_PRIMARY};font-weight:600;">Alle Karten an einem Ort</p>
      <p style="margin:0 0 16px;font-size:14px;color:${TEXT_SECONDARY};line-height:1.6;">
        Erstellen Sie ein kostenloses platzeo-Konto, um alle Ihre Treuekarten zu verwalten.
      </p>
      <a href="${u(data.createAccountUrl)}" style="display:inline-block;padding:11px 24px;background-color:${BRAND_GREEN};color:#ffffff;text-decoration:none;border-radius:6px;font-size:14px;font-weight:600;">
        Konto erstellen
      </a>
    </td></tr>
    </table>`
    : "";

  return layout(`
    <p style="margin:0 0 8px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:1px;font-weight:600;">Treuekarte</p>
    <h1 style="margin:0 0 16px;font-size:24px;font-weight:600;color:${BRAND_GREEN};line-height:1.3;">Ihre Treuekarte f&uuml;r ${h(data.restaurantName)}</h1>
    <p style="margin:0 0 8px;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">
      Hallo ${h(data.firstName)},
    </p>
    <p style="margin:0 0 8px;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">
      sch&ouml;n, dass Sie zu Gast waren. Hier ist Ihre pers&ouml;nliche Treuekarte f&uuml;r <strong style="color:${TEXT_PRIMARY};">${h(data.restaurantName)}</strong>.
    </p>
    <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background-color:${SURFACE};border:1px solid ${BORDER_COLOR};border-radius:8px;margin:20px 0;">
    <tr><td style="padding:20px 24px;">
      <p style="margin:0 0 6px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:0.5px;">Kartennummer</p>
      <p style="margin:0 0 18px;font-size:16px;font-weight:600;color:${TEXT_PRIMARY};font-family:'SF Mono',Menlo,Monaco,Consolas,monospace;">${h(data.cardNumber)}</p>
      <p style="margin:0 0 6px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:0.5px;">Belohnung</p>
      <p style="margin:0;font-size:16px;font-weight:600;color:${TEXT_PRIMARY};">${h(data.rewardTitle)}</p>
    </td></tr>
    </table>
    ${primaryButton(data.cardUrl, "Karte \u00f6ffnen")}
    ${
      walletButtons.length
        ? `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:12px 0;">
    <tr><td align="center">
      ${walletButtons.join("")}
    </td></tr>
    <tr><td align="center" style="padding-top:8px;">
      <p style="margin:0;font-size:12px;color:${TEXT_MUTED};line-height:1.5;">Zur mobilen Wallet hinzuf&uuml;gen</p>
    </td></tr>
    </table>`
        : ""
    }
    ${accountCta}
  `, "reservation");
}

export function eventSignupConfirmedHtml(data: {
  guestName: string;
  restaurantName: string;
  restaurantPhone: string;
  eventTitle: string;
  date: string;
  time: string;
  partySize: number;
}): string {
  const phoneLine = data.restaurantPhone
    ? `<p style="margin:24px 0 0;padding-top:20px;border-top:1px solid ${BORDER_COLOR};font-size:14px;color:${TEXT_SECONDARY};line-height:1.6;">Bei Fragen erreichen Sie <strong>${h(data.restaurantName)}</strong> unter <a href="tel:${h(data.restaurantPhone)}" style="color:${BRAND_GREEN};text-decoration:none;font-weight:600;">${h(data.restaurantPhone)}</a>.</p>`
    : "";
  return layout(`
    <p style="margin:0 0 8px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:1px;font-weight:600;">Veranstaltung</p>
    <h1 style="margin:0 0 16px;font-size:24px;font-weight:600;color:${BRAND_GREEN};line-height:1.3;">Anmeldung best&auml;tigt</h1>
    <p style="margin:0 0 8px;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">Guten Tag ${h(data.guestName)},</p>
    <p style="margin:0 0 8px;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">
      Ihre Anmeldung f&uuml;r <strong style="color:${TEXT_PRIMARY};">${h(data.eventTitle)}</strong> bei <strong style="color:${TEXT_PRIMARY};">${h(data.restaurantName)}</strong> ist eingegangen.
    </p>
    <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background-color:${SURFACE};border:1px solid ${BORDER_COLOR};border-radius:8px;margin:20px 0;">
    <tr><td style="padding:20px 24px;">
      <p style="margin:0 0 6px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:0.5px;">Veranstaltung</p>
      <p style="margin:0 0 18px;font-size:16px;font-weight:600;color:${TEXT_PRIMARY};">${h(data.eventTitle)}</p>
      <p style="margin:0 0 6px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:0.5px;">Datum &amp; Uhrzeit</p>
      <p style="margin:0 0 18px;font-size:16px;font-weight:600;color:${TEXT_PRIMARY};">${h(data.date)}, ${h(data.time)} Uhr</p>
      <p style="margin:0 0 6px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:0.5px;">Personen</p>
      <p style="margin:0;font-size:16px;font-weight:600;color:${TEXT_PRIMARY};">${h(data.partySize)}</p>
    </td></tr>
    </table>
    ${phoneLine}
  `);
}

export function resourceBookingConfirmedHtml(data: {
  guestName: string;
  restaurantName: string;
  restaurantPhone: string;
  resourceName: string;
  date: string;
  time: string;
  endTime: string;
  partySize: number;
  priceCents: number;
  manageUrl: string;
  pending: boolean;
}): string {
  const phoneLine = data.restaurantPhone
    ? `<p style="margin:24px 0 0;padding-top:20px;border-top:1px solid ${BORDER_COLOR};font-size:14px;color:${TEXT_SECONDARY};line-height:1.6;">Bei Fragen erreichen Sie <strong>${h(data.restaurantName)}</strong> unter <a href="tel:${h(data.restaurantPhone)}" style="color:${BRAND_GREEN};text-decoration:none;font-weight:600;">${h(data.restaurantPhone)}</a>.</p>`
    : "";
  const priceLine =
    data.priceCents > 0
      ? `<p style="margin:0 0 6px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:0.5px;">Preis (vor Ort zahlbar)</p>
         <p style="margin:0 0 18px;font-size:16px;font-weight:600;color:${TEXT_PRIMARY};">${h(new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(data.priceCents / 100))}</p>`
      : "";
  const headline = data.pending ? "Ihre Anfrage liegt vor" : "Ihre Buchung ist bestätigt";
  const intro = data.pending
    ? `vielen Dank für Ihre Anfrage für <strong style="color:${TEXT_PRIMARY};">${h(data.resourceName)}</strong> bei <strong style="color:${TEXT_PRIMARY};">${h(data.restaurantName)}</strong>. Sobald wir geprüft haben, erhalten Sie eine Bestätigung.`
    : `Ihre Buchung von <strong style="color:${TEXT_PRIMARY};">${h(data.resourceName)}</strong> bei <strong style="color:${TEXT_PRIMARY};">${h(data.restaurantName)}</strong> ist eingegangen.`;
  return layout(`
    <p style="margin:0 0 8px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:1px;font-weight:600;">${data.pending ? "Anfrage" : "Bestätigung"}</p>
    <h1 style="margin:0 0 16px;font-size:24px;font-weight:600;color:${BRAND_GREEN};line-height:1.3;">${headline}</h1>
    <p style="margin:0 0 8px;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">Guten Tag ${h(data.guestName)},</p>
    <p style="margin:0 0 8px;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">${intro}</p>
    <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background-color:${SURFACE};border:1px solid ${BORDER_COLOR};border-radius:8px;margin:20px 0;">
    <tr><td style="padding:20px 24px;">
      <p style="margin:0 0 6px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:0.5px;">Aktivität</p>
      <p style="margin:0 0 18px;font-size:16px;font-weight:600;color:${TEXT_PRIMARY};">${h(data.resourceName)}</p>
      <p style="margin:0 0 6px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:0.5px;">Datum &amp; Uhrzeit</p>
      <p style="margin:0 0 18px;font-size:16px;font-weight:600;color:${TEXT_PRIMARY};">${h(data.date)}, ${h(data.time)}–${h(data.endTime)} Uhr</p>
      <p style="margin:0 0 6px;font-size:13px;color:${TEXT_MUTED};text-transform:uppercase;letter-spacing:0.5px;">Personen</p>
      <p style="margin:0 0 18px;font-size:16px;font-weight:600;color:${TEXT_PRIMARY};">${h(data.partySize)}</p>
      ${priceLine}
    </td></tr>
    </table>
    ${primaryButton(data.manageUrl, "Buchung verwalten")}
    ${phoneLine}
  `);
}

export { formatDateDE, layout };
export type { ReservationEmailData };
