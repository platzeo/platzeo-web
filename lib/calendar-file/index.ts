/**
 * The calendar entry of a reservation: a file (RFC 5545) and the links for
 * Google and Outlook. Pure, so the mail, the routes and the last screen of
 * the booking form say the same.
 *
 * A calendar recognises an entry by its UID and takes over a version with a
 * higher SEQUENCE: the revision of the reservation, which every change
 * raises. In a mail the method is REQUEST, or CANCEL when the visit is off,
 * so mail programs update the entry themselves. A file somebody opens is
 * PUBLISH: nobody is asked for an answer.
 *
 * Times are instants in UTC. Summer time and a visit across midnight need no
 * rules of their own then.
 */
import { zonedDateTime } from "@/lib/dates";

export type CalendarLang = "de" | "en";

export type CalendarVisit = {
  /** The id of the reservation. */
  id: string;
  /** Raised by every change; 0 while the mail with the entry is not there yet. */
  sequence: number;
  date: string;
  time: string;
  durationMinutes: number;
  partySize: number;
  restaurantName: string;
  address?: string | null;
  phone?: string | null;
  manageUrl?: string | null;
  lang: CalendarLang;
};

export type CalendarMethod = "PUBLISH" | "REQUEST" | "CANCEL";

const TEXTS = {
  de: {
    title: (name: string) => `Tisch bei ${name}`,
    persons: (n: number) => (n === 1 ? "1 Person" : `${n} Personen`),
    phone: "Telefon",
    manage: "Ändern oder absagen",
    inMail: "Ändern oder absagen können Sie über den Link in Ihrer Bestätigungs-E-Mail.",
  },
  en: {
    title: (name: string) => `Table at ${name}`,
    persons: (n: number) => (n === 1 ? "1 guest" : `${n} guests`),
    phone: "Phone",
    manage: "Change or cancel",
    inMail: "To change or cancel, use the link in your confirmation e-mail.",
  },
} as const;

function contentOf(visit: CalendarVisit) {
  const t = TEXTS[visit.lang];
  const start = zonedDateTime(visit.date, visit.time.slice(0, 5));
  return {
    start,
    end: new Date(start.getTime() + visit.durationMinutes * 60_000),
    title: t.title(visit.restaurantName),
    location: [visit.restaurantName, visit.address?.trim()].filter(Boolean).join(", "),
    description: [
      t.persons(visit.partySize),
      visit.phone?.trim() ? `${t.phone}: ${visit.phone.trim()}` : null,
      visit.manageUrl ? `${t.manage}: ${visit.manageUrl}` : t.inMail,
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

const utc = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

const text = (value: string) =>
  value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/[\u0000-\u001f\u007f]/g, "");

/** A parameter value in quotes holds no quote and no line break. */
const parameter = (value: string) => value.replace(/["\r\n]/g, " ");

const encoder = new TextEncoder();

/** A line has at most 75 bytes; the rest goes on after a space. Never cuts a character. */
function fold(line: string): string {
  const parts: string[] = [];
  let part = "";
  let size = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (size + bytes > 75) {
      parts.push(part);
      part = " ";
      size = 1;
    }
    part += char;
    size += bytes;
  }
  return [...parts, part].join("\r\n");
}

export function calendarFile(
  visit: CalendarVisit,
  method: CalendarMethod,
  /** In a mail: who sends it and who gets it. A program that updates an entry needs both. */
  mail?: { from: string; to: string; toName: string },
  now: Date = new Date(),
): string {
  const { start, end, title, location, description } = contentOf(visit);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//platzeo//Reservierung//DE",
    "CALSCALE:GREGORIAN",
    `METHOD:${method}`,
    "BEGIN:VEVENT",
    `UID:reservation-${visit.id}@platzeo.de`,
    `SEQUENCE:${visit.sequence}`,
    `DTSTAMP:${utc(now)}`,
    `DTSTART:${utc(start)}`,
    `DTEND:${utc(end)}`,
    `SUMMARY:${text(title)}`,
    ...(location ? [`LOCATION:${text(location)}`] : []),
    `DESCRIPTION:${text(description)}`,
    ...(visit.manageUrl ? [`URL:${visit.manageUrl}`] : []),
    `STATUS:${method === "CANCEL" ? "CANCELLED" : "CONFIRMED"}`,
    ...(mail
      ? [
          `ORGANIZER;CN="${parameter(visit.restaurantName)}":mailto:${mail.from}`,
          `ATTENDEE;CN="${parameter(mail.toName)}";PARTSTAT=ACCEPTED;RSVP=FALSE:mailto:${mail.to}`,
        ]
      : []),
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ];
  return lines.map(fold).join("\r\n");
}

/** Pages of Google and Outlook that open with the entry filled in. */
export function calendarLinks(visit: CalendarVisit): { google: string; outlook: string } {
  const { start, end, title, location, description } = contentOf(visit);
  const google = new URLSearchParams({
    action: "TEMPLATE",
    text: title,
    dates: `${utc(start)}/${utc(end)}`,
    location,
    details: description,
  });
  const outlook = new URLSearchParams({
    path: "/calendar/action/compose",
    rru: "addevent",
    subject: title,
    startdt: start.toISOString(),
    enddt: end.toISOString(),
    location,
    body: description,
  });
  return {
    google: `https://calendar.google.com/calendar/render?${google}`,
    // Outlook shows a "+" where a space was meant.
    outlook: `https://outlook.live.com/calendar/0/deeplink/compose?${outlook.toString().replace(/\+/g, "%20")}`,
  };
}
