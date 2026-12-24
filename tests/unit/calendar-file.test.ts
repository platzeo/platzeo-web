/** The calendar entry, read by a parser that is not ours. */
import { describe, expect, it } from "vitest";
import { calendarFile, calendarLinks, type CalendarVisit } from "@/lib/calendar-file";
import { addDaysStr, todayStr, zonedDateTime } from "@/lib/dates";
import ICAL from "../vendor/ical.min.mjs";

const year = Number(todayStr().slice(0, 4)) + 1;
const SUMMER = `${year}-07-10`;
/** The last Sunday of March: 02:00 becomes 03:00 that night. */
const CLOCKS_FORWARD = Array.from({ length: 7 }, (_, i) => `${year}-03-${31 - i}`).find(
  (d) => new Date(`${d}T12:00:00Z`).getUTCDay() === 0,
)!;

const visit = (over: Partial<CalendarVisit> = {}): CalendarVisit => ({
  id: "3a4b5c6d-7e8f-4a1b-9c2d-3e4f5a6b7c8d",
  sequence: 3,
  date: SUMMER,
  time: "19:00:00",
  durationMinutes: 120,
  partySize: 4,
  restaurantName: 'Müllers "Alte" Mühle; Wein, Bier & mehr',
  address: "Kirchgasse 3, 65185 Wiesbaden",
  phone: "+49 611 123456",
  manageUrl: `https://muehle.platzeo.de/manage?token=${"a".repeat(80)}&lang=de`,
  lang: "de",
  ...over,
});

function read(file: string) {
  const calendar = new ICAL.Component(ICAL.parse(file));
  const [component] = calendar.getAllSubcomponents("vevent");
  const event = new ICAL.Event(component);
  return { calendar, component, event, start: event.startDate.toJSDate(), end: event.endDate.toJSDate() };
}

describe("the calendar file", () => {
  it("has the visit in summer time, with address, phone and manage link", () => {
    const { component, event, start, end } = read(calendarFile(visit(), "PUBLISH"));
    expect(start).toEqual(zonedDateTime(SUMMER, "19:00"));
    expect(start.toISOString()).toBe(`${SUMMER}T17:00:00.000Z`);
    expect(end.getTime() - start.getTime()).toBe(120 * 60_000);
    expect(event.summary).toBe('Tisch bei Müllers "Alte" Mühle; Wein, Bier & mehr');
    expect(component.getFirstPropertyValue("location")).toContain("Kirchgasse 3, 65185 Wiesbaden");
    expect(event.description).toContain("+49 611 123456");
    expect(event.description).toContain(visit().manageUrl!);
  });

  it("ends on the next day for a visit across midnight, also in the night the clocks change", () => {
    const { start, end } = read(calendarFile(visit({ date: addDaysStr(CLOCKS_FORWARD, -1), time: "23:30", durationMinutes: 240 }), "PUBLISH"));
    expect(start).toEqual(zonedDateTime(addDaysStr(CLOCKS_FORWARD, -1), "23:30"));
    // Four hours later the clock shows 04:30: one hour was skipped.
    expect(end).toEqual(zonedDateTime(CLOCKS_FORWARD, "04:30"));
  });

  it("keeps the UID over changes and takes the entry out when the visit is cancelled", () => {
    const mail = { from: "noreply@platzeo.de", to: "gast@example.com", toName: "Anna" };
    const first = read(calendarFile(visit(), "REQUEST", mail));
    const cancelled = read(calendarFile(visit({ sequence: 4 }), "CANCEL", mail));
    expect(cancelled.event.uid).toBe(first.event.uid);
    expect(first.calendar.getFirstPropertyValue("method")).toBe("REQUEST");
    expect(cancelled.calendar.getFirstPropertyValue("method")).toBe("CANCEL");
    expect(cancelled.component.getFirstPropertyValue("status")).toBe("CANCELLED");
    expect(Number(cancelled.component.getFirstPropertyValue("sequence"))).toBeGreaterThan(
      Number(first.component.getFirstPropertyValue("sequence")),
    );
  });

  it("opens Google and Outlook with the same time", () => {
    const links = calendarLinks(visit());
    const compact = SUMMER.replaceAll("-", "");
    expect(new URL(links.google).searchParams.get("dates")).toBe(`${compact}T170000Z/${compact}T190000Z`);
    expect(new URL(links.outlook).searchParams.get("startdt")).toBe(`${SUMMER}T17:00:00.000Z`);
  });
});
