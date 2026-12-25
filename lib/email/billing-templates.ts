/**
 * Billing mails. German, formal "Sie", sent to the organisation's billing
 * address and its owners. Same layout and building blocks as the other
 * platform mails (templates.ts).
 *
 * Each mail is described as data (`BillingMail`) and rendered by one function,
 * so the texts can be read and changed in one place.
 */
import { escapeHtml } from "@/lib/security";
import {
  LOYALTY_ADDON,
  PLAN_LIST,
  QUOTA_OPEN_MONTHS,
  RESERVATION_PACK,
  VAT_INCLUDED,
  VAT_INCLUDED_SHORT,
  formatEur,
} from "@/lib/billing/plans";
import {
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
  headline,
  layout,
  linkFallback,
  paragraph,
  primaryButton,
} from "./templates";

const h = escapeHtml;

export interface BillingMail {
  subject: string;
  title: string;
  /** Plain text; escaped when rendered. */
  paragraphs: string[];
  /** Label / value rows shown as a small table. */
  facts?: [label: string, value: string][];
  button?: { label: string; url: string };
  /** Smaller closing line under the button. */
  note?: string;
}

function factsTable(facts: [string, string][]): string {
  const rows = facts
    .map(
      ([label, value], i) => `<tr>
  <td style="padding:${i === 0 ? 0 : 10}px 16px 0 0;font-size:14px;color:${TEXT_MUTED};vertical-align:top;white-space:nowrap;">${h(label)}</td>
  <td style="padding:${i === 0 ? 0 : 10}px 0 0;font-size:15px;font-weight:600;color:${TEXT_PRIMARY};vertical-align:top;">${h(value)}</td>
</tr>`,
    )
    .join("\n");
  return `<table cellpadding="0" cellspacing="0" role="presentation" style="margin:28px 0;">
${rows}
</table>`;
}

export function billingMailHtml(mail: BillingMail): string {
  const body = [
    headline(h(mail.title)),
    paragraph("Guten Tag,"),
    ...mail.paragraphs.map(
      (p) =>
        `<p style="margin:12px 0 0;font-size:16px;color:${TEXT_SECONDARY};line-height:1.6;">${h(p)}</p>`,
    ),
    mail.facts && mail.facts.length > 0 ? factsTable(mail.facts) : "",
    mail.button ? primaryButton(mail.button.url, mail.button.label) : "",
    mail.note
      ? `<p style="margin:16px 0 0;font-size:14px;color:${TEXT_MUTED};line-height:1.6;">${h(mail.note)}</p>`
      : "",
    mail.button ? linkFallback(mail.button.url, "de") : "",
  ]
    .filter(Boolean)
    .join("\n");
  return layout(body, "platform", "de");
}

// ─── Texts ──────────────────────────────────────────────────────────

/** Values the texts need. All dates and amounts arrive formatted. */
export interface BillingMailContext {
  /** Organisation name. */
  orgName: string;
  /** Link to the billing page in the admin. */
  billingUrl: string;
  planName?: string;
  /** "8 €" */
  planPrice?: string;
  /** "22.10.2026" */
  date?: string;
  /** A second date, see the individual mail. */
  date2?: string;
  /** "Oktober 2026" */
  month?: string;
  used?: number;
  quota?: number;
  /** Months in a row above the limit right before this one, at most 2. */
  monthsOver?: number;
  /** "November 2026" */
  nextMonth?: string;
  /** In the third month in a row: what is still let through before booking closes. */
  graceLeft?: number;
  /** The next higher plan; its quota is null when it has none. */
  nextPlanName?: string;
  nextPlanPrice?: string;
  nextPlanQuota?: number | null;
  credits?: number;
  /** What the credits buy; reservations when left out. */
  creditUnit?: "reservation" | "sms";
  /** Packs or reservations bought, amounts and the like. */
  amount?: string;
  count?: number;
  oldPlanName?: string;
  restaurantLimit?: number;
  restaurantCount?: number;
  /** Names of restaurants that go offline with a downgrade. */
  restaurantNames?: string[];
  withLoyalty?: boolean;
  /** Stripe-hosted invoice page, when the event carries one. */
  invoiceUrl?: string;
  /** Free text for alert mails. */
  detail?: string;
}

const PLAN_PRICE_LINE = `${PLAN_LIST.map((p) => `${p.name} ${formatEur(p.priceCents)}`).join(", ")} pro Monat, ${VAT_INCLUDED} Monatlich kündbar.`;
const LOYALTY_PRICE = formatEur(LOYALTY_ADDON.priceCents);
/** "einem Paket von 50 zusätzlichen Reservierungen für 10 € inkl. USt." */
const PACK_OFFER = `einem Paket von ${RESERVATION_PACK.size} zusätzlichen Reservierungen für ${formatEur(RESERVATION_PACK.priceCents)} ${VAT_INCLUDED_SHORT}`;
/** Every price in these mails is gross (decision M-024). */
const PER_MONTH = `pro Monat ${VAT_INCLUDED_SHORT}`;

const PAUSE_EXPLAINED =
  "Solange die Online-Reservierung pausiert ist, sehen Ihre Gäste auf der Buchungsseite, im Widget und im WordPress-Plugin einen Hinweis mit Ihrer Telefonnummer. Bestehende Reservierungen bleiben gültig, Ihre Gäste erhalten weiter ihre Erinnerungen, und Sie können sich wie gewohnt anmelden. Es werden keine Daten gelöscht.";

function restaurantsWord(n: number): string {
  return n === 1 ? "1 Restaurant" : `${n} Restaurants`;
}

/** What happens to guests once quota and packs are used up, by how many months in a row it is. */
function beyondQuota(c: BillingMailContext): string {
  if ((c.monthsOver ?? 0) >= QUOTA_OPEN_MONTHS) {
    return `Das Kontingent hat schon in den beiden Monaten davor nicht gereicht. Wir nehmen deshalb noch ${c.graceLeft} Online-${c.graceLeft === 1 ? "Reservierung" : "Reservierungen"} an, danach ist die Online-Reservierung bis zum ${c.date} geschlossen.`;
  }
  const open = "Ihre Gäste können trotzdem weiter online reservieren. Das kostet Sie nichts extra.";
  if (c.monthsOver) {
    return `${open} Das Kontingent hat aber schon im Monat davor nicht gereicht: Gehen jetzt noch mehr Reservierungen ein, schließt die Online-Reservierung im ${c.nextMonth}, sobald das Limit erreicht ist.`;
  }
  return open;
}

/** What the next plan and a pack cost. */
function moreReservations(c: BillingMailContext): string {
  const plan = c.nextPlanName
    ? `Der Tarif ${c.nextPlanName} mit ${
        c.nextPlanQuota == null ? "unbegrenzt vielen" : c.nextPlanQuota
      } Online-Reservierungen kostet ${c.nextPlanPrice} ${PER_MONTH} `
    : "";
  return `${plan}${RESERVATION_PACK.size} zusätzliche Reservierungen kosten einmalig ${formatEur(RESERVATION_PACK.priceCents)} ${VAT_INCLUDED_SHORT} Sie verfallen nicht.`;
}

export const BILLING_MAILS = {
  // ── Trial ──
  trial_ending_4: (c) => ({
    subject: "Ihre Testphase bei platzeo endet in 4 Tagen",
    title: "Ihre Testphase endet in 4 Tagen",
    paragraphs: [
      `die kostenlose Testphase für ${c.orgName} endet am ${c.date} um 23:59 Uhr.`,
      "Wenn Sie bis dahin einen Tarif wählen, läuft alles ohne Unterbrechung weiter. Ohne Tarif wird die Online-Reservierung pausiert. Ihre Daten und alle bestehenden Reservierungen bleiben erhalten.",
    ],
    button: { label: "Tarif wählen", url: c.billingUrl },
    note: PLAN_PRICE_LINE,
  }),
  trial_ending_1: (c) => ({
    subject: "Ihre Testphase bei platzeo endet morgen",
    title: "Ihre Testphase endet morgen",
    paragraphs: [
      `die kostenlose Testphase für ${c.orgName} endet morgen, am ${c.date}, um 23:59 Uhr.`,
      "Ohne Tarif wird die Online-Reservierung danach pausiert: Ihre Gäste sehen dann einen Hinweis mit Ihrer Telefonnummer statt des Buchungsformulars. Ihre Daten und alle bestehenden Reservierungen bleiben erhalten.",
    ],
    button: { label: "Tarif wählen", url: c.billingUrl },
  }),
  trial_ending_0: (c) => ({
    subject: "Ihre Testphase bei platzeo endet heute",
    title: "Ihre Testphase endet heute",
    paragraphs: [
      `die kostenlose Testphase für ${c.orgName} endet heute um 23:59 Uhr.`,
      "Wählen Sie heute einen Tarif, damit Ihre Gäste weiter online reservieren können. Ohne Tarif wird die Online-Reservierung ab morgen pausiert. Ihre Daten bleiben erhalten, und Sie können jederzeit später einen Tarif wählen.",
    ],
    button: { label: "Tarif wählen", url: c.billingUrl },
  }),
  trial_expired: (c) => ({
    subject: "Ihre Testphase ist beendet – Online-Reservierung pausiert",
    title: "Ihre Testphase ist beendet",
    paragraphs: [
      `die Testphase für ${c.orgName} ist am ${c.date} abgelaufen. Die Online-Reservierung ist jetzt pausiert.`,
      PAUSE_EXPLAINED,
      `Telefonische Reservierungen und Walk-ins können Sie noch bis zum ${c.date2} eintragen. Sobald Sie einen Tarif wählen, ist die Online-Reservierung sofort wieder aktiv.`,
    ],
    button: { label: "Tarif wählen", url: c.billingUrl },
  }),

  // ── Subscription ──
  subscription_started: (c) => ({
    subject: `Ihr Abonnement ist aktiv – Tarif ${c.planName}`,
    title: "Ihr Abonnement ist aktiv",
    paragraphs: [
      `vielen Dank. Der Tarif ${c.planName} für ${c.orgName} ist ab sofort aktiv.`,
      "Rechnungen und Zahlungsbelege erhalten Sie von unserem Zahlungsdienstleister Stripe. Sie finden sie jederzeit auf der Abrechnungsseite.",
    ],
    facts: [
      ["Tarif", `${c.planName}, ${c.planPrice} ${PER_MONTH}`],
      ...(c.withLoyalty ? ([["Zusatzmodul", `Treueprogramm, ${LOYALTY_PRICE} ${PER_MONTH}`]] as [string, string][]) : []),
      ...(c.date ? ([["Nächste Abbuchung", c.date]] as [string, string][]) : []),
    ],
    button: { label: "Abrechnung öffnen", url: c.billingUrl },
  }),
  plan_upgraded: (c) => ({
    subject: `Ihr Tarif wurde geändert: ${c.planName}`,
    title: `Sie nutzen jetzt den Tarif ${c.planName}`,
    paragraphs: [
      `der Wechsel von ${c.oldPlanName} zu ${c.planName} für ${c.orgName} gilt ab sofort.`,
      "Für den laufenden Abrechnungszeitraum wurde der Unterschied anteilig berechnet. Die Rechnung dazu finden Sie auf der Abrechnungsseite.",
    ],
    facts: [
      ["Neuer Tarif", `${c.planName}, ${c.planPrice} ${PER_MONTH}`],
      ...(c.date ? ([["Nächste reguläre Abbuchung", c.date]] as [string, string][]) : []),
    ],
    button: { label: "Abrechnung öffnen", url: c.billingUrl },
  }),
  downgrade_scheduled: (c) => ({
    subject: `Tarifwechsel zum ${c.date} vorgemerkt`,
    title: "Ihr Tarifwechsel ist vorgemerkt",
    paragraphs: [
      `ab dem ${c.date} gilt für ${c.orgName} der Tarif ${c.planName} (${c.planPrice} ${PER_MONTH}). Bis dahin bleibt der Tarif ${c.oldPlanName} mit allen Leistungen aktiv.`,
      ...(c.restaurantCount != null && c.restaurantLimit != null && c.restaurantCount > c.restaurantLimit
        ? [
            `Der Tarif ${c.planName} umfasst ${restaurantsWord(c.restaurantLimit)}, Sie haben ${restaurantsWord(c.restaurantCount)}. Auf der Abrechnungsseite können Sie festlegen, welche online bleiben. Ohne Auswahl bleiben die ältesten online. Die übrigen werden pausiert, nicht gelöscht, und sind mit einem höheren Tarif sofort wieder da.`,
          ]
        : []),
      "Sie können den Wechsel bis zu diesem Datum auf der Abrechnungsseite zurücknehmen.",
    ],
    button: { label: "Abrechnung öffnen", url: c.billingUrl },
  }),
  downgrade_applied: (c) => ({
    subject: `Ihr Tarif wurde geändert: ${c.planName}`,
    title: `Sie nutzen jetzt den Tarif ${c.planName}`,
    paragraphs: [
      `der vorgemerkte Wechsel von ${c.oldPlanName} zu ${c.planName} für ${c.orgName} ist seit heute wirksam.`,
      ...(c.restaurantNames && c.restaurantNames.length > 0
        ? [
            `Der Tarif umfasst ${restaurantsWord(c.restaurantLimit ?? 1)}. Die Online-Reservierung ist deshalb pausiert für: ${c.restaurantNames.join(", ")}. Dort sehen Gäste einen Hinweis mit der Telefonnummer. Bestehende Reservierungen und alle Daten bleiben erhalten; mit einem höheren Tarif sind diese Restaurants sofort wieder online.`,
          ]
        : []),
    ],
    facts: [["Tarif", `${c.planName}, ${c.planPrice} ${PER_MONTH}`]],
    button: { label: "Abrechnung öffnen", url: c.billingUrl },
  }),
  cancellation_scheduled: (c) => ({
    subject: `Kündigung bestätigt – Ihr Abonnement endet am ${c.date}`,
    title: "Ihre Kündigung ist bestätigt",
    paragraphs: [
      `das Abonnement für ${c.orgName} endet am ${c.date}. Bis dahin können Sie platzeo wie gewohnt nutzen.`,
      "Danach wird die Online-Reservierung pausiert. Bestehende Reservierungen bleiben gültig, Ihre Daten und ein vorhandenes Guthaben an Reservierungen bleiben erhalten.",
      "Wenn Sie es sich anders überlegen, können Sie die Kündigung bis zum Enddatum auf der Abrechnungsseite zurücknehmen und auch später jederzeit wieder einen Tarif wählen.",
    ],
    button: { label: "Abrechnung öffnen", url: c.billingUrl },
  }),
  subscription_ended: (c) => ({
    subject: "Ihr Abonnement ist beendet – Online-Reservierung pausiert",
    title: "Ihr Abonnement ist beendet",
    paragraphs: [
      `das Abonnement für ${c.orgName} ist beendet. Die Online-Reservierung ist jetzt pausiert.`,
      PAUSE_EXPLAINED,
      `Telefonische Reservierungen und Walk-ins können Sie noch bis zum ${c.date2} eintragen. Mit einem neuen Tarif ist alles sofort wieder aktiv; ein vorhandenes Guthaben an Reservierungen bleibt bestehen.`,
    ],
    button: { label: "Tarif wählen", url: c.billingUrl },
  }),

  // ── Usage ──
  quota_80: (c) => ({
    subject: `80 % Ihrer Online-Reservierungen für ${c.month} sind verbraucht`,
    title: "80 % Ihres Monatskontingents sind verbraucht",
    paragraphs: [
      `im ${c.month} sind bei ${c.orgName} bisher ${c.used} von ${c.quota} Online-Reservierungen eingegangen.`,
      c.credits && c.credits > 0
        ? `Ist das Kontingent aufgebraucht, werden weitere Reservierungen von Ihrem Guthaben abgezogen (${c.credits} Reservierungen).`
        : (c.monthsOver ?? 0) >= QUOTA_OPEN_MONTHS
          ? `Das Kontingent hat schon in den beiden Monaten davor nicht gereicht. Ist es wieder aufgebraucht, nehmen wir noch ${c.graceLeft} Reservierungen an, danach ist die Online-Reservierung bis zum ${c.date} geschlossen. Mit ${PACK_OFFER} oder einem höheren Tarif vermeiden Sie das.`
          : "Ist das Kontingent aufgebraucht, können Ihre Gäste trotzdem weiter online reservieren.",
      "Telefonische Reservierungen und Walk-ins, die Ihr Team einträgt, zählen nicht mit.",
    ],
    facts: [
      ["Verbraucht", `${c.used} von ${c.quota}`],
      ["Neues Kontingent ab", c.date ?? ""],
    ],
    button: { label: "Abrechnung öffnen", url: c.billingUrl },
  }),
  quota_100: (c) => ({
    subject: `Ihr Monatskontingent für ${c.month} ist aufgebraucht`,
    title: "Ihr Monatskontingent ist aufgebraucht",
    paragraphs: [
      `im ${c.month} sind bei ${c.orgName} alle ${c.quota} Online-Reservierungen des Tarifs ${c.planName} verbraucht.`,
      c.credits && c.credits > 0
        ? `Ihre Gäste können weiter online reservieren: Jede weitere Reservierung wird von Ihrem Guthaben abgezogen. Aktuell sind es noch ${c.credits} Reservierungen.`
        : beyondQuota(c),
      moreReservations(c),
    ],
    button: { label: "Paket kaufen oder Tarif ändern", url: c.billingUrl },
  }),
  quota_packs_empty: (c) => ({
    subject: "Ihr Guthaben an Reservierungen ist aufgebraucht",
    title: "Kontingent und Guthaben sind aufgebraucht",
    paragraphs: [
      `bei ${c.orgName} sind für ${c.month} das Monatskontingent von ${c.quota} Online-Reservierungen und Ihr Guthaben aufgebraucht.`,
      beyondQuota(c),
      moreReservations(c),
    ],
    button: { label: "Paket kaufen oder Tarif ändern", url: c.billingUrl },
  }),
  quota_stopped: (c) => ({
    subject: `Online-Reservierung geschlossen bis ${c.date}: Kontingent aufgebraucht`,
    title: "Die Online-Reservierung ist geschlossen",
    paragraphs: [
      `bei ${c.orgName} hat das Monatskontingent zwei Monate in Folge nicht gereicht, und auch für ${c.month} ist es aufgebraucht. Die Online-Reservierung ist deshalb jetzt geschlossen. Gäste sehen auf der Buchungsseite einen Hinweis mit Ihrer Telefonnummer.`,
      `Mit einem höheren Tarif oder einem Paket ist sie sofort wieder offen, sonst am ${c.date}, wenn der neue Monat beginnt.`,
      moreReservations(c),
      "Bestehende Reservierungen sind nicht betroffen. Ihr Team kann telefonische Reservierungen und Walk-ins weiter eintragen.",
    ],
    button: { label: "Paket kaufen oder Tarif ändern", url: c.billingUrl },
  }),
  sms_limit: (c) => ({
    subject: `Ungewöhnlich viele SMS bei ${c.restaurantNames?.[0]}`,
    title: "Heute gehen keine weiteren SMS hinaus",
    paragraphs: [
      `${c.restaurantNames?.[0]} hat heute ${c.count} SMS verschickt. Das ist mehr, als bei Ihrer Platzzahl zu erwarten ist. Damit niemand mit falschen Reservierungen Ihr Guthaben aufbraucht, gehen bis morgen nur noch E-Mails hinaus.`,
      "Bitte sehen Sie sich die Reservierungen von heute an. Wenn alles stimmt, schreiben Sie uns an support@platzeo.de.",
    ],
  }),
  sms_empty: (c) => ({
    subject: "Ihr SMS-Guthaben ist aufgebraucht",
    title: "Ihr SMS-Guthaben ist aufgebraucht",
    paragraphs: [
      `${c.orgName} hat kein SMS-Guthaben mehr. Ihre Gäste erhalten die E-Mails wie immer, aber keine SMS. Wer nur eine Telefonnummer angegeben hat, erhält keine Nachricht.`,
    ],
    button: { label: "SMS nachkaufen", url: `${c.billingUrl}#sms` },
  }),
  pack_purchased: (c) => c.creditUnit === "sms" ? ({
    subject: `${c.count} SMS gutgeschrieben`,
    title: "Ihr SMS-Guthaben wurde aufgeladen",
    paragraphs: [`vielen Dank für Ihren Kauf. ${c.count} SMS wurden ${c.orgName} gutgeschrieben. Das Guthaben verfällt nicht.`],
    facts: [["Guthaben", `${c.credits} SMS`]],
    button: { label: "Abrechnung öffnen", url: c.billingUrl },
  }) : ({
    subject: `${c.count} zusätzliche Reservierungen gutgeschrieben`,
    title: "Ihr Guthaben wurde aufgeladen",
    paragraphs: [
      `vielen Dank für Ihren Kauf. ${c.count} zusätzliche Online-Reservierungen wurden ${c.orgName} gutgeschrieben.`,
      "Das Guthaben wird erst genutzt, wenn das Monatskontingent Ihres Tarifs aufgebraucht ist. Es verfällt nicht und bleibt auch bei einem Tarifwechsel erhalten.",
    ],
    facts: [["Guthaben", `${c.credits} Reservierungen`]],
    button: { label: "Abrechnung öffnen", url: c.billingUrl },
  }),
  dispute_won: (c) => ({
    subject: c.creditUnit === "sms" ? "SMS wieder gutgeschrieben" : "Reservierungen wieder gutgeschrieben",
    title: "Ihr Guthaben wurde wieder aufgeladen",
    paragraphs: [
      `die Anfechtung Ihrer Zahlung ist abgeschlossen und die Zahlung bleibt bestehen, deshalb haben wir ${c.orgName} ${c.creditUnit === "sms" ? `${c.count} SMS` : c.count === 1 ? "eine Reservierung" : `${c.count} Reservierungen`} wieder gutgeschrieben.`,
    ],
    facts: [["Guthaben", `${c.credits} ${c.creditUnit === "sms" ? "SMS" : "Reservierungen"}`]],
    button: { label: "Abrechnung öffnen", url: c.billingUrl },
  }),

  // ── Payment ──
  payment_failed: (c) => ({
    subject: "Zahlung fehlgeschlagen – bitte Zahlungsmittel prüfen",
    title: "Ihre Zahlung ist fehlgeschlagen",
    paragraphs: [
      `die Abbuchung für das Abonnement von ${c.orgName} konnte nicht durchgeführt werden.`,
      `Sie können platzeo vorerst ohne Einschränkung weiter nutzen. Bitte prüfen Sie Ihr Zahlungsmittel bis zum ${c.date}. Wenn die Zahlung bis dahin nicht eingeht, wird die Online-Reservierung an diesem Tag pausiert.`,
      "Auf der Abrechnungsseite können Sie das Zahlungsmittel ändern und die offene Rechnung begleichen.",
    ],
    button: { label: "Zahlungsmittel prüfen", url: c.billingUrl },
  }),
  payment_reminder: (c) => ({
    subject: `Zahlung offen – Online-Reservierung pausiert am ${c.date}`,
    title: "Ihre Zahlung ist noch offen",
    paragraphs: [
      `die Abbuchung für das Abonnement von ${c.orgName} ist weiterhin nicht eingegangen.`,
      `Wenn die Zahlung bis zum ${c.date} nicht eingeht, wird die Online-Reservierung an diesem Tag pausiert. Ihre Gäste sehen dann einen Hinweis mit Ihrer Telefonnummer. Bestehende Reservierungen und Ihre Daten bleiben in jedem Fall erhalten.`,
      "Auf der Abrechnungsseite können Sie das Zahlungsmittel ändern und die offene Rechnung begleichen.",
    ],
    button: { label: "Zahlungsmittel prüfen", url: c.billingUrl },
  }),
  payment_paused: (c) => ({
    subject: "Online-Reservierung pausiert – Zahlung offen",
    title: "Die Online-Reservierung ist pausiert",
    paragraphs: [
      `die Zahlung für das Abonnement von ${c.orgName} ist seit 14 Tagen offen. Die Online-Reservierung ist deshalb jetzt pausiert.`,
      PAUSE_EXPLAINED,
      `Telefonische Reservierungen und Walk-ins können Sie noch bis zum ${c.date2} eintragen. Sobald die Zahlung eingeht, ist alles sofort wieder aktiv.`,
    ],
    button: { label: "Zahlung nachholen", url: c.billingUrl },
  }),
  payment_action_required: (c) => ({
    subject: "Bitte bestätigen Sie Ihre Zahlung",
    title: "Ihre Zahlung muss bestätigt werden",
    paragraphs: [
      `Ihre Bank verlangt für die Abbuchung des Abonnements von ${c.orgName} eine Bestätigung (zum Beispiel per 3-D Secure).`,
      "Bitte öffnen Sie die Rechnung und bestätigen Sie die Zahlung. Ohne Bestätigung gilt die Zahlung als fehlgeschlagen.",
    ],
    button: { label: "Zahlung bestätigen", url: c.invoiceUrl || c.billingUrl },
  }),
  payment_recovered: (c) => ({
    subject: "Zahlung eingegangen – alles wieder aktiv",
    title: "Ihre Zahlung ist eingegangen",
    paragraphs: [
      `vielen Dank. Die offene Zahlung für ${c.orgName} ist eingegangen, das Abonnement ist wieder ohne Einschränkung aktiv.`,
      "Falls die Online-Reservierung pausiert war, können Ihre Gäste ab sofort wieder online reservieren.",
    ],
    button: { label: "Abrechnung öffnen", url: c.billingUrl },
  }),

  // ── Loyalty add-on ──
  addon_activated: (c) => ({
    subject: "Treueprogramm aktiviert",
    title: "Das Treueprogramm ist aktiv",
    paragraphs: [
      `das Zusatzmodul Treueprogramm ist für ${c.orgName} gebucht (${LOYALTY_PRICE} ${PER_MONTH}, zusätzlich zu Ihrem Tarif).`,
      "Sie können jetzt Treuekarten ausgeben, Stempel oder Punkte vergeben und Belohnungen einlösen. Karten und Guthaben aus einer früheren Nutzung sind wieder da.",
    ],
    button: { label: "Abrechnung öffnen", url: c.billingUrl },
  }),
  addon_ending: (c) => ({
    subject: `Treueprogramm endet am ${c.date}`,
    title: "Das Treueprogramm ist gekündigt",
    paragraphs: [
      `das Zusatzmodul Treueprogramm für ${c.orgName} endet am ${c.date}. Bis dahin funktioniert alles wie gewohnt.`,
      "Danach wird das Programm eingefroren: keine neuen Karten, keine neuen Stempel oder Punkte. Bestehende Karten und Wallet-Pässe Ihrer Gäste bleiben sichtbar, und bereits verdiente Belohnungen können noch 90 Tage eingelöst werden. Es wird nichts gelöscht.",
    ],
    button: { label: "Abrechnung öffnen", url: c.billingUrl },
  }),
  addon_ended: (c) => ({
    subject: "Treueprogramm beendet",
    title: "Das Treueprogramm ist eingefroren",
    paragraphs: [
      `das Zusatzmodul Treueprogramm für ${c.orgName} ist beendet. Neue Karten, Stempel und Punkte sind nicht mehr möglich.`,
      `Bestehende Karten und Wallet-Pässe bleiben sichtbar. Bereits verdiente Belohnungen können Ihre Gäste noch bis zum ${c.date} einlösen. Wenn Sie das Modul wieder buchen, ist alles unverändert wieder da.`,
    ],
    button: { label: "Abrechnung öffnen", url: c.billingUrl },
  }),

  // ── Alerts for the platform team ──
  guest_payments_stopped: (c) => ({
    subject: "Gäste können gerade keine Karte hinterlegen und nichts anzahlen",
    title: "Ihr Stripe-Konto nimmt keine Zahlungen an",
    paragraphs: [
      c.detail ?? "",
      "Reservierungen gehen weiter ein, bis dahin aber ohne hinterlegte Karte und ohne Anzahlung. In der Reservierung steht, dass sie fehlt.",
    ].filter(Boolean),
    button: { label: "Stripe-Konto ansehen", url: c.billingUrl },
  }),
  alert_webhook_failed: (c) => ({
    subject: "platzeo: Stripe-Webhook konnte nicht verarbeitet werden",
    title: "Ein Stripe-Ereignis ist fehlgeschlagen",
    paragraphs: [
      "ein Stripe-Ereignis konnte nicht verarbeitet werden. Es steht mit Fehlertext in der Tabelle stripe_events (status = failed) und kann nach der Korrektur erneut zugestellt werden.",
      c.detail ?? "",
    ].filter(Boolean),
  }),
  alert_duplicate_subscription: (c) => ({
    subject: "platzeo: zweites Stripe-Abonnement für eine Organisation",
    title: "Zweites Abonnement erkannt",
    paragraphs: [
      `für ${c.orgName} ist in Stripe ein zweites aktives Abonnement entstanden. Es wurde nicht übernommen; der gespeicherte Stand gilt weiter. Bitte in Stripe prüfen, das überzählige Abonnement kündigen und den Betrag erstatten.`,
      c.detail ?? "",
    ].filter(Boolean),
  }),
  alert_dispute: (c) => ({
    subject: "platzeo: Zahlung angefochten (Dispute)",
    title: "Eine Zahlung wurde angefochten",
    paragraphs: [
      `für ${c.orgName} wurde in Stripe eine Zahlung angefochten. Bitte in Stripe prüfen und beantworten.`,
      c.detail ?? "",
    ].filter(Boolean),
  }),
} satisfies Record<string, (c: BillingMailContext) => BillingMail>;

export type BillingMailKind = keyof typeof BILLING_MAILS;

export const BILLING_MAIL_KINDS = Object.keys(BILLING_MAILS) as BillingMailKind[];

export function buildBillingMail(kind: BillingMailKind, ctx: BillingMailContext): BillingMail {
  return BILLING_MAILS[kind](ctx);
}
