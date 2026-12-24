/**
 * Reading a restaurant's export from another system (lib/import): separators,
 * encodings, Excel cells, dates, and which guest a row belongs to.
 */
import { describe, expect, it } from "vitest";
import { mappingProblem, recognise } from "@/lib/import/columns";
import { additions, GuestIndex, standInEmail, type KnownGuest } from "@/lib/import/match";
import { readTable } from "@/lib/import/read-file";
import { readRows, type GoodRow, type RowGuest } from "@/lib/import/rows";
import { cleanPhone, parseDate, parseTime, slashOrder, splitName } from "@/lib/import/values";
import { WALKIN_GUEST_EMAIL } from "@/lib/guest-placeholder";
import { buildZip } from "@/lib/zip";

const utf8 = (text: string) => new TextEncoder().encode(text);
const latin1 = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const NOW = new Date("2026-06-15T10:00:00Z");

describe("reading a file", () => {
  it.each([
    ["semicolons", ";"],
    ["commas", ","],
    ["tabs", "\t"],
  ])("reads %s, quotes and line breaks inside a cell", (_, s) => {
    const table = readTable(utf8(`Name${s}E-Mail${s}Notiz\r\n"Schmidt, Anna"${s}anna@example.com${s}"Fenster; ""ruhig""\nHund"\r\n`));
    expect(table.header).toEqual(["Name", "E-Mail", "Notiz"]);
    expect(table.rows).toEqual([{ line: 2, cells: ["Schmidt, Anna", "anna@example.com", 'Fenster; "ruhig"\nHund'] }]);
  });

  it.each([
    ["UTF-8", utf8("Vorname;Nachname\nJürgen;Weiß")],
    ["UTF-8 with a mark", utf8("\uFEFFVorname;Nachname\nJürgen;Weiß")],
    ["Windows-1252", latin1("Vorname;Nachname\nJürgen;Weiß")],
  ])("reads umlauts in %s", (_, bytes) => {
    expect(readTable(bytes)).toMatchObject({ header: ["Vorname", "Nachname"], rows: [{ cells: ["Jürgen", "Weiß"] }] });
  });

  it("finds the header below a title and takes our own export back", () => {
    const table = readTable(utf8("Gästeliste\r\n\r\nVorname;Telefon\r\n'=1+1;'+49 176 1\r\n"));
    expect(table.header).toEqual(["Vorname", "Telefon"]);
    expect(table.rows).toEqual([{ line: 4, cells: ["=1+1", "+49 176 1"] }]);
  });

  it("reads the first sheet of an Excel file with its dates and times", () => {
    const cell = (ref: string, s: number, v: string) => `<c r="${ref}" s="${s}"><v>${v}</v></c>`;
    const file = buildZip([
      { name: "xl/workbook.xml", content: '<workbook><sheets><sheet name="A" sheetId="1" r:id="rId7"/></sheets></workbook>' },
      { name: "xl/_rels/workbook.xml.rels", content: '<Relationships><Relationship Id="rId7" Target="worksheets/liste.xml"/></Relationships>' },
      { name: "xl/styles.xml", content: '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="hh:mm"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/></cellXfs></styleSheet>' },
      { name: "xl/sharedStrings.xml", content: "<sst><si><t>Datum</t></si><si><t>Uhrzeit</t></si><si><r><t>Per</t></r><r><t>sonen</t></r></si><si><t>Name</t></si><si><t>M&#252;ller &amp; Co</t></si></sst>" },
      {
        name: "xl/worksheets/liste.xml",
        content: `<worksheet><sheetData><row r="1">${[0, 1, 2, 3].map((i) => `<c r="${"ABCD"[i]}1" t="s"><v>${i}</v></c>`).join("")}</row><row r="3">${cell("A3", 1, "46380")}${cell("B3", 2, "0.8125")}<c r="D3" t="s"><v>4</v></c></row></sheetData></worksheet>`,
      },
    ]);
    expect(readTable(file)).toEqual({
      header: ["Datum", "Uhrzeit", "Personen", "Name"],
      rows: [{ line: 3, cells: ["2026-12-24", "19:30", "", "Müller & Co"], numbers: [] }],
    });
  });

  it.each([
    ["at the end of the file", 'Name;Ort\nA;B\n"Weber;Bonn\nC;D\n', 3],
    ["before another quote", 'Name;Ort\n"Weber;Bonn\nC;D\n"Schmidt";Kiel\n', 2],
    ["with a hint for Excel in front", 'sep=;\nName;Ort\n"Weber;Bonn\n', 3],
  ])("names the line of a quote that is never closed, %s", (_, csv, line) => {
    expect(() => readTable(utf8(csv))).toThrow(expect.objectContaining({ line }));
  });

  it("refuses what is no table", () => {
    expect(() => readTable(utf8("%PDF-1.7 …"))).toThrow();
    expect(() => readTable(Uint8Array.from([0x50, 0x4b, 3, 4, 1, 2, 3]))).toThrow();
  });
});

describe("columns", () => {
  it("knows a plain German list and the documented resmio columns", () => {
    expect(recognise(["Vorname", "Name", "E-Mail-Adresse", "Mobil", "Geburtstag"])).toEqual({
      kind: "guests",
      mapping: ["firstName", "lastName", "email", "phone", null],
      preset: null,
    });
    expect(recognise(["day", "time", "number", "name", "phone", "notes", "comment", "status"])).toEqual({
      kind: "reservations",
      mapping: ["date", "time", "partySize", "name", "phone", "reservationNotes", "reservationNotes", "status"],
      preset: "resmio",
    });
    expect(mappingProblem("reservations", ["date", "name"])).toMatch(/Personen/);
  });
});

describe("values", () => {
  it.each([
    ["24.12.2026", "2026-12-24", null],
    ["Do., 24.12.26 19:30 Uhr", "2026-12-24", "19:30"],
    ["24. Dezember 2026", "2026-12-24", null],
    ["Dec 24, 2026 7:30 PM", "2026-12-24", "19:30"],
    ["2026-12-24 19:30:00", "2026-12-24", "19:30"],
    ["2026-07-01T17:30:00Z", "2026-07-01", "19:30"],
  ])("reads the date %s", (text, date, time) => expect(parseDate(text)).toEqual({ date, time }));

  it("does not guess a day that does not exist", () => {
    expect(parseDate("31.02.2026")).toBeNull();
    expect(parseDate("24.12.")).toBeNull();
    expect(parseTime("25:00")).toBeNull();
  });

  it("tells day first from month first by the whole column", () => {
    expect(slashOrder(["03/04/2026", "12/24/2026"])).toEqual({ order: "mdy", open: null });
    expect(slashOrder(["03/04/2026", "24/12/2026"])).toEqual({ order: "dmy", open: null });
    // Nothing decides: somebody has to say it. 05/05 and 24.12. need no answer.
    expect(slashOrder(["05/05/2026", "Fr 03/04/2026 19:00"])).toEqual({ order: null, open: "03/04/2026" });
    expect(slashOrder(["05/05/2026", "24.12.2026"])).toEqual({ order: null, open: null });
    expect(parseDate("03/04/2026", "mdy")?.date).toBe("2026-03-04");
  });

  it("repairs what a spreadsheet did to a phone number", () => {
    expect(cleanPhone("491761234567")).toBe("+491761234567");
    expect(cleanPhone("1761234567")).toBe("01761234567");
    expect(cleanPhone("+49 (0) 40 123456")).toBe("+49 40 123456");
    expect(cleanPhone("4,91761E+11")).toBeNull();
    // Landlines only when the cell was a number: "4567890" in a text has its reason.
    expect(cleanPhone("69123456", true)).toBe("069123456");
    expect(cleanPhone("4969123456", true)).toBe("04969123456");
    expect(cleanPhone("496912345678", true)).toBe("+496912345678");
    expect(cleanPhone("69123456")).toBe("69123456");
    expect(cleanPhone("4567890", true)).toBe("4567890");
  });

  it("splits a name in one column", () => {
    expect(splitName("Schmidt, Anna")).toEqual({ firstName: "Anna", lastName: "Schmidt" });
    expect(splitName("Frau Dr. Eva van der Berg")).toEqual({ firstName: "Dr. Eva", lastName: "van der Berg" });
    expect(splitName("M. Müller")).toEqual({ firstName: "M.", lastName: "Müller" });
  });
});

describe("rows", () => {
  it("leaves out what cannot be imported and says why", async () => {
    const table = readTable(
      utf8(
        [
          "Datum;Uhrzeit;Personen;Name;E-Mail;Status",
          "01.07.2026;19:00;4;Anna Schmidt;ANNA@example.com;Bestätigt",
          "14.06.2026;19:00;2;Gestern;;",
          "02.07.2026;19:00;2;Weg;;Storniert",
          "02.07.2026;abends;2;Paul;;",
          "02.07.2026;19:00;;Paul;;",
          "02.07.2026;19:00;2;Paul;paul@;",
          "30.06.2026;18:00;2;Nur Name;;",
        ].join("\n"),
      ),
    );
    const { kind, mapping } = recognise(table.header);
    const read = await readRows(table, kind, mapping, NOW);
    expect(read.good.map((r) => [r.line, r.guest.email, r.reservation?.date])).toEqual([
      [8, null, "2026-06-30"],
      [2, "anna@example.com", "2026-07-01"],
    ]);
    expect(read).toMatchObject({ past: 1, ended: 1 });
    expect(read.problems.map((p) => [p.line, p.reason])).toEqual([
      [5, "Die Uhrzeit ist nicht lesbar."],
      [6, "Die Personenzahl fehlt oder ist ungültig."],
      [7, "Die E-Mail-Adresse ist ungültig."],
    ]);
  });

  it("takes a newsletter consent only with its date", async () => {
    const table = readTable(utf8("Name;E-Mail;Newsletter;Opt-in-Date\nA B;a@example.com;ja;01.02.2025\nC D;c@example.com;ja;\nE F;e@example.com;nein;01.02.2025"));
    const { mapping } = recognise(table.header);
    const read = await readRows(table, "guests", mapping, NOW);
    expect(read.good.map((r) => r.guest.consentAt?.toISOString() ?? null)).toEqual(["2025-01-31T23:00:00.000Z", null, null]);
    expect(read.consentWithoutDate).toBe(1);
  });
});

describe("matching guests", () => {
  const known = (id: string, over: Partial<KnownGuest>): KnownGuest => ({ id, firstName: "Anna", lastName: "Schmidt", email: `${id}@example.com`, phone: null, notes: null, ...over });
  const row = (over: Partial<RowGuest>): GoodRow => ({
    line: 2,
    reservation: null,
    guest: { firstName: "Anna", lastName: "Schmidt", email: null, phone: "", notes: "", consentAt: null, ...over },
  });
  const index = new GuestIndex([
    known("mail", { phone: "0171 1111111" }),
    known("caller", { email: "tel-01722222222-weber-paul@platzeo.invalid", firstName: "Paul", lastName: "Weber", phone: "0172 2222222" }),
    known("walkin", { email: WALKIN_GUEST_EMAIL, firstName: "Walk-in", phone: "0173 3333333" }),
  ]);

  it("goes by address, then by phone in any notation", () => {
    expect(index.find(row({ email: "mail@example.com", firstName: "Peter" }))?.id).toBe("mail");
    expect(index.find(row({ phone: "+49 171 1111111" }))?.id).toBe("mail");
    expect(index.find(row({ email: "paul@example.com", firstName: "P.", lastName: "Weber", phone: "+491722222222" }))?.id).toBe("caller");
  });

  it("keeps two people of one number apart, and nobody becomes the walk-in guest", () => {
    expect(index.find(row({ phone: "0171 1111111", firstName: "Peter" }))).toBeNull();
    expect(index.find(row({ phone: "0171 1111111", email: "other@example.com" }))).toBeNull();
    expect(index.find(row({ phone: "0173 3333333", firstName: "Walk-in", lastName: "" }))).toBeNull();
  });

  it("takes nobody when a number and a name fit two guests, and the exact name when there is one", () => {
    const two = new GuestIndex([
      known("andrea", { firstName: "Andrea", phone: "0171 5550000" }),
      known("anna", { firstName: "Anna", phone: "0171 5550000" }),
    ]);
    const short = row({ firstName: "A.", phone: "0171 5550000" });
    expect(two.find(short)).toBeNull();
    expect(two.isAmbiguous(short)).toBe(true);
    expect(two.find(row({ phone: "0171 5550000" }))?.id).toBe("anna");
  });

  it("keeps names in another script apart", () => {
    const reservation = { date: "2026-07-01", time: "19:00", partySize: 2, duration: null, status: "confirmed" as const, occasion: null, notes: null };
    const key = (firstName: string, lastName: string, phone = "") => standInEmail({ ...row({ firstName, lastName, phone }), reservation });
    expect(key("Иван", "Петров")).not.toBe(key("Олег", "Петров"));
    expect(key("Иван", "Петров", "0171 1111111")).not.toBe(key("Олег", "Петров", "0171 1111111"));
    expect(key("Иван", "Петров")).toBe(key("иван", "ПЕТРОВ"));
    expect(key("Anna", "Meier", "0171 1111111")).toBe("tel-01711111111-meier-anna@platzeo.invalid");
  });

  it("fills gaps and adds notes once, and changes nothing that is there", () => {
    const guest = known("mail", { notes: "Sitzt gern am Fenster." });
    const incoming = row({ firstName: "Anne", phone: "0171 1", notes: "Allergie: Nüsse" }).guest;
    const patch = additions(guest, incoming);
    expect(patch).toEqual({ phone: "0171 1", notes: "Sitzt gern am Fenster.\nAllergie: Nüsse" });
    expect(additions({ ...guest, ...patch }, incoming)).toEqual({});
  });
});
