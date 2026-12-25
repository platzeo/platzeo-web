/**
 * Mails to the restaurant: which event causes which mail, which setting
 * switches it, and what the mails say (lib/events/mail/kinds.ts,
 * lib/events/mail/settings.ts, lib/email/restaurant-notices.ts).
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  RESTAURANT_MAIL_KINDS,
  mailDedupeKey,
  mailForEvent,
  wantsMail,
  type NotificationSettings,
} from "@/lib/events/mail/kinds";
import { cleanAddresses, isMailAddress, parseSettingsInput } from "@/lib/events/mail/settings";
import { activityBookingNotice, dailySummary, eventSignupNotice, reservationNotice, shortDay } from "@/lib/email/restaurant-notices";
import { htmlToText } from "@/lib/email/text";

const restaurant = { name: "Weinstube <Rebstock>", settingsUrl: "https://www.platzeo.de/admin/open?r=1&settings=notifications" };
const guest = { name: "Erika <b>Müller</b>", phone: "+49 611 123456", email: "erika@example.com" };
const ID = "0b7a5a4e-6f0c-4f52-9a43-0c5d1f1f2a10";

describe("which events cause a mail", () => {
  it("only what a guest did, and only sign-ups and activity bookings by rule", () => {
    const entity = { id: ID };
    expect(mailForEvent({ action: "event.signup.created", entity }, "guest")).toEqual({ kind: "event.signup", entityId: ID });
    expect(mailForEvent({ action: "resource.booking.created", entity }, "guest")).toEqual({ kind: "resource.booking", entityId: ID });
    expect(mailForEvent({ action: "resource.booking.cancelled", entity }, "guest")).toEqual({
      kind: "resource.booking.cancelled",
      entityId: ID,
    });
    for (const actor of ["user", "device", "api_key", "oauth", "system", "unknown"] as const) {
      expect(mailForEvent({ action: "event.signup.created", entity }, actor)).toBeNull();
      expect(mailForEvent({ action: "resource.booking.cancelled", entity }, actor)).toBeNull();
    }
    // Reservations name their mail themselves.
    expect(mailForEvent({ action: "reservation.created", entity }, "guest")).toBeNull();
    expect(mailForEvent({ action: "event.signup.created", entity: {} }, "guest")).toBeNull();
  });

  it("a changed sign-up is a mail only when it was cancelled", () => {
    const entity = { id: ID };
    const cancelled = [{ field: "status", from: "confirmed", to: "cancelled" }];
    expect(mailForEvent({ action: "event.signup.updated", entity, changes: cancelled }, "guest")).toEqual({
      kind: "event.signup.cancelled",
      entityId: ID,
    });
    expect(mailForEvent({ action: "event.signup.updated", entity, changes: [{ field: "partySize", from: 2, to: 3 }] }, "guest")).toBeNull();
  });

  it("one key per mail, and a change gets a key per new state", () => {
    expect(mailDedupeKey({ kind: "reservation.request", entityId: ID })).toBe(`reservation.request:${ID}`);
    expect(mailDedupeKey({ kind: "reservation.changed", entityId: ID, dedupe: "2026-10-16T19:00x4" })).toBe(
      `reservation.changed:${ID}:2026-10-16T19:00x4`,
    );
  });
});

describe("which setting switches which mail", () => {
  const all = (settings: NotificationSettings) => RESTAURANT_MAIL_KINDS.filter((k) => wantsMail(k, settings));

  it("by default everything but the summary", () => {
    expect(all(DEFAULT_NOTIFICATION_SETTINGS)).toEqual(RESTAURANT_MAIL_KINDS.filter((k) => k !== "summary.daily"));
  });

  it("the summary replaces the single mails about confirmed reservations, nothing else", () => {
    const daily = all({ ...DEFAULT_NOTIFICATION_SETTINGS, newReservation: "daily" });
    expect(daily).toContain("summary.daily");
    expect(daily).not.toContain("reservation.confirmed");
    expect(daily).toContain("reservation.request");
    expect(daily).toContain("reservation.cancelled");
    const off = all({ ...DEFAULT_NOTIFICATION_SETTINGS, newReservation: "off" });
    expect(off).not.toContain("summary.daily");
    expect(off).not.toContain("reservation.confirmed");
    expect(off).toContain("reservation.cancelled");
  });

  it("a cancelled sign-up or activity is only announced when new ones are", () => {
    const noEvents = all({ ...DEFAULT_NOTIFICATION_SETTINGS, eventSignup: false });
    expect(noEvents).not.toContain("event.signup");
    expect(noEvents).not.toContain("event.signup.cancelled");
    expect(noEvents).toContain("resource.booking.cancelled");
    const noCancellations = all({ ...DEFAULT_NOTIFICATION_SETTINGS, guestCancellation: false });
    expect(noCancellations).toEqual([
      "reservation.request",
      "reservation.confirmed",
      "reservation.change_requested",
      "waitlist.fits",
      "series.gaps",
      "event.signup",
      "resource.booking",
      "booking.unpaid",
      "payment.dispute",
      "payment.refund_failed",
      "payment.fee_due",
      "payment.withdrawal",
    ]);
  });
});

describe("the settings form's input", () => {
  it("cleans addresses and keeps what was not sent", () => {
    expect(cleanAddresses([" A@x.example ", "a@x.example", "", null, "b@x.example"])).toEqual(["a@x.example", "b@x.example"]);
    const parsed = parseSettingsInput({ recipients: [" Chef@Haus.example "], newReservation: "daily" }, DEFAULT_NOTIFICATION_SETTINGS);
    expect(parsed).toEqual({
      ok: true,
      settings: { ...DEFAULT_NOTIFICATION_SETTINGS, recipients: ["chef@haus.example"], newReservation: "daily" },
    });
  });

  it("refuses what is no address, a placeholder address, a fourth address and wrong types", () => {
    expect(isMailAddress("a@b")).toBe(false);
    expect(isMailAddress("walk-in@platzeo.invalid")).toBe(false);
    expect(isMailAddress("a b@x.example")).toBe(false);
    for (const body of [
      { recipients: ["nope"] },
      { recipients: ["a@x.example", "b@x.example", "c@x.example", "d@x.example"] },
      { recipients: [5] },
      { newRequest: 1 },
      { newReservation: "sometimes" },
    ]) {
      expect(parseSettingsInput(body, DEFAULT_NOTIFICATION_SETTINGS).ok, JSON.stringify(body)).toBe(false);
    }
  });
});

describe("what the mails say", () => {
  const base = {
    restaurant,
    guest,
    date: "2026-10-16",
    time: "19:00",
    partySize: 4,
    tables: [],
    adminUrl: `https://www.platzeo.de/admin/open?r=1&reservation=${ID}`,
  };

  it("a request: subject with day, time, party and name; facts, the link, nothing unescaped", () => {
    const mail = reservationNotice({ ...base, kind: "request", notes: "Allergie: Nüsse\n<script>alert(1)</script>", occasion: "Geburtstag" });
    expect(mail.subject).toBe("Neue Anfrage: Fr., 16.10., 19:00 Uhr, 4 Personen – Erika <b>Müller</b>");
    expect(mail.html).toContain("Neue Reservierungsanfrage");
    expect(mail.html).toContain("Freitag, 16. Oktober 2026, 19:00 Uhr");
    expect(mail.html).toContain("Noch kein Tisch zugewiesen");
    expect(mail.html).toContain('href="tel:+49611123456"');
    expect(mail.html).toContain(`reservation=${ID}`);
    expect(mail.html).toContain("Anfrage öffnen");
    // Whatever a guest typed is text.
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).not.toContain("<b>Müller</b>");
    expect(mail.html).toContain("Erika &lt;b&gt;Müller&lt;/b&gt;");
    expect(mail.html).toContain("Weinstube &lt;Rebstock&gt;");
    // The footer says why this mail came and where to change that.
    expect(mail.html).toContain("Einstellungen, Benachrichtigungen");
    const text = htmlToText(mail.html);
    expect(text).toContain("Anfrage öffnen: https://www.platzeo.de/admin/open?r=1&reservation=");
    expect(text).toContain("Allergie: Nüsse");
  });

  it("the other reservation mails", () => {
    const confirmed = reservationNotice({ ...base, kind: "confirmed", tables: ["T4", "T5"], partySize: 1 });
    expect(confirmed.subject).toBe("Neue Reservierung: Fr., 16.10., 19:00 Uhr, 1 Person – Erika <b>Müller</b>");
    expect(confirmed.html).toContain("T4, T5");
    expect(confirmed.html).toContain("Sie m&uuml;ssen nichts tun");

    const cancelled = reservationNotice({ ...base, kind: "cancelled", tables: ["T4"] });
    expect(cancelled.subject).toMatch(/^Storniert: Fr\., 16\.10\./);
    expect(cancelled.html).not.toContain("T4");

    const changed = reservationNotice({ ...base, kind: "changed", previous: { date: "2026-10-15", time: "18:30", partySize: 2 } });
    expect(changed.subject).toMatch(/^Geändert: /);
    expect(changed.html).toContain("Bisher: Donnerstag, 15. Oktober 2026, 18:30 Uhr, 2 Personen");
  });

  it("a guest without phone and address has neither row, and no reply hint", () => {
    const mail = reservationNotice({ ...base, kind: "confirmed", guest: { name: "", phone: "", email: "" } });
    expect(mail.html).toContain("Ohne Namen");
    expect(mail.html).not.toContain("Telefon</p>");
    expect(mail.html).not.toContain("mailto:");
    expect(mail.html).not.toContain("geht Ihre Antwort an den Gast");
    expect(mail.subject).toContain("– Gast");
  });

  it("sign-ups and activity bookings", () => {
    const signup = eventSignupNotice({
      kind: "created",
      restaurant,
      guest,
      eventTitle: "Weinprobe",
      date: "2026-10-16",
      time: "19:00",
      partySize: 2,
      seatsTaken: 14,
      capacity: 30,
      adminUrl: "https://www.platzeo.de/admin/open?r=1&event=2",
    });
    expect(signup.subject).toBe("Neue Anmeldung: Weinprobe, 2 Personen – Erika <b>Müller</b>");
    expect(signup.html).toContain("14 von 30 Pl&auml;tzen");
    const unlimited = eventSignupNotice({ ...({ kind: "cancelled", restaurant, guest, eventTitle: "Weinprobe", date: "2026-10-16", time: "19:00", partySize: 2, adminUrl: "https://x.example/" } as const), seatsTaken: 1, capacity: null });
    expect(unlimited.subject).toMatch(/^Anmeldung storniert: Weinprobe/);
    expect(unlimited.html).toContain("1 Person");

    const activity = (kind: "request" | "confirmed" | "cancelled") =>
      activityBookingNotice({
        kind,
        restaurant,
        guest,
        activityName: "Kegelbahn",
        date: "2026-10-16",
        time: "19:00",
        endTime: "20:00",
        partySize: 6,
        adminUrl: "https://www.platzeo.de/admin/open?r=1&activity=3",
      });
    expect(activity("request").subject).toBe("Neue Buchungsanfrage: Kegelbahn, Fr., 16.10., 19:00–20:00 Uhr – Erika <b>Müller</b>");
    expect(activity("confirmed").subject).toMatch(/^Neue Buchung: Kegelbahn/);
    expect(activity("cancelled").subject).toMatch(/^Buchung storniert: Kegelbahn/);
  });

  it("the summary of the day", () => {
    const mail = dailySummary({
      restaurant,
      date: "2026-10-16",
      adminUrl: "https://www.platzeo.de/admin/open?r=1&date=2026-10-16",
      rows: [
        { time: "12:00", partySize: 5, guestName: "Tom Tagesgast", tables: [], pending: true },
        { time: "19:30", partySize: 2, guestName: "Anna <i>Schmidt</i>", tables: ["T1"], pending: false, notes: "Geburtstag" },
      ],
    });
    expect(mail.subject).toBe("Heute, Fr., 16.10.: 2 Reservierungen, 7 Gäste");
    expect(mail.html).toContain("Eine Anfrage wartet");
    expect(mail.html).toContain("ohne Tisch");
    expect(mail.html).toContain("Anna &lt;i&gt;Schmidt&lt;/i&gt;");
    expect(mail.html).toContain("Geburtstag");
    const one = dailySummary({ restaurant, date: "2026-10-16", adminUrl: "https://x.example/", rows: [{ time: "18:00", partySize: 1, guestName: "A", tables: ["T1"], pending: false }] });
    expect(one.subject).toBe("Heute, Fr., 16.10.: 1 Reservierung, 1 Gast");
    expect(one.html).not.toContain("wartet");
  });

  it("short days for subject lines", () => {
    expect(shortDay("2026-10-11")).toBe("So., 11.10.");
    expect(shortDay("2027-01-01")).toBe("Fr., 01.01.");
    expect(shortDay("unsinn")).toBe("unsinn");
  });
});
