/**
 * The file a restaurant hands to a guest who asks what is stored about them
 * (GET /api/admin/guests/[id]/export): everything of one person, as JSON or
 * as CSV.
 *
 * Pure: no database, no clock. The route collects the rows (export-data.ts)
 * and this module words them. Field names and values are German, because the
 * reader is the guest or the owner, not a program of ours.
 */
import { DEFAULT_TIMEZONE, zonedParts } from "@/lib/dates";
import { displayEmail } from "@/lib/guest-placeholder";

export type GuestExport = {
  exportedAt: Date;
  restaurantName: string;
  guest: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string | null;
    notes: string | null;
    vip: boolean;
    allergies: string | null;
    marketingConsent: boolean;
    /** When the newsletter consent was given and to which sentence (0069); null for older consents. */
    marketingConsentAt: Date | null;
    marketingConsentText: string | null;
    /** Name and address went to this newsletter service, which asked the guest to confirm. */
    newsletterAsked?: { at: Date; service: string } | null;
    noShowCount: number;
    hasAccount: boolean;
    createdAt: Date;
    updatedAt: Date;
  };
  reservations: Array<{
    date: string;
    time: string;
    partySize: number;
    durationMinutes: number;
    status: string;
    tables: string[];
    occasion: string | null;
    notes: string | null;
    customFields: Array<{ label: string; value: string }>;
    source: string;
    /** The number given with this reservation, which texts go to. */
    phone: string | null;
    createdAt: Date;
  }>;
  loyaltyCards: Array<{
    cardNumber: string;
    status: string;
    mode: string;
    rewardTitle: string;
    stampCount: number;
    pointsBalance: number;
    redeemedCount: number;
    issuedAt: Date;
    lastUsedAt: Date | null;
    expiresAt: Date | null;
    /** When the guest agreed to the card and to which sentence (0069); null for older cards. */
    consentAt: Date | null;
    consentText: string | null;
    adminNotes: string | null;
    transactions: Array<{ createdAt: Date; type: string; delta: number; note: string | null }>;
  }>;
  eventSignups: Array<{
    eventTitle: string;
    startsAt: Date;
    firstName: string;
    lastName: string;
    email: string;
    phone: string | null;
    partySize: number;
    status: string;
    notes: string | null;
    createdAt: Date;
  }>;
  resourceBookings: Array<{
    resourceName: string;
    startsAt: Date;
    endsAt: Date;
    partySize: number;
    status: string;
    priceCents: number;
    notes: string | null;
    source: string;
    createdAt: Date;
  }>;
  /** Bought by this guest. */
  vouchers: Array<{ value: number; soldAt: Date; validUntil: string; recipientName: string; message: string; deliverTo: string | null }>;
  /** Declared on "Vertrag widerrufen". */
  withdrawals: Array<{ name: string; contract: string; email: string | null; receivedAt: Date }>;
  /** Changes the guest asked for on the manage page. `reservationDate` and `reservationTime`: of the reservation as it is now. */
  changeRequests: Array<{
    reservationDate: string;
    reservationTime: string;
    date: string;
    time: string;
    partySize: number;
    status: string;
    createdAt: Date;
    answeredAt: Date | null;
  }>;
  waitlist: Array<{
    date: string;
    timeFrom: string;
    timeTo: string;
    partySize: number;
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    status: string;
    createdAt: Date;
  }>;
  series: Array<{
    intervalWeeks: number;
    startDate: string;
    until: string | null;
    time: string;
    partySize: number;
    tables: string[];
    occasion: string | null;
    notes: string | null;
    phone: string | null;
    createdAt: Date;
  }>;
  /** Cards on file, deposits, tickets and vouchers, in cents. The card itself is at Stripe. */
  payments: Array<{
    kind: string;
    subject: string;
    /** The event or the activity; null for a table, or when it is deleted. */
    title: string | null;
    visit: Date | null;
    status: string;
    amount: number;
    paid: number;
    refunded: number;
    /** What the guest agreed to, and when. */
    termsAcceptedAt: Date | null;
    termsText: string | null;
    createdAt: Date;
  }>;
};

/** What hangs on a person apart from their guest record, which not everybody has. */
export type GuestRecords = Omit<GuestExport, "guest">;

export type ExportFormat = "json" | "csv";

// ── Wording ───────────────────────────────────────────────────────

const RESERVATION_STATUS: Record<string, string> = {
  pending: "Anfrage",
  confirmed: "Bestätigt",
  seated: "Am Tisch",
  completed: "Abgeschlossen",
  cancelled: "Storniert",
  no_show: "Nicht erschienen",
};

const SOURCE: Record<string, string> = {
  online: "Online",
  phone: "Telefon",
  walkin: "Walk-in",
  google: "Google",
  directory: "Verzeichnis",
  api: "API",
};

const CARD_STATUS: Record<string, string> = {
  active: "Aktiv",
  blocked: "Gesperrt",
  expired: "Abgelaufen",
};

const TRANSACTION_TYPE: Record<string, string> = {
  earn: "Gutschrift",
  redeem: "Einlösung",
  adjust: "Korrektur",
  expire: "Verfall",
};

const SIGNUP_STATUS: Record<string, string> = {
  pending: "Offen",
  confirmed: "Bestätigt",
  cancelled: "Storniert",
};

const CHANGE_STATUS: Record<string, string> = {
  open: "Offen",
  accepted: "Angenommen",
  declined: "Abgelehnt",
  withdrawn: "Zurückgenommen",
  outdated: "Abgelaufen",
};

const WAITLIST_STATUS: Record<string, string> = {
  waiting: "Wartet",
  offered: "Tisch angeboten",
  booked: "Reserviert",
};

const PAYMENT_KIND: Record<string, string> = {
  card: "Hinterlegte Karte",
  deposit: "Anzahlung",
  ticket: "Ticket",
};

const PAYMENT_SUBJECT: Record<string, string> = {
  reservation: "Reservierung",
  signup: "Veranstaltung",
  activity: "Aktivität",
  voucher: "Gutschein",
};

const PAYMENT_STATUS: Record<string, string> = {
  open: "Offen",
  secured: "Karte hinterlegt",
  paid: "Bezahlt",
  expired: "Abgelaufen",
  cancelled: "Abgebrochen",
  released: "Karte gelöscht",
  skipped: "Ohne Zahlung angenommen",
};

/** The number given with one booking, in every export under the same name. */
export const BOOKING_PHONE = "Telefon der Reservierung";

const word = (map: Record<string, string>, key: string) => map[key] ?? key;
const yesNo = (value: boolean) => (value ? "Ja" : "Nein");
const pad = (n: number) => String(n).padStart(2, "0");

/** "2026-10-08" → "08.10.2026" */
export function germanDay(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : date;
}

/** "19:00:00" → "19:00" */
function shortTime(time: string): string {
  return time.slice(0, 5);
}

/** An instant as the restaurant's wall clock: "08.10.2026 19:00". */
export function germanDateTime(value: Date | null, tz: string = DEFAULT_TIMEZONE): string {
  if (!value) return "";
  const p = zonedParts(value, tz);
  return `${pad(p.day)}.${pad(p.month)}.${p.year} ${pad(p.hour)}:${pad(p.minute)}`;
}

function euros(cents: number): string {
  return (cents / 100).toFixed(2).replace(".", ",");
}

// ── JSON ──────────────────────────────────────────────────────────

const iso = (value: Date | null) => (value ? value.toISOString() : null);

/** The export as a plain object with German keys; instants as ISO strings. */
export function exportAsObject(data: GuestExport) {
  const g = data.guest;
  const { exportiertAm, restaurant, ...records } = recordsAsObject(data);
  return {
    exportiertAm,
    restaurant,
    gast: {
      vorname: g.firstName,
      nachname: g.lastName,
      email: displayEmail(g.email),
      telefon: g.phone ?? "",
      notizen: g.notes ?? "",
      vip: g.vip,
      allergien: g.allergies ?? "",
      newsletter: g.marketingConsent,
      newsletterZugestimmtAm: iso(g.marketingConsentAt),
      newsletterZustimmungstext: g.marketingConsentText ?? "",
      newsletterDienst: g.newsletterAsked?.service ?? "",
      newsletterBestaetigungAngefragtAm: iso(g.newsletterAsked?.at ?? null),
      noShows: g.noShowCount,
      gastkonto: g.hasAccount,
      angelegtAm: iso(g.createdAt),
      geaendertAm: iso(g.updatedAt),
    },
    ...records,
  };
}

/** The same without the guest record. */
export function recordsAsObject(data: GuestRecords) {
  return {
    exportiertAm: iso(data.exportedAt),
    restaurant: data.restaurantName,
    reservierungen: data.reservations.map((r) => ({
      datum: r.date,
      uhrzeit: shortTime(r.time),
      personen: r.partySize,
      dauerMinuten: r.durationMinutes,
      status: word(RESERVATION_STATUS, r.status),
      tisch: r.tables.join(" + "),
      anlass: r.occasion ?? "",
      notizen: r.notes ?? "",
      zusatzangaben: r.customFields.map((f) => ({ frage: f.label, antwort: f.value })),
      telefonDerReservierung: r.phone ?? "",
      kanal: word(SOURCE, r.source),
      angelegtAm: iso(r.createdAt),
    })),
    treuekarten: data.loyaltyCards.map((c) => ({
      kartennummer: c.cardNumber,
      status: word(CARD_STATUS, c.status),
      praemie: c.rewardTitle,
      stempel: c.stampCount,
      punkte: c.pointsBalance,
      eingeloest: c.redeemedCount,
      ausgestelltAm: iso(c.issuedAt),
      zuletztGenutztAm: iso(c.lastUsedAt),
      gueltigBis: iso(c.expiresAt),
      zugestimmtAm: iso(c.consentAt),
      zustimmungstext: c.consentText ?? "",
      interneNotiz: c.adminNotes ?? "",
      buchungen: c.transactions.map((t) => ({
        zeitpunkt: iso(t.createdAt),
        art: word(TRANSACTION_TYPE, t.type),
        wert: t.delta,
        notiz: t.note ?? "",
      })),
    })),
    veranstaltungen: data.eventSignups.map((s) => ({
      veranstaltung: s.eventTitle,
      beginn: iso(s.startsAt),
      vorname: s.firstName,
      nachname: s.lastName,
      email: displayEmail(s.email),
      telefon: s.phone ?? "",
      personen: s.partySize,
      status: word(SIGNUP_STATUS, s.status),
      notizen: s.notes ?? "",
      angemeldetAm: iso(s.createdAt),
    })),
    aktivitaeten: data.resourceBookings.map((b) => ({
      aktivitaet: b.resourceName,
      beginn: iso(b.startsAt),
      ende: iso(b.endsAt),
      personen: b.partySize,
      status: word(RESERVATION_STATUS, b.status),
      preisEuro: b.priceCents / 100,
      notizen: b.notes ?? "",
      kanal: word(SOURCE, b.source),
      gebuchtAm: iso(b.createdAt),
    })),
    gutscheine: data.vouchers.map((v) => ({
      wertEuro: v.value / 100,
      gekauftAm: iso(v.soldAt),
      gueltigBis: v.validUntil,
      fuer: v.recipientName,
      widmung: v.message,
      gesendetAn: v.deliverTo ?? "",
    })),
    widerrufe: data.withdrawals.map((w) => ({
      name: w.name,
      vertrag: w.contract,
      email: w.email ?? "",
      eingegangenAm: iso(w.receivedAt),
    })),
    aenderungswuensche: data.changeRequests.map((c) => ({
      reservierungAm: c.reservationDate,
      reservierungUm: shortTime(c.reservationTime),
      datum: c.date,
      uhrzeit: shortTime(c.time),
      personen: c.partySize,
      status: word(CHANGE_STATUS, c.status),
      gewuenschtAm: iso(c.createdAt),
      beantwortetAm: iso(c.answeredAt),
    })),
    warteliste: data.waitlist.map((w) => ({
      datum: w.date,
      von: shortTime(w.timeFrom),
      bis: shortTime(w.timeTo),
      personen: w.partySize,
      vorname: w.firstName,
      nachname: w.lastName,
      email: displayEmail(w.email),
      telefon: w.phone,
      status: word(WAITLIST_STATUS, w.status),
      eingetragenAm: iso(w.createdAt),
    })),
    regelmaessigeReservierungen: data.series.map((s) => ({
      alleWochen: s.intervalWeeks,
      ab: s.startDate,
      bis: s.until,
      uhrzeit: shortTime(s.time),
      personen: s.partySize,
      tisch: s.tables.join(" + "),
      anlass: s.occasion ?? "",
      notizen: s.notes ?? "",
      telefon: s.phone ?? "",
      angelegtAm: iso(s.createdAt),
    })),
    zahlungen: data.payments.map((p) => ({
      art: word(PAYMENT_KIND, p.kind),
      wofuer: p.title ?? word(PAYMENT_SUBJECT, p.subject),
      termin: iso(p.visit),
      status: word(PAYMENT_STATUS, p.status),
      betragEuro: p.amount / 100,
      bezahltEuro: p.paid / 100,
      erstattetEuro: p.refunded / 100,
      zugestimmtAm: iso(p.termsAcceptedAt),
      bedingungen: p.termsText ?? "",
      angelegtAm: iso(p.createdAt),
    })),
  };
}

export function exportAsJson(data: GuestExport): string {
  return `${JSON.stringify(exportAsObject(data), null, 2)}\n`;
}

// ── CSV ───────────────────────────────────────────────────────────

type Cell = string | number | null | undefined;

/**
 * One CSV field for Excel with German settings: semicolons between fields,
 * quotes around anything that holds a semicolon, a quote or a line break.
 *
 * Names and notes come from the booking page, so a field must never be read
 * as a formula: a value that starts with `=`, `@`, `+` or `-` gets a leading
 * apostrophe. Phone numbers and plain numbers keep their sign.
 */
export function csvCell(value: Cell): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (/^[=@\t\r]/.test(text) || (/^[+-]/.test(text) && !/^[+-]?[\d\s()/.,-]*$/.test(text))) {
    text = `'${text}`;
  }
  return /[;"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const row = (cells: Cell[]) => cells.map(csvCell).join(";");

function section(title: string, header: string[], rows: Cell[][]): string[] {
  if (rows.length === 0) return [title, "Keine Einträge", ""];
  return [title, row(header), ...rows.map(row), ""];
}

/**
 * One file with a section per kind of record. UTF-8 with a byte order mark
 * and CRLF line ends, which is what Excel opens without asking.
 */
export function exportAsCsv(data: GuestExport, tz: string = DEFAULT_TIMEZONE): string {
  const g = data.guest;
  const when = (value: Date | null) => germanDateTime(value, tz);
  const lines: string[] = [
    row(["Gespeicherte Daten", `${g.firstName} ${g.lastName}`.trim()]),
    row(["Restaurant", data.restaurantName]),
    row(["Exportiert am", when(data.exportedAt)]),
    "",
    ...section(
      "Gast",
      ["Vorname", "Nachname", "E-Mail", "Telefon", "Notizen", "VIP", "Allergien", "Newsletter", "Newsletter zugestimmt am", "Newsletter-Zustimmungstext", "Newsletter-Dienst", "Bestätigung angefragt am", "No-Shows", "Gastkonto", "Angelegt am", "Geändert am"],
      [[
        g.firstName,
        g.lastName,
        displayEmail(g.email),
        g.phone ?? "",
        g.notes ?? "",
        yesNo(g.vip),
        g.allergies ?? "",
        yesNo(g.marketingConsent),
        when(g.marketingConsentAt),
        g.marketingConsentText ?? "",
        g.newsletterAsked?.service ?? "",
        when(g.newsletterAsked?.at ?? null),
        g.noShowCount,
        yesNo(g.hasAccount),
        when(g.createdAt),
        when(g.updatedAt),
      ]],
    ),
    ...section(
      "Reservierungen",
      ["Datum", "Uhrzeit", "Personen", "Dauer (Minuten)", "Status", "Tisch", BOOKING_PHONE, "Anlass", "Notizen", "Zusatzangaben", "Kanal", "Angelegt am"],
      data.reservations.map((r) => [
        germanDay(r.date),
        shortTime(r.time),
        r.partySize,
        r.durationMinutes,
        word(RESERVATION_STATUS, r.status),
        r.tables.join(" + "),
        r.phone ?? "",
        r.occasion ?? "",
        r.notes ?? "",
        r.customFields.map((f) => `${f.label}: ${f.value}`).join(" | "),
        word(SOURCE, r.source),
        when(r.createdAt),
      ]),
    ),
    ...section(
      "Treuekarten",
      ["Kartennummer", "Status", "Belohnung", "Stempel", "Punkte", "Eingelöst", "Ausgestellt am", "Zuletzt genutzt am", "Gültig bis", "Zugestimmt am", "Zustimmungstext", "Interne Notiz"],
      data.loyaltyCards.map((c) => [
        c.cardNumber,
        word(CARD_STATUS, c.status),
        c.rewardTitle,
        c.stampCount,
        c.pointsBalance,
        c.redeemedCount,
        when(c.issuedAt),
        when(c.lastUsedAt),
        when(c.expiresAt),
        when(c.consentAt),
        c.consentText ?? "",
        c.adminNotes ?? "",
      ]),
    ),
    ...section(
      "Buchungen auf Treuekarten",
      ["Kartennummer", "Zeitpunkt", "Art", "Wert", "Notiz"],
      data.loyaltyCards.flatMap((c) =>
        c.transactions.map((t) => [c.cardNumber, when(t.createdAt), word(TRANSACTION_TYPE, t.type), t.delta, t.note ?? ""]),
      ),
    ),
    ...section(
      "Anmeldungen zu Veranstaltungen",
      ["Veranstaltung", "Beginn", "Vorname", "Nachname", "E-Mail", "Telefon", "Personen", "Status", "Notizen", "Angemeldet am"],
      data.eventSignups.map((s) => [
        s.eventTitle,
        when(s.startsAt),
        s.firstName,
        s.lastName,
        displayEmail(s.email),
        s.phone ?? "",
        s.partySize,
        word(SIGNUP_STATUS, s.status),
        s.notes ?? "",
        when(s.createdAt),
      ]),
    ),
    ...section(
      "Buchungen von Aktivitäten",
      ["Aktivität", "Beginn", "Ende", "Personen", "Status", "Preis (Euro)", "Notizen", "Kanal", "Gebucht am"],
      data.resourceBookings.map((b) => [
        b.resourceName,
        when(b.startsAt),
        when(b.endsAt),
        b.partySize,
        word(RESERVATION_STATUS, b.status),
        euros(b.priceCents),
        b.notes ?? "",
        word(SOURCE, b.source),
        when(b.createdAt),
      ]),
    ),
    ...section(
      "Gutscheine",
      ["Wert (Euro)", "Gekauft am", "Gültig bis", "Für", "Widmung", "Gesendet an"],
      data.vouchers.map((v) => [euros(v.value), when(v.soldAt), germanDay(v.validUntil), v.recipientName, v.message, v.deliverTo ?? ""]),
    ),
    ...section(
      "Widerrufe",
      ["Name", "Vertrag", "E-Mail", "Eingegangen am"],
      data.withdrawals.map((w) => [w.name, w.contract, w.email ?? "", when(w.receivedAt)]),
    ),
    ...section(
      "Gewünschte Änderungen",
      ["Reservierung am", "Reservierung um", "Neues Datum", "Neue Uhrzeit", "Personen", "Status", "Gewünscht am", "Beantwortet am"],
      data.changeRequests.map((c) => [
        germanDay(c.reservationDate),
        shortTime(c.reservationTime),
        germanDay(c.date),
        shortTime(c.time),
        c.partySize,
        word(CHANGE_STATUS, c.status),
        when(c.createdAt),
        when(c.answeredAt),
      ]),
    ),
    ...section(
      "Warteliste",
      ["Datum", "Von", "Bis", "Personen", "Vorname", "Nachname", "E-Mail", "Telefon", "Status", "Eingetragen am"],
      data.waitlist.map((w) => [
        germanDay(w.date),
        shortTime(w.timeFrom),
        shortTime(w.timeTo),
        w.partySize,
        w.firstName,
        w.lastName,
        displayEmail(w.email),
        w.phone,
        word(WAITLIST_STATUS, w.status),
        when(w.createdAt),
      ]),
    ),
    ...section(
      "Regelmäßige Reservierungen",
      ["Alle Wochen", "Ab", "Bis", "Uhrzeit", "Personen", "Tisch", "Anlass", "Notizen", "Telefon", "Angelegt am"],
      data.series.map((s) => [
        s.intervalWeeks,
        germanDay(s.startDate),
        s.until ? germanDay(s.until) : "",
        shortTime(s.time),
        s.partySize,
        s.tables.join(" + "),
        s.occasion ?? "",
        s.notes ?? "",
        s.phone ?? "",
        when(s.createdAt),
      ]),
    ),
    ...section(
      "Zahlungen",
      ["Art", "Wofür", "Termin", "Status", "Betrag (Euro)", "Bezahlt (Euro)", "Erstattet (Euro)", "Zugestimmt am", "Bedingungen", "Angelegt am"],
      data.payments.map((p) => [
        word(PAYMENT_KIND, p.kind),
        p.title ?? word(PAYMENT_SUBJECT, p.subject),
        when(p.visit),
        word(PAYMENT_STATUS, p.status),
        euros(p.amount),
        euros(p.paid),
        euros(p.refunded),
        when(p.termsAcceptedAt),
        p.termsText ?? "",
        when(p.createdAt),
      ]),
    ),
  ];
  return `﻿${lines.join("\r\n")}`;
}

// ── File name ─────────────────────────────────────────────────────

// Letters that do not fall apart into a base letter and an accent.
const TRANSLITERATE: Record<string, string> = {
  ä: "ae", ö: "oe", ü: "ue", Ä: "Ae", Ö: "Oe", Ü: "Ue", ß: "ss",
  ł: "l", Ł: "L", ø: "o", Ø: "O", đ: "d", Đ: "D", ı: "i", æ: "ae", Æ: "Ae",
};

function nameForFile(firstName: string, lastName: string, ascii: boolean): string {
  let name = `${firstName} ${lastName}`.trim();
  if (ascii) {
    name = name
      .replace(/[äöüÄÖÜßłŁøØđĐıæÆ]/g, (c) => TRANSLITERATE[c])
      .normalize("NFD")
      .replace(/[^\x20-\x7e]/g, "");
  }
  // Nothing a file system, a shell or a header could trip over.
  name = name
    .replace(/[^\p{L}\p{N} -]/gu, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 60);
  return name || "Gast";
}

/** "Gastdaten_Anna-Schmidt_2026-10-08.csv" */
export function exportFileName(
  guest: { firstName: string; lastName: string },
  day: string,
  format: ExportFormat,
  ascii = false,
): string {
  return `Gastdaten_${nameForFile(guest.firstName, guest.lastName, ascii)}_${day}.${format}`;
}

/**
 * Content-Disposition for a download: a plain ASCII name for old clients and
 * the real one (umlauts kept) in the RFC 5987 form.
 */
export function attachmentHeader(
  guest: { firstName: string; lastName: string },
  day: string,
  format: ExportFormat,
): string {
  const plain = exportFileName(guest, day, format, true);
  const full = exportFileName(guest, day, format);
  return `attachment; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(full)}`;
}
