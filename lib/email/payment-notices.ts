/**
 * The mails about guests' payments to the owner of a restaurant: a guest has
 * called a payment back at the bank, a refund did not get through, and the
 * morning after a missed
 * visit, while a fee can still be collected. German only, like the admin.
 */
import { escapeHtml as h } from "@/lib/security";
import { formatCents, formatMoment } from "@/lib/payments/guarantee";
import { guestTyped } from "./guest-typed";
import type { NoticeMail } from "./restaurant-notices";
import { detailRow, detailTable, headline, layout, paragraph, primaryButton } from "./templates";

const footer = (restaurant: string) => `Sie erhalten diese E-Mail als Inhaber von ${h(restaurant)} bei platzeo.`;
const wrap = (body: string, restaurant: string) => layout(body, "platform", "de", footer(restaurant));

export function disputeNotice(data: {
  restaurant: string;
  cents: number;
  /** The bank only asks so far and has taken nothing. */
  inquiry: boolean;
  /** "Müller, 8 Personen, Fr., 8.1., 19:00 Uhr" */
  about: string;
  /** For an event or an activity, not a reservation. */
  ticket: boolean;
  /** What the guest accepted, and when. */
  terms: { text: string; acceptedAt: Date } | null;
  dueBy: Date | null;
  adminUrl: string;
}): NoticeMail {
  const amount = formatCents(data.cents, "de");
  const due = data.dueBy && formatMoment(data.dueBy, "de");
  const what = data.inquiry ? `Die Bank fragt wegen einer Zahlung über ${amount} nach.` : `Die Bank hat ${amount} vorerst zurückgeholt.`;
  return {
    subject: `Zahlung über ${amount} beanstandet`,
    html: wrap(
      `
    ${headline("Ein Gast hat eine Zahlung bei der Bank beanstandet")}
    ${paragraph(`${what}${due ? ` Bis ${due} können Sie bei Stripe widersprechen.` : ""} Ohne Widerspruch bekommt der Gast das Geld.`)}
    ${detailTable(
      [
        detailRow(data.ticket ? "Buchung" : "Reservierung", h(data.about), !data.terms),
        ...(data.terms ? [detailRow(`Akzeptiert am ${formatMoment(data.terms.acceptedAt, "de")}`, h(data.terms.text), true)] : []),
      ].join("\n  "),
    )}
    ${data.terms ? paragraph("Dieser Text und der Zeitpunkt sind Ihr Nachweis für Stripe.") : ""}
    ${primaryButton(data.adminUrl, data.ticket ? "Buchung öffnen" : "Reservierung öffnen")}`,
      data.restaurant,
    ),
  };
}

export function refundFailedNotice(data: {
  restaurant: string;
  cents: number;
  about: string;
  ticket: boolean;
  /** The money was paid out to the restaurant already. */
  emptyBalance: boolean;
  adminUrl: string;
}): NoticeMail {
  const amount = formatCents(data.cents, "de");
  const why = data.emptyBalance
    ? "Ihr Guthaben bei Stripe reicht dafür nicht."
    : "Stripe oder die Bank des Gastes hat sie nicht angenommen.";
  return {
    subject: `Erstattung über ${amount} gescheitert`,
    html: wrap(
      `
    ${headline("Eine Erstattung ist nicht angekommen")}
    ${paragraph(`${amount} an einen Gast konnten nicht erstattet werden. ${why} Der Gast hat das Geld noch nicht.`)}
    ${detailTable(detailRow(data.ticket ? "Buchung" : "Reservierung", h(data.about), true))}
    ${paragraph(`Bitte versuchen Sie es in der ${data.ticket ? "Buchung" : "Reservierung"} noch einmal, oder geben Sie dem Gast das Geld auf anderem Weg.`)}
    ${primaryButton(data.adminUrl, data.ticket ? "Buchung öffnen" : "Reservierung öffnen")}`,
      data.restaurant,
    ),
  };
}

export type FeeDueRow = { about: string; most: number; until: Date };

export function feeDueNotice(data: { restaurant: string; rows: FeeDueRow[]; adminUrl: string }): NoticeMail {
  const one = data.rows.length === 1;
  return {
    subject: one ? `Gebühr möglich bis ${formatMoment(data.rows[0].until, "de")}` : `Bei ${data.rows.length} Reservierungen ist eine Gebühr möglich`,
    html: wrap(
      `
    ${headline("Hier können Sie noch eine Gebühr einziehen")}
    ${detailTable(
      data.rows
        .map((r, i) =>
          detailRow(h(r.about), `bis zu ${formatCents(r.most, "de")}, möglich bis ${formatMoment(r.until, "de")}`, i === data.rows.length - 1),
        )
        .join("\n  "),
    )}
    ${paragraph("Danach wird die Karte gelöscht.")}
    ${primaryButton(data.adminUrl, one ? "Reservierung öffnen" : "Reservierungen öffnen")}`,
      data.restaurant,
    ),
  };
}

export function withdrawalNotice(data: {
  restaurant: string;
  /** As the buyer typed them. */
  name: string;
  contract: string;
  email: string;
  receivedAt: Date;
  /** Empty: what the buyer wrote names none that was sold here. `own`: declared with the address it was bought with. */
  vouchers: { cents: number; soldAt: Date; own: boolean }[];
  /** No acknowledgement went to the buyer. */
  mailHeld: boolean;
  adminUrl: string;
}): NoticeMail {
  const { vouchers } = data;
  const one = vouchers.length === 1;
  return {
    subject: "Widerruf zu einem Gutschein",
    html: wrap(
      `
    ${headline("Ein Käufer hat den Kauf eines Gutscheins widerrufen")}
    ${paragraph(
      vouchers.length > 0
        ? `Bitte prüfen Sie ${one ? "den Gutschein" : "die Gutscheine"}. Ist die Frist eingehalten, erstatten Sie das Geld innerhalb von 14 Tagen.`
        : "Zu den Angaben gibt es keinen eindeutigen Gutschein. Bitte suchen Sie ihn und melden Sie sich beim Käufer.",
    )}
    ${vouchers.some((v) => !v.own) ? paragraph("Die Adresse ist nicht die des Käufers. Bitte fragen Sie bei ihm nach, bevor Sie etwas erstatten.") : ""}
    ${data.mailHeld ? paragraph("An diese Adresse gingen schon mehrere Bestätigungen, deshalb haben wir keine weitere geschickt. Bitte bestätigen Sie den Eingang selbst.") : ""}
    ${detailTable(
      [
        detailRow("Name", h(guestTyped(data.name))),
        detailRow("Kauf", h(guestTyped(data.contract))),
        detailRow("E-Mail", h(data.email)),
        ...vouchers.map((v) => detailRow("Gutschein", h(`${formatCents(v.cents, "de")}, verkauft am ${formatMoment(v.soldAt, "de")}`))),
        detailRow("Eingegangen", h(formatMoment(data.receivedAt, "de")), true),
      ].join("\n"),
    )}
    ${primaryButton(data.adminUrl, one ? "Gutschein ansehen" : "Gutscheine öffnen")}`,
      data.restaurant,
    ),
  };
}
