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

function layout(body: string): string {
  return `<!DOCTYPE html>
<html lang="de">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#f5f5f5;font-family:Arial,Helvetica,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f5f5f5;padding:24px 0;">
<tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" style="background-color:#ffffff;border-radius:8px;overflow:hidden;max-width:100%;">
<tr><td style="background-color:#14422b;padding:24px 32px;">
  <h1 style="margin:0;color:#ffffff;font-size:22px;font-weight:600;">platzeo</h1>
</td></tr>
<tr><td style="padding:32px;">
  ${body}
</td></tr>
<tr><td style="padding:16px 32px;background-color:#fafafa;border-top:1px solid #eee;">
  <p style="margin:0;font-size:12px;color:#888;line-height:1.5;">
    Sie erhalten diese E-Mail, weil eine Reservierung in Ihrem Namen erstellt wurde.
    Wenn Sie diese E-Mails nicht mehr erhalten m\u00f6chten, kontaktieren Sie bitte das Restaurant direkt.
  </p>
</td></tr>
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
  return `<table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f8f9fa;border-radius:6px;padding:16px;margin:16px 0;">
<tr><td style="padding:8px 16px;">
  <p style="margin:0 0 8px;font-size:14px;color:#666;">Restaurant</p>
  <p style="margin:0 0 16px;font-size:16px;font-weight:600;color:#222;">${data.restaurantName}</p>
  <p style="margin:0 0 8px;font-size:14px;color:#666;">Datum &amp; Uhrzeit</p>
  <p style="margin:0 0 16px;font-size:16px;font-weight:600;color:#222;">${data.date}, ${data.time} Uhr</p>
  <p style="margin:0 0 8px;font-size:14px;color:#666;">Personen</p>
  <p style="margin:0 0 16px;font-size:16px;font-weight:600;color:#222;">${data.partySize}</p>
  <p style="margin:0 0 8px;font-size:14px;color:#666;">Adresse</p>
  <p style="margin:0;font-size:14px;color:#222;">${data.restaurantAddress}</p>
</td></tr>
</table>`;
}

function manageBlock(manageUrl?: string): string {
  if (!manageUrl) return "";
  return `<table width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0;">
<tr><td align="center">
  <a href="${manageUrl}" style="display:inline-block;padding:12px 32px;background-color:#14422b;color:#ffffff;text-decoration:none;border-radius:6px;font-size:16px;font-weight:600;">
    Reservierung verwalten
  </a>
</td></tr>
<tr><td align="center" style="padding-top:8px;">
  <p style="margin:0;font-size:12px;color:#999;line-height:1.5;">
    Hier können Sie Ihre Reservierung einsehen oder stornieren.
  </p>
</td></tr>
</table>`;
}

export function bookingConfirmedHtml(data: ReservationEmailData): string {
  return layout(`
    <h2 style="margin:0 0 8px;font-size:20px;color:#14422b;">Reservierung best\u00e4tigt</h2>
    <p style="margin:0 0 24px;font-size:16px;color:#444;line-height:1.5;">
      Hallo ${data.guestName},<br><br>
      Ihre Reservierung bei <strong>${data.restaurantName}</strong> wurde best\u00e4tigt.
    </p>
    ${detailsBlock(data)}
    ${manageBlock(data.manageUrl)}
    <p style="margin:16px 0 0;font-size:14px;color:#666;line-height:1.5;">
      Bei Fragen erreichen Sie uns unter
      <a href="tel:${data.restaurantPhone}" style="color:#14422b;">${data.restaurantPhone}</a>.
    </p>
  `);
}

export function bookingPendingHtml(data: ReservationEmailData): string {
  return layout(`
    <h2 style="margin:0 0 8px;font-size:20px;color:#b8860b;">Reservierungsanfrage eingegangen</h2>
    <p style="margin:0 0 24px;font-size:16px;color:#444;line-height:1.5;">
      Hallo ${data.guestName},<br><br>
      Ihre Reservierungsanfrage bei <strong>${data.restaurantName}</strong> ist eingegangen.
      Wir best\u00e4tigen diese in K\u00fcrze.
    </p>
    ${detailsBlock(data)}
    ${manageBlock(data.manageUrl)}
    <p style="margin:16px 0 0;font-size:14px;color:#666;line-height:1.5;">
      Bei Fragen erreichen Sie uns unter
      <a href="tel:${data.restaurantPhone}" style="color:#14422b;">${data.restaurantPhone}</a>.
    </p>
  `);
}

export function bookingCancelledHtml(data: ReservationEmailData): string {
  return layout(`
    <h2 style="margin:0 0 8px;font-size:20px;color:#c0392b;">Reservierung storniert</h2>
    <p style="margin:0 0 24px;font-size:16px;color:#444;line-height:1.5;">
      Hallo ${data.guestName},<br><br>
      Ihre Reservierung bei <strong>${data.restaurantName}</strong> wurde storniert.
    </p>
    ${detailsBlock(data)}
    <p style="margin:16px 0 0;font-size:14px;color:#666;line-height:1.5;">
      M\u00f6chten Sie einen neuen Termin vereinbaren? Kontaktieren Sie uns unter
      <a href="tel:${data.restaurantPhone}" style="color:#14422b;">${data.restaurantPhone}</a>.
    </p>
  `);
}

export function bookingReminderHtml(data: ReservationEmailData): string {
  return layout(`
    <h2 style="margin:0 0 8px;font-size:20px;color:#14422b;">Erinnerung an Ihre Reservierung</h2>
    <p style="margin:0 0 24px;font-size:16px;color:#444;line-height:1.5;">
      Hallo ${data.guestName},<br><br>
      Wir m\u00f6chten Sie an Ihre Reservierung <strong>morgen</strong> bei
      <strong>${data.restaurantName}</strong> erinnern.
    </p>
    ${detailsBlock(data)}
    ${manageBlock(data.manageUrl)}
    <p style="margin:16px 0 0;font-size:14px;color:#666;line-height:1.5;">
      Falls Sie nicht kommen k\u00f6nnen, können Sie Ihre Reservierung über den obigen Link stornieren
      oder kontaktieren Sie uns unter
      <a href="tel:${data.restaurantPhone}" style="color:#14422b;">${data.restaurantPhone}</a>.
    </p>
  `);
}

export function userInviteHtml(data: { firstName: string; inviteUrl: string }): string {
  return layout(`
    <h2 style="margin:0 0 8px;font-size:20px;color:#14422b;">Willkommen bei platzeo</h2>
    <p style="margin:0 0 24px;font-size:16px;color:#444;line-height:1.5;">
      Hallo ${data.firstName},<br><br>
      Sie wurden zu platzeo eingeladen. Klicken Sie auf den folgenden Link, um Ihr Passwort festzulegen und Ihr Konto zu aktivieren:
    </p>
    <table width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0;">
    <tr><td align="center">
      <a href="${data.inviteUrl}" style="display:inline-block;padding:12px 32px;background-color:#14422b;color:#ffffff;text-decoration:none;border-radius:6px;font-size:16px;font-weight:600;">
        Passwort festlegen
      </a>
    </td></tr>
    </table>
    <p style="margin:16px 0 0;font-size:14px;color:#666;line-height:1.5;">
      Dieser Link ist <strong>72 Stunden</strong> g\u00fcltig. Bei Fragen wenden Sie sich an Ihren Administrator.
    </p>
    <p style="margin:16px 0 0;font-size:12px;color:#999;line-height:1.5;word-break:break-all;">
      Falls der Button nicht funktioniert, kopieren Sie diesen Link:<br>
      ${data.inviteUrl}
    </p>
  `);
}

export function bookingVerificationHtml(data: { guestName: string; restaurantName: string; verifyUrl: string; date: string; time: string; partySize: number }): string {
  return layout(`
    <h2 style="margin:0 0 8px;font-size:20px;color:#14422b;">Reservierung best\u00e4tigen</h2>
    <p style="margin:0 0 24px;font-size:16px;color:#444;line-height:1.5;">
      Hallo ${data.guestName},<br><br>
      Bitte best\u00e4tigen Sie Ihre Reservierung bei <strong>${data.restaurantName}</strong>,
      um diese abzuschlie\u00dfen.
    </p>
    <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f8f9fa;border-radius:6px;padding:16px;margin:16px 0;">
    <tr><td style="padding:8px 16px;">
      <p style="margin:0 0 8px;font-size:14px;color:#666;">Datum &amp; Uhrzeit</p>
      <p style="margin:0 0 16px;font-size:16px;font-weight:600;color:#222;">${data.date}, ${data.time} Uhr</p>
      <p style="margin:0 0 8px;font-size:14px;color:#666;">Personen</p>
      <p style="margin:0;font-size:16px;font-weight:600;color:#222;">${data.partySize}</p>
    </td></tr>
    </table>
    <table width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0;">
    <tr><td align="center">
      <a href="${data.verifyUrl}" style="display:inline-block;padding:12px 32px;background-color:#14422b;color:#ffffff;text-decoration:none;border-radius:6px;font-size:16px;font-weight:600;">
        Reservierung best\u00e4tigen
      </a>
    </td></tr>
    </table>
    <p style="margin:16px 0 0;font-size:14px;color:#666;line-height:1.5;">
      Dieser Link ist <strong>30 Minuten</strong> g\u00fcltig. Ohne Best\u00e4tigung wird Ihre Reservierung automatisch storniert.
    </p>
    <p style="margin:16px 0 0;font-size:12px;color:#999;line-height:1.5;word-break:break-all;">
      Falls der Button nicht funktioniert, kopieren Sie diesen Link:<br>
      ${data.verifyUrl}
    </p>
  `);
}

export function passwordResetHtml(data: { firstName: string; resetUrl: string }): string {
  return layout(`
    <h2 style="margin:0 0 8px;font-size:20px;color:#14422b;">Passwort zur\u00fccksetzen</h2>
    <p style="margin:0 0 24px;font-size:16px;color:#444;line-height:1.5;">
      Hallo ${data.firstName},<br><br>
      Sie haben angefordert, Ihr Passwort zur\u00fcckzusetzen. Klicken Sie auf den folgenden Link, um ein neues Passwort festzulegen:
    </p>
    <table width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0;">
    <tr><td align="center">
      <a href="${data.resetUrl}" style="display:inline-block;padding:12px 32px;background-color:#14422b;color:#ffffff;text-decoration:none;border-radius:6px;font-size:16px;font-weight:600;">
        Neues Passwort festlegen
      </a>
    </td></tr>
    </table>
    <p style="margin:16px 0 0;font-size:14px;color:#666;line-height:1.5;">
      Dieser Link ist <strong>1 Stunde</strong> g\u00fcltig. Wenn Sie diese Anfrage nicht gestellt haben,
      k\u00f6nnen Sie diese E-Mail ignorieren.
    </p>
    <p style="margin:16px 0 0;font-size:12px;color:#999;line-height:1.5;word-break:break-all;">
      Falls der Button nicht funktioniert, kopieren Sie diesen Link:<br>
      ${data.resetUrl}
    </p>
  `);
}

export function guestMagicLinkHtml(data: { firstName: string; loginUrl: string }): string {
  return layout(`
    <h2 style="margin:0 0 8px;font-size:20px;color:#14422b;">Anmelden bei platzeo</h2>
    <p style="margin:0 0 24px;font-size:16px;color:#444;line-height:1.5;">
      Hallo ${data.firstName},<br><br>
      klicke hier um dich anzumelden. Dieser Link meldet dich automatisch in deinem platzeo-Konto an.
    </p>
    <table width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0;">
    <tr><td align="center">
      <a href="${data.loginUrl}" style="display:inline-block;padding:12px 32px;background-color:#14422b;color:#ffffff;text-decoration:none;border-radius:6px;font-size:16px;font-weight:600;">
        Jetzt anmelden
      </a>
    </td></tr>
    </table>
    <p style="margin:16px 0 0;font-size:14px;color:#666;line-height:1.5;">
      Dieser Link ist <strong>15 Minuten</strong> g\u00fcltig und kann nur einmal verwendet werden.
      Wenn du diese Anmeldung nicht angefordert hast, kannst du diese E-Mail ignorieren.
    </p>
    <p style="margin:16px 0 0;font-size:12px;color:#999;line-height:1.5;word-break:break-all;">
      Falls der Button nicht funktioniert, kopiere diesen Link:<br>
      ${data.loginUrl}
    </p>
  `);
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
      `<a href="${data.appleWalletUrl}" style="display:inline-block;margin:4px;padding:10px 22px;background-color:#000000;color:#ffffff;text-decoration:none;border-radius:6px;font-size:14px;font-weight:600;">Apple Wallet</a>`,
    );
  }
  if (data.googleWalletUrl) {
    walletButtons.push(
      `<a href="${data.googleWalletUrl}" style="display:inline-block;margin:4px;padding:10px 22px;background-color:#4285f4;color:#ffffff;text-decoration:none;border-radius:6px;font-size:14px;font-weight:600;">Google Wallet</a>`,
    );
  }

  const accountCta = data.createAccountUrl
    ? `<table width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0 0;background-color:#f8f9fa;border-radius:6px;padding:16px;">
    <tr><td style="padding:8px 16px;">
      <p style="margin:0 0 12px;font-size:15px;color:#222;font-weight:600;">Konto erstellen &amp; alle Karten verwalten</p>
      <p style="margin:0 0 16px;font-size:14px;color:#555;line-height:1.5;">
        Erstelle ein kostenloses platzeo-Konto, um alle deine Treuekarten an einem Ort zu sehen.
      </p>
      <a href="${data.createAccountUrl}" style="display:inline-block;padding:10px 22px;background-color:#14422b;color:#ffffff;text-decoration:none;border-radius:6px;font-size:14px;font-weight:600;">
        Konto erstellen
      </a>
    </td></tr>
    </table>`
    : "";

  return layout(`
    <h2 style="margin:0 0 8px;font-size:20px;color:#14422b;">Deine Treuekarte f\u00fcr ${data.restaurantName}</h2>
    <p style="margin:0 0 24px;font-size:16px;color:#444;line-height:1.5;">
      Hallo ${data.firstName},<br><br>
      sch\u00f6n, dass du zu Gast warst! Hier ist deine pers\u00f6nliche Treuekarte f\u00fcr
      <strong>${data.restaurantName}</strong>.
    </p>
    <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f8f9fa;border-radius:6px;padding:16px;margin:16px 0;">
    <tr><td style="padding:8px 16px;">
      <p style="margin:0 0 8px;font-size:14px;color:#666;">Kartennummer</p>
      <p style="margin:0 0 16px;font-size:16px;font-weight:600;color:#222;font-family:monospace;">${data.cardNumber}</p>
      <p style="margin:0 0 8px;font-size:14px;color:#666;">Belohnung</p>
      <p style="margin:0;font-size:16px;font-weight:600;color:#222;">${data.rewardTitle}</p>
    </td></tr>
    </table>
    <table width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0;">
    <tr><td align="center">
      <a href="${data.cardUrl}" style="display:inline-block;padding:12px 32px;background-color:#14422b;color:#ffffff;text-decoration:none;border-radius:6px;font-size:16px;font-weight:600;">
        Karte \u00f6ffnen
      </a>
    </td></tr>
    </table>
    ${
      walletButtons.length
        ? `<table width="100%" cellpadding="0" cellspacing="0" style="margin:12px 0;">
    <tr><td align="center">
      ${walletButtons.join("")}
    </td></tr>
    <tr><td align="center" style="padding-top:8px;">
      <p style="margin:0;font-size:12px;color:#999;line-height:1.5;">Zur mobilen Wallet hinzuf\u00fcgen</p>
    </td></tr>
    </table>`
        : ""
    }
    ${accountCta}
  `);
}

export { formatDateDE, layout };
export type { ReservationEmailData };
