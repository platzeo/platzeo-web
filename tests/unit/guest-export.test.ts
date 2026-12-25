import { describe, expect, it } from "vitest";
import {
  attachmentHeader,
  csvCell,
  exportAsCsv,
  exportAsJson,
  exportAsObject,
  exportFileName,
  germanDateTime,
  type GuestExport,
} from "@/app/api/admin/guests/_lib/export-format";
import { openBookingsMessage } from "@/app/api/admin/guests/_lib/erase-text";
import {
  DELETED_GUEST_EMAIL,
  WALKIN_GUEST_EMAIL,
  displayEmail,
  isDeletedGuestEmail,
  isPlaceholderEmail,
  isSharedGuestEmail,
} from "@/lib/guest-placeholder";

const at = (iso: string) => new Date(iso);

function sample(overrides: Partial<GuestExport> = {}): GuestExport {
  return {
    exportedAt: at("2026-10-08T03:05:00Z"),
    restaurantName: "Gasthaus Alte Mühle",
    guest: {
      firstName: "Jürgen",
      lastName: "Weißmüller",
      email: "j.weissmueller@example.com",
      phone: "+49 176 20000013",
      notes: "Allergie: Nüsse; sitzt gern am Fenster",
      vip: true,
      allergies: "Nüsse",
      marketingConsent: true,
      marketingConsentAt: at("2026-05-01T10:00:00Z"),
      marketingConsentText: "Ich möchte den Newsletter erhalten",
      noShowCount: 1,
      hasAccount: false,
      createdAt: at("2026-05-01T10:00:00Z"),
      updatedAt: at("2026-10-01T16:30:00Z"),
    },
    reservations: [
      {
        date: "2026-10-07",
        time: "19:00:00",
        partySize: 4,
        durationMinutes: 120,
        status: "completed",
        tables: ["W3", "W4"],
        occasion: "Geburtstag",
        notes: 'Sagt "bitte ruhig"',
        customFields: [{ label: "Kinderstuhl", value: "Ja" }],
        source: "online",
        phone: "0172 7654321",
        createdAt: at("2026-10-01T08:15:00Z"),
      },
      {
        date: "2026-06-17",
        time: "12:30:00",
        partySize: 2,
        durationMinutes: 90,
        status: "no_show",
        tables: [],
        occasion: null,
        notes: null,
        customFields: [],
        source: "phone",
        phone: null,
        createdAt: at("2026-06-10T08:15:00Z"),
      },
    ],
    loyaltyCards: [
      {
        cardNumber: "GASH88-0001-6P6M",
        status: "active",
        mode: "stamp",
        rewardTitle: "Ein Hauptgericht gratis",
        stampCount: 7,
        pointsBalance: 0,
        redeemedCount: 1,
        issuedAt: at("2026-07-24T12:00:00Z"),
        lastUsedAt: at("2026-10-07T19:30:00Z"),
        expiresAt: null,
        consentAt: at("2026-07-24T12:00:00Z"),
        consentText: "Ich bin einverstanden, dass meine Angaben für die Treuekarte gespeichert werden.",
        adminNotes: null,
        transactions: [{ createdAt: at("2026-10-07T19:30:00Z"), type: "earn", delta: 1, note: null }],
      },
    ],
    eventSignups: [
      {
        eventTitle: "Weinabend",
        startsAt: at("2026-11-11T18:00:00Z"),
        firstName: "Jürgen",
        lastName: "Weißmüller",
        email: "j.weissmueller@example.com",
        phone: "",
        partySize: 2,
        status: "confirmed",
        notes: null,
        createdAt: at("2026-10-02T09:00:00Z"),
      },
    ],
    vouchers: [],
    resourceBookings: [
      {
        resourceName: "Kegelbahn 1",
        startsAt: at("2026-09-12T17:00:00Z"),
        endsAt: at("2026-09-12T19:00:00Z"),
        partySize: 6,
        status: "completed",
        priceCents: 2450,
        notes: null,
        source: "online",
        createdAt: at("2026-09-01T09:00:00Z"),
      },
    ],
    ...overrides,
  };
}

describe("guest export as CSV", () => {
  const csv = exportAsCsv(sample());
  const lines = csv.replace(/^﻿/, "").split("\r\n");

  it("starts with a byte order mark and uses CRLF and semicolons, for Excel in Germany", () => {
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.includes("\r\n")).toBe(true);
    expect(csv.replace(/\r\n/g, "").includes("\n")).toBe(false);
    expect(lines[0]).toBe("Gespeicherte Daten;Jürgen Weißmüller");
    expect(lines[1]).toBe("Restaurant;Gasthaus Alte Mühle");
  });

  it("has a section for every kind of record", () => {
    for (const title of [
      "Gast",
      "Reservierungen",
      "Treuekarten",
      "Buchungen auf Treuekarten",
      "Anmeldungen zu Veranstaltungen",
      "Buchungen von Aktivitäten",
    ]) {
      expect(lines, title).toContain(title);
    }
  });

  it("writes dates and times the German way, in the restaurant's time zone", () => {
    // 03:05 UTC on 8 October is 05:05 in Berlin (summer time).
    expect(lines[2]).toBe("Exportiert am;08.10.2026 05:05");
    const first = lines[lines.indexOf("Reservierungen") + 2];
    expect(first.startsWith("07.10.2026;19:00;4;120;Abgeschlossen;W3 + W4;0172 7654321;Geburtstag;")).toBe(true);
    expect(csv).not.toMatch(/\d{2}:\d{2}:\d{2}/);
    // 18:00 UTC on 11 November is 19:00 in Berlin (winter time).
    expect(csv).toContain("Weinabend;11.11.2026 19:00;");
  });

  it("quotes what holds a semicolon or a quote", () => {
    expect(csv).toContain('"Allergie: Nüsse; sitzt gern am Fenster"');
    expect(csv).toContain('"Sagt ""bitte ruhig"""');
    expect(csv).toContain("Kinderstuhl: Ja");
  });

  it("words statuses, channels and money in German", () => {
    expect(csv).toContain(";Nicht erschienen;");
    expect(csv).toContain(";Telefon;");
    expect(csv).toContain("Kegelbahn 1;12.09.2026 19:00;12.09.2026 21:00;6;Abgeschlossen;24,50;");
    expect(csv).toContain("GASH88-0001-6P6M;07.10.2026 21:30;Gutschrift;1;");
  });

  it("says so when a section is empty", () => {
    const empty = exportAsCsv(sample({ reservations: [], loyaltyCards: [], eventSignups: [], resourceBookings: [] }));
    const l = empty.split("\r\n");
    expect(l[l.indexOf("Reservierungen") + 1]).toBe("Keine Einträge");
    expect(l[l.indexOf("Treuekarten") + 1]).toBe("Keine Einträge");
  });

  it("never shows a placeholder address", () => {
    const data = sample();
    data.guest.email = "tel-017620000013-weissmueller-juergen@platzeo.invalid";
    data.eventSignups[0].email = DELETED_GUEST_EMAIL;
    expect(exportAsCsv(data)).not.toContain("platzeo.invalid");
    expect(exportAsJson(data)).not.toContain("platzeo.invalid");
    expect(exportAsObject(data).gast.email).toBe("");
  });
});

describe("CSV cells", () => {
  it("keeps a value from being read as a formula", () => {
    expect(csvCell("=HYPERLINK(\"http://x\")")).toBe("\"'=HYPERLINK(\"\"http://x\"\")\"");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell("+cmd|' /C calc'!A0")).toBe("'+cmd|' /C calc'!A0");
    expect(csvCell("-2+3+cmd")).toBe("'-2+3+cmd");
  });

  it("leaves phone numbers and numbers alone", () => {
    expect(csvCell("+49 176 20000013")).toBe("+49 176 20000013");
    expect(csvCell("+49 (0)69 / 123-45")).toBe("+49 (0)69 / 123-45");
    expect(csvCell(-1)).toBe("-1");
    expect(csvCell(null)).toBe("");
    expect(csvCell("Zeile 1\nZeile 2")).toBe('"Zeile 1\nZeile 2"');
  });
});

describe("guest export as JSON", () => {
  it("is valid JSON with German keys and ISO instants", () => {
    const parsed = JSON.parse(exportAsJson(sample()));
    expect(Object.keys(parsed)).toEqual([
      "exportiertAm",
      "restaurant",
      "gast",
      "reservierungen",
      "treuekarten",
      "veranstaltungen",
      "aktivitaeten",
      "gutscheine",
    ]);
    expect(parsed.gast).toMatchObject({ vorname: "Jürgen", nachname: "Weißmüller", newsletter: true, noShows: 1 });
    expect(parsed.reservierungen[0]).toMatchObject({
      datum: "2026-10-07",
      uhrzeit: "19:00",
      personen: 4,
      status: "Abgeschlossen",
      tisch: "W3 + W4",
      anlass: "Geburtstag",
      kanal: "Online",
      zusatzangaben: [{ frage: "Kinderstuhl", antwort: "Ja" }],
    });
    expect(parsed.treuekarten[0].buchungen).toHaveLength(1);
    expect(parsed.aktivitaeten[0].preisEuro).toBe(24.5);
    expect(parsed.exportiertAm).toBe("2026-10-08T03:05:00.000Z");
  });
});

describe("file name of the export", () => {
  it("is German, with the guest's name and the day", () => {
    expect(exportFileName({ firstName: "Anna", lastName: "Schmidt" }, "2026-10-08", "csv")).toBe(
      "Gastdaten_Anna-Schmidt_2026-10-08.csv",
    );
    expect(exportFileName({ firstName: "Jürgen", lastName: "Weißmüller" }, "2026-10-08", "json")).toBe(
      "Gastdaten_Jürgen-Weißmüller_2026-10-08.json",
    );
  });

  it("has a plain form for the header and keeps the real one next to it", () => {
    const header = attachmentHeader({ firstName: "Jürgen", lastName: "Weißmüller" }, "2026-10-08", "csv");
    expect(header).toBe(
      "attachment; filename=\"Gastdaten_Juergen-Weissmueller_2026-10-08.csv\"; filename*=UTF-8''Gastdaten_J%C3%BCrgen-Wei%C3%9Fm%C3%BCller_2026-10-08.csv",
    );
  });

  it("drops what a header or a file system could trip over", () => {
    const name = exportFileName({ firstName: '"><script>', lastName: "O’Connor/..\\x\r\n" }, "2026-10-08", "csv", true);
    expect(name).toBe("Gastdaten_script-OConnorx_2026-10-08.csv");
    expect(exportFileName({ firstName: "", lastName: "" }, "2026-10-08", "csv")).toBe("Gastdaten_Gast_2026-10-08.csv");
    expect(exportFileName({ firstName: "Łukasz", lastName: "Wiśniewski" }, "2026-10-08", "csv", true)).toBe(
      "Gastdaten_Lukasz-Wisniewski_2026-10-08.csv",
    );
  });

  it("formats instants in Berlin time whatever the process zone is", () => {
    expect(germanDateTime(at("2026-12-31T23:30:00Z"))).toBe("01.01.2027 00:30");
    expect(germanDateTime(null)).toBe("");
  });
});

describe("deleted guests", () => {
  it("have one stand-in address that counts as a placeholder and as nobody", () => {
    expect(DELETED_GUEST_EMAIL.endsWith("@platzeo.invalid")).toBe(true);
    expect(isPlaceholderEmail(DELETED_GUEST_EMAIL)).toBe(true);
    expect(displayEmail(DELETED_GUEST_EMAIL)).toBe("");
    expect(isDeletedGuestEmail(" Geloeschter-Gast@platzeo.invalid ")).toBe(true);
    expect(isSharedGuestEmail(DELETED_GUEST_EMAIL)).toBe(true);
    expect(isSharedGuestEmail(WALKIN_GUEST_EMAIL)).toBe(true);
    expect(isSharedGuestEmail("1791416700001@walkin.platzeo.de")).toBe(true);
    // A caller known by phone only is a person.
    expect(isSharedGuestEmail("tel-017620000013-schmidt-anna@platzeo.invalid")).toBe(false);
    expect(isSharedGuestEmail("anna.schmidt@example.com")).toBe(false);
  });

  it("are refused with a sentence that says what is still open", () => {
    expect(
      openBookingsMessage({
        reservations: [{ id: "1", date: "2026-10-12", time: "19:00:00", status: "confirmed" }],
        resourceBookings: 0,
        eventSignups: 0,
      }),
    ).toBe(
      "Dieser Gast hat noch eine offene Reservierung (12.10.2026, 19:00 Uhr). Bitte stornieren Sie diese zuerst oder schließen Sie sie ab, danach können Sie den Gast löschen.",
    );
    const many = openBookingsMessage({
      reservations: [
        { id: "1", date: "2026-10-12", time: "19:00:00", status: "confirmed" },
        { id: "2", date: "2026-10-13", time: "19:00:00", status: "pending" },
        { id: "3", date: "2026-10-14", time: "19:00:00", status: "pending" },
        { id: "4", date: "2026-10-15", time: "19:00:00", status: "pending" },
      ],
      resourceBookings: 2,
      eventSignups: 1,
    });
    expect(many).toContain("4 offene Reservierungen (12.10.2026, 19:00 Uhr; 13.10.2026, 19:00 Uhr; 14.10.2026, 19:00 Uhr und 1 weitere)");
    expect(many).toContain(", 2 offene Buchungen von Aktivitäten und eine Anmeldung zu einer kommenden Veranstaltung.");
  });
});
