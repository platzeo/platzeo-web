/**
 * Mails to the restaurant about what guests did online: a request that
 * needs confirming, a new reservation, a cancellation, an event sign-up, an
 * activity booking, and the summary of the day.
 *
 * German only, like the admin they link into. Each function is pure: facts
 * in, subject and HTML out. Loading the facts and sending is the job of
 * lib/events/mail/drain.ts.
 */
import { escapeHtml as h, escapeUrl as u } from "@/lib/security";
import {
  BORDER_COLOR,
  BRAND_GREEN,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
  detailRow,
  detailTable,
  formatEmailDate,
  headline,
  layout,
  paragraph,
  primaryButton,
  telHref,
} from "./templates";

export type NoticeMail = { subject: string; html: string };

/** What every notice knows about the restaurant it goes to. */
export type NoticeRestaurant = {
  name: string;
  /** /admin/settings?tab=notifications of the main site. */
  settingsUrl: string;
};

export type NoticeGuest = {
  name: string;
  /** Empty when the guest gave none. */
  phone: string;
  /** Empty for a guest without an address (a placeholder is never shown). */
  email: string;
};

// ── Formatting ────────────────────────────────────────────────────

const WEEKDAYS_SHORT = ["So.", "Mo.", "Di.", "Mi.", "Do.", "Fr.", "Sa."];

/** "2026-10-16" → "Fr., 16.10." for subject lines. */
export function shortDay(dateStr: string): string {
  const [year, month, day] = dateStr.split("-").map(Number);
  if (!year || !month || !day) return dateStr;
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return `${WEEKDAYS_SHORT[weekday]}, ${String(day).padStart(2, "0")}.${String(month).padStart(2, "0")}.`;
}

function persons(count: number): string {
  return count === 1 ? "1 Person" : `${count} Personen`;
}

/** Subject lines are plain text: no line breaks, not endless. */
function subjectLine(text: string): string {
  const clean = text.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();
  return clean.length > 140 ? `${clean.slice(0, 139)}…` : clean;
}

/** One line of the facts block. `value` is HTML; `text` is what a guest typed. */
type Row = { label: string; value: string } | { label: string; text: string };

function row(label: string, value: string): Row {
  return { label, value };
}

function guestRows(guest: NoticeGuest): Row[] {
  const rows = [row("Gast", h(guest.name || "Ohne Namen"))];
  if (guest.phone) {
    rows.push(
      row(
        "Telefon",
        `<a href="${telHref(guest.phone)}" style="color:${BRAND_GREEN};text-decoration:none;white-space:nowrap;">${h(guest.phone)}</a>`,
      ),
    );
  }
  if (guest.email) {
    rows.push(
      row(
        "E-Mail",
        `<a href="${u(`mailto:${guest.email}`)}" style="color:${BRAND_GREEN};text-decoration:none;">${h(guest.email)}</a>`,
      ),
    );
  }
  return rows;
}

/** Free text a guest typed: kept as typed, line breaks included. */
function textRow(label: string, text: string, last: boolean): string {
  return `<p style="margin:0 0 6px;font-size:13px;color:${TEXT_MUTED};">${label}</p>
  <p style="margin:0 0 ${last ? 0 : 18}px;font-size:15px;color:${TEXT_SECONDARY};line-height:1.5;white-space:pre-line;">${h(text)}</p>`;
}

function block(rows: Row[]): string {
  const last = rows.length - 1;
  return detailTable(
    rows
      .map((r, i) => ("text" in r ? textRow(r.label, r.text, i === last) : detailRow(r.label, r.value, i === last)))
      .join("\n  "),
  );
}

function replyHint(guest: NoticeGuest): string {
  return guest.email
    ? `<p style="margin:20px 0 0;font-size:13px;color:${TEXT_MUTED};line-height:1.6;">Wenn Sie auf diese E-Mail antworten, geht Ihre Antwort an den Gast.</p>`
    : "";
}

function footerNote(restaurant: NoticeRestaurant): string {
  return `Sie erhalten diese E-Mail, weil ${h(restaurant.name)} bei platzeo Benachrichtigungen &uuml;ber Online-Buchungen an diese Adresse sendet. Welche E-Mails Sie erhalten und wohin, legen Sie in der Verwaltung fest: <a href="${u(restaurant.settingsUrl)}" style="color:${TEXT_SECONDARY};">Einstellungen, Benachrichtigungen</a>.`;
}

function wrap(body: string, restaurant: NoticeRestaurant): string {
  return layout(body, "platform", "de", footerNote(restaurant));
}

// ── Reservations ──────────────────────────────────────────────────

export type ReservationNoticeKind = "request" | "unanswered" | "confirmed" | "cancelled" | "changed" | "change_requested";

export type ReservationNotice = {
  kind: ReservationNoticeKind;
  restaurant: NoticeRestaurant;
  guest: NoticeGuest;
  /** YYYY-MM-DD and HH:MM of the reservation as it is now. */
  date: string;
  time: string;
  partySize: number;
  /** Names of the tables; empty when none is assigned yet. */
  tables: string[];
  occasion?: string | null;
  notes?: string | null;
  customFields?: { label: string; value: string }[] | null;
  /** For "changed": what the reservation was before. */
  previous?: { date: string; time: string; partySize: number } | null;
  /** For "change_requested": what the guest would like instead. */
  wish?: { date: string; time: string; partySize: number } | null;
  /** Opens the reservation in the admin. */
  adminUrl: string;
};

const RESERVATION_COPY: Record<
  ReservationNoticeKind,
  { subject: string; title: string; intro: string; button: string }
> = {
  request: {
    subject: "Neue Anfrage",
    title: "Neue Reservierungsanfrage",
    intro:
      "ein Gast hat online angefragt. Die Anfrage ist noch nicht best&auml;tigt: Der Gast wartet auf Ihre Antwort und erh&auml;lt eine E-Mail, sobald Sie best&auml;tigen oder ablehnen.",
    button: "Anfrage öffnen",
  },
  // The day before the visit, for a request that is still open
  // (lib/reminders.ts). The guest was told the same at the same time.
  unanswered: {
    subject: "Noch offen",
    title: "Diese Anfrage f&uuml;r morgen ist noch offen",
    intro:
      "diese Anfrage f&uuml;r morgen haben Sie noch nicht beantwortet. Der Gast wei&szlig;, dass sie noch nicht best&auml;tigt ist, und wartet auf Ihre Antwort. Bitte best&auml;tigen Sie die Anfrage oder lehnen Sie sie ab.",
    button: "Anfrage öffnen",
  },
  confirmed: {
    subject: "Neue Reservierung",
    title: "Neue Online-Reservierung",
    intro: "ein Gast hat online reserviert. Die Reservierung ist best&auml;tigt, Sie m&uuml;ssen nichts tun.",
    button: "Reservierung öffnen",
  },
  cancelled: {
    subject: "Storniert",
    title: "Ein Gast hat storniert",
    intro: "ein Gast hat seine Reservierung &uuml;ber den Link in seiner E-Mail storniert. Der Tisch ist wieder frei.",
    button: "Reservierung öffnen",
  },
  changed: {
    subject: "Geändert",
    title: "Ein Gast hat seine Reservierung ge&auml;ndert",
    intro: "ein Gast hat seine Reservierung &uuml;ber den Link in seiner E-Mail ge&auml;ndert. Es gilt der folgende Stand.",
    button: "Reservierung öffnen",
  },
  change_requested: {
    subject: "Änderung gewünscht",
    title: "Ein Gast m&ouml;chte seine Reservierung &auml;ndern",
    intro:
      "ein Gast m&ouml;chte seine Reservierung &auml;ndern und wartet auf Ihre Antwort. Bis dahin bleibt sie mit ihrem Tisch bestehen.",
    button: "Reservierung öffnen",
  },
};

export function reservationNotice(data: ReservationNotice): NoticeMail {
  const c = RESERVATION_COPY[data.kind];
  const subject = subjectLine(
    `${c.subject}: ${shortDay(data.date)}, ${data.time} Uhr, ${persons(data.partySize)} – ${data.guest.name || "Gast"}`,
  );

  const rows = [
    ...(data.wish
      ? [
          row(
            "Gew&uuml;nscht",
            `${h(formatEmailDate(data.wish.date, "de"))}, ${h(data.wish.time)} Uhr, ${h(persons(data.wish.partySize))}`,
          ),
        ]
      : []),
    row(data.wish ? "Bisher" : "Datum und Uhrzeit", `${h(formatEmailDate(data.date, "de"))}, ${h(data.time)} Uhr`),
    row("Personen", h(data.partySize)),
    ...guestRows(data.guest),
  ];
  if (data.kind !== "cancelled") {
    rows.push(
      row(
        data.tables.length > 1 ? "Tische" : "Tisch",
        data.tables.length > 0 ? h(data.tables.join(", ")) : "Noch kein Tisch zugewiesen",
      ),
    );
  }
  const occasion = data.occasion?.trim();
  if (occasion) rows.push(row("Anlass", h(occasion)));
  for (const field of data.customFields ?? []) {
    const label = field?.label?.trim();
    const value = field?.value?.trim();
    if (label && value) rows.push(row(h(label), h(value)));
  }
  const notes = data.notes?.trim();
  if (notes) rows.push({ label: "W&uuml;nsche des Gastes", text: notes });

  const previous = data.previous
    ? `<p style="margin:0 0 4px;font-size:14px;color:${TEXT_MUTED};line-height:1.5;">Bisher: ${h(formatEmailDate(data.previous.date, "de"))}, ${h(data.previous.time)} Uhr, ${h(persons(data.previous.partySize))}</p>`
    : "";

  return {
    subject,
    html: wrap(
      `
    ${headline(c.title)}
    ${paragraph("Guten Tag,")}
    ${paragraph(c.intro)}
    ${block(rows)}
    ${previous}
    ${primaryButton(data.adminUrl, c.button)}
    ${replyHint(data.guest)}
  `,
      data.restaurant,
    ),
  };
}

// ── Waitlist ──────────────────────────────────────────────────────

export function waitlistNotice(data: {
  restaurant: NoticeRestaurant;
  /** YYYY-MM-DD */
  date: string;
  /** Who a table is free for, and from when. `seatsOnly`: seats enough, but no table for the party. */
  rows: { guestName: string; time: string; partySize: number; seatsOnly?: boolean }[];
  adminUrl: string;
}): NoticeMail {
  const rows = [...data.rows].sort((a, b) => Number(!!a.seatsOnly) - Number(!!b.seatsOnly));
  const [first] = rows;
  // Only when it holds for everybody on it: a table that fits is the better news.
  const seats = !!first.seatsOnly;
  const what = seats
    ? "sind Pl&auml;tze frei geworden, aber kein Tisch, der f&uuml;r die ganze Gruppe passt. Sie entscheiden, wem Sie sie anbieten, und w&auml;hlen die Tische dazu aus. Bis dahin k&ouml;nnen sie"
    : "ist ein Tisch frei geworden. Sie entscheiden, wem Sie ihn anbieten. Bis dahin k&ouml;nnen ihn";
  return {
    subject: subjectLine(
      `${seats ? "Plätze" : "Tisch"} frei für die Warteliste: ${shortDay(data.date)}, ${first.time} Uhr, ${persons(first.partySize)}`,
    ),
    html: wrap(
      `
    ${headline(seats ? "Pl&auml;tze sind frei f&uuml;r Ihre Warteliste" : "Ein Tisch passt f&uuml;r Ihre Warteliste")}
    ${paragraph("Guten Tag,")}
    ${paragraph(
      `am ${h(formatEmailDate(data.date, "de"))} ${what} auch andere G&auml;ste online reservieren.`,
    )}
    ${block(
      rows.map((r) =>
        row(`${h(r.time)} Uhr, ${h(persons(r.partySize))}${r.seatsOnly && !seats ? ", kein passender Tisch" : ""}`, h(r.guestName)),
      ),
    )}
    ${primaryButton(data.adminUrl, "Warteliste öffnen")}
  `,
      data.restaurant,
    ),
  };
}

// ── A reservation that repeats ────────────────────────────────────

export function seriesNotice(data: {
  restaurant: NoticeRestaurant;
  guestName: string;
  time: string;
  partySize: number;
  /** YYYY-MM-DD */
  closed: string[];
  withoutTable: string[];
  otherTable: { date: string; table: string }[];
  adminUrl: string;
}): NoticeMail {
  const days = (dates: string[]) => h(dates.map(shortDay).join(", "));
  const what = data.withoutTable.length > 0 ? "Kein Tisch frei" : data.closed.length > 0 ? "Termin entfällt" : "Anderer Tisch";
  return {
    subject: subjectLine(`${what} für ${data.guestName}, ${persons(data.partySize)}, ${data.time} Uhr`),
    html: wrap(
      `
    ${headline("Neue Termine einer Serie")}
    ${paragraph("Guten Tag,")}
    ${paragraph(
      `f&uuml;r ${h(data.guestName)} (${h(persons(data.partySize))}, ${h(data.time)} Uhr) hat Platzeo die n&auml;chsten Termine angelegt.`,
    )}
    ${block([
      ...(data.withoutTable.length > 0 ? [row("Ohne Tisch angelegt", days(data.withoutTable))] : []),
      ...(data.otherTable.length > 0
        ? [row("Anderer Tisch", h(data.otherTable.map((o) => `${shortDay(o.date)} (${o.table})`).join(", ")))]
        : []),
      ...(data.closed.length > 0 ? [row("Nicht angelegt, geschlossen", days(data.closed))] : []),
    ])}
    ${primaryButton(data.adminUrl, "Reservierungen öffnen")}
  `,
      data.restaurant,
    ),
  };
}

// ── Event sign-ups ────────────────────────────────────────────────

export type EventSignupNotice = {
  kind: "created" | "cancelled";
  restaurant: NoticeRestaurant;
  guest: NoticeGuest;
  eventTitle: string;
  /** YYYY-MM-DD and HH:MM of the event. */
  date: string;
  time: string;
  partySize: number;
  notes?: string | null;
  /** Paid online with the sign-up: "90 €". */
  paid?: string | null;
  /** Seats taken by all sign-ups after this one, and the limit when there is one. */
  seatsTaken?: number | null;
  capacity?: number | null;
  adminUrl: string;
};

export function eventSignupNotice(data: EventSignupNotice): NoticeMail {
  const created = data.kind === "created";
  const subject = subjectLine(
    `${created ? "Neue Anmeldung" : "Anmeldung storniert"}: ${data.eventTitle}, ${persons(data.partySize)} – ${data.guest.name || "Gast"}`,
  );
  const rows = [
    row("Veranstaltung", h(data.eventTitle)),
    row("Datum und Uhrzeit", `${h(formatEmailDate(data.date, "de"))}, ${h(data.time)} Uhr`),
    row("Personen", h(data.partySize)),
    ...(data.paid ? [row("Bezahlt", h(data.paid))] : []),
    ...guestRows(data.guest),
  ];
  if (typeof data.seatsTaken === "number") {
    rows.push(
      row(
        "Angemeldet insgesamt",
        data.capacity ? `${h(data.seatsTaken)} von ${h(data.capacity)} Pl&auml;tzen` : h(persons(data.seatsTaken)),
      ),
    );
  }
  const notes = data.notes?.trim();
  if (notes) rows.push({ label: "Nachricht des Gastes", text: notes });

  return {
    subject,
    html: wrap(
      `
    ${headline(created ? "Neue Anmeldung" : "Ein Gast hat seine Anmeldung storniert")}
    ${paragraph("Guten Tag,")}
    ${paragraph(
      created
        ? "ein Gast hat sich online f&uuml;r Ihre Veranstaltung angemeldet. Die Anmeldung ist best&auml;tigt, Sie m&uuml;ssen nichts tun."
        : "ein Gast hat seine Anmeldung &uuml;ber den Link in seiner E-Mail storniert. Die Pl&auml;tze sind wieder frei.",
    )}
    ${block(rows)}
    ${primaryButton(data.adminUrl, "Veranstaltungen öffnen")}
    ${replyHint(data.guest)}
  `,
      data.restaurant,
    ),
  };
}

// ── Activity bookings ─────────────────────────────────────────────

export type ActivityBookingNotice = {
  /** request: the booking waits for the restaurant; confirmed: nothing to do. */
  kind: "request" | "confirmed" | "cancelled";
  restaurant: NoticeRestaurant;
  guest: NoticeGuest;
  activityName: string;
  date: string;
  time: string;
  endTime: string;
  partySize: number;
  /** Paid online with the booking: "90 €". */
  paid?: string | null;
  notes?: string | null;
  adminUrl: string;
};

const ACTIVITY_COPY: Record<ActivityBookingNotice["kind"], { subject: string; title: string; intro: string; button: string }> = {
  request: {
    subject: "Neue Buchungsanfrage",
    title: "Neue Buchungsanfrage",
    intro:
      "ein Gast hat online eine Aktivit&auml;t angefragt. Die Anfrage ist noch nicht best&auml;tigt: Der Gast wartet auf Ihre Antwort.",
    button: "Anfrage öffnen",
  },
  confirmed: {
    subject: "Neue Buchung",
    title: "Neue Buchung",
    intro: "ein Gast hat online eine Aktivit&auml;t gebucht. Die Buchung ist best&auml;tigt, Sie m&uuml;ssen nichts tun.",
    button: "Buchungen öffnen",
  },
  cancelled: {
    subject: "Buchung storniert",
    title: "Ein Gast hat seine Buchung storniert",
    intro: "ein Gast hat seine Buchung &uuml;ber den Link in seiner E-Mail storniert. Die Zeit ist wieder frei.",
    button: "Buchungen öffnen",
  },
};

export function activityBookingNotice(data: ActivityBookingNotice): NoticeMail {
  const c = ACTIVITY_COPY[data.kind];
  const subject = subjectLine(
    `${c.subject}: ${data.activityName}, ${shortDay(data.date)}, ${data.time}–${data.endTime} Uhr – ${data.guest.name || "Gast"}`,
  );
  const rows = [
    row("Aktivit&auml;t", h(data.activityName)),
    row(
      "Datum und Uhrzeit",
      `${h(formatEmailDate(data.date, "de"))}, ${h(data.time)}–${h(data.endTime)} Uhr`,
    ),
    row("Personen", h(data.partySize)),
    ...(data.paid ? [row("Bezahlt", h(data.paid))] : []),
    ...guestRows(data.guest),
  ];
  const notes = data.notes?.trim();
  if (notes) rows.push({ label: "Nachricht des Gastes", text: notes });

  return {
    subject,
    html: wrap(
      `
    ${headline(c.title)}
    ${paragraph("Guten Tag,")}
    ${paragraph(c.intro)}
    ${block(rows)}
    ${primaryButton(data.adminUrl, c.button)}
    ${replyHint(data.guest)}
  `,
      data.restaurant,
    ),
  };
}

/** The restaurant said yes or offered a table, and no payment came in time, or the account took none. */
export function unpaidNotice(data: {
  why: "late" | "refused" | "offer";
  restaurant: NoticeRestaurant;
  guest: NoticeGuest;
  /** The activity; a table has none. */
  title: string | null;
  date: string;
  time: string;
  partySize: number;
  adminUrl: string;
}): NoticeMail {
  const what = data.title ?? "Tisch";
  const intro =
    data.why === "refused"
      ? "Ihr Stripe-Konto nimmt gerade keine Zahlungen an, deshalb konnte der Gast nicht bezahlen. Die Zeit ist wieder frei, der Gast wei&szlig; Bescheid. Setzen Sie die Buchung wieder auf „Best&auml;tigt“, wenn er trotzdem kommen soll."
      : data.why === "offer"
        ? "der Gast wollte den Tisch von der Warteliste, hat Karte oder Anzahlung aber nicht rechtzeitig hinterlegt. Der Tisch ist wieder frei, und der Gast steht wieder auf der Warteliste."
        : data.title
          ? "der Gast hat nicht rechtzeitig bezahlt. Die Zeit ist wieder frei, der Gast wei&szlig; Bescheid."
          : "der Gast hat Karte oder Anzahlung nicht rechtzeitig hinterlegt. Der Tisch ist wieder frei, der Gast wei&szlig; Bescheid.";
  return {
    subject: subjectLine(`Zusage verfallen: ${what}, ${shortDay(data.date)}, ${data.time} Uhr – ${data.guest.name || "Gast"}`),
    html: wrap(
      `
    ${headline("Eine Zusage ist verfallen")}
    ${paragraph("Guten Tag,")}
    ${paragraph(intro)}
    ${block([
      ...(data.title ? [row("Aktivit&auml;t", h(data.title))] : []),
      row("Datum und Uhrzeit", `${h(formatEmailDate(data.date, "de"))}, ${h(data.time)} Uhr`),
      row("Personen", h(data.partySize)),
      ...guestRows(data.guest),
    ])}
    ${primaryButton(data.adminUrl, data.title ? "Buchungen öffnen" : "Reservierung öffnen")}
    ${replyHint(data.guest)}
  `,
      data.restaurant,
    ),
  };
}

// ── The day's summary ─────────────────────────────────────────────

export type SummaryRow = {
  time: string;
  partySize: number;
  guestName: string;
  tables: string[];
  /** Waits for the restaurant's confirmation. */
  pending: boolean;
  notes?: string | null;
};

export type DailySummary = {
  restaurant: NoticeRestaurant;
  date: string;
  rows: SummaryRow[];
  adminUrl: string;
};

export function dailySummary(data: DailySummary): NoticeMail {
  const guests = data.rows.reduce((sum, r) => sum + r.partySize, 0);
  const open = data.rows.filter((r) => r.pending).length;
  const count = data.rows.length === 1 ? "1 Reservierung" : `${data.rows.length} Reservierungen`;
  const subject = subjectLine(`Heute, ${shortDay(data.date)}: ${count}, ${guests === 1 ? "1 Gast" : `${guests} Gäste`}`);

  const lines = data.rows
    .map((r, i) => {
      const facts = [
        h(persons(r.partySize)),
        h(r.guestName || "Ohne Namen"),
        r.tables.length > 0 ? h(r.tables.join(", ")) : "ohne Tisch",
      ];
      if (r.pending) facts.push("Anfrage, noch nicht best&auml;tigt");
      const notes = r.notes?.trim();
      return `<tr><td style="padding:12px 0;${i > 0 ? `border-top:1px solid ${BORDER_COLOR};` : ""}">
  <p style="margin:0;font-size:15px;color:${TEXT_PRIMARY};line-height:1.5;"><strong>${h(r.time)} Uhr</strong>, ${facts.join(", ")}</p>
  ${notes ? `<p style="margin:4px 0 0;font-size:14px;color:${TEXT_SECONDARY};line-height:1.5;white-space:pre-line;">${h(notes)}</p>` : ""}
</td></tr>`;
    })
    .join("\n");

  const openLine =
    open > 0
      ? paragraph(
          `<strong style="color:${TEXT_PRIMARY};">${open === 1 ? "Eine Anfrage wartet" : `${open} Anfragen warten`} noch auf Ihre Best&auml;tigung.</strong>`,
        )
      : "";

  return {
    subject,
    html: wrap(
      `
    ${headline(`Ihre Reservierungen f&uuml;r heute`)}
    ${paragraph("Guten Tag,")}
    ${paragraph(`f&uuml;r ${h(formatEmailDate(data.date, "de"))} sind ${h(count)} mit zusammen ${guests === 1 ? "einem Gast" : `${h(guests)} G&auml;sten`} eingetragen.`)}
    ${openLine}
    <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:16px 0 8px;border-top:1px solid ${BORDER_COLOR};border-bottom:1px solid ${BORDER_COLOR};">
${lines}
    </table>
    ${primaryButton(data.adminUrl, "Tagesplan öffnen")}
  `,
      data.restaurant,
    ),
  };
}
