/** The restaurant's own words in a guest mail: what is refused, and what a guest's name cannot do. */
import { describe, expect, it } from "vitest";
import { bookingConfirmedHtml } from "@/lib/email/templates";
import { guestTyped } from "@/lib/email/guest-typed";
import { ownTextProblem } from "@/lib/events/mail/guest-texts/rules";

describe("saving an own text", () => {
  it("takes the placeholders of both languages and refuses everything else in braces", () => {
    expect(ownTextProblem("Liebe/r {Name}, bis {datum} um { Uhrzeit } zu {Personen}.")).toBeNull();
    expect(ownTextProblem("Dear {name}, {date} at {time} for {guests}")).toBeNull();
    expect(ownTextProblem("Tisch {Tisch}")).toContain("{Tisch}");
    expect(ownTextProblem("Hallo {Name")).toContain("geschweifte Klammer");
  });

  it("takes links with https only", () => {
    expect(ownTextProblem("Karte: https://rosmarin.example/karte")).toBeNull();
    for (const link of ["http://rosmarin.example", "ftp://rosmarin.example", "Javascript://x"]) {
      expect(ownTextProblem(`Karte: ${link}`), link).toContain("https://");
    }
  });
});

describe("an address that looks like another one", () => {
  it("is refused: user names, passwords, backslashes and marks that turn the text around", () => {
    for (const link of ["https://sparkasse.de@boese.example", "https://a:b@boese.example/x", "https://sparkasse.de\\@boese.example"]) {
      expect(ownTextProblem(`Hier: ${link}`), link).toContain("Zugangsdaten");
    }
    for (const mark of ["\u202e", "\u200f", "\u2066"]) expect(ownTextProblem(`Karte ${mark}ed.xyz`)).toContain("Schreibrichtung");
    expect(ownTextProblem("Fragen an hallo@rosmarin.example, Karte: https://rosmarin.example/karte?an=a@b")).toBeNull();
  });
});

describe("what a guest typed", () => {
  /** What mail programs link by themselves: a word, a dot and a letter, or a scheme. */
  const LINKED = /[\p{L}\p{N}][.\u3002\uff0e\uff61]\p{L}|:\/\//u;

  it("becomes no link in a mail program and stays readable", () => {
    for (const typed of ["www.example.de", "https://example.de/x", "Gewinn auf ex\u200b.\u200bample.com", "例え。jp", "http://1.2.3.4/x", "a@b.example.de"]) {
      expect(guestTyped(typed), typed).not.toMatch(LINKED);
    }
    expect(guestTyped("J.R. Müller-Lüdenscheidt")).toBe("J. R. Müller-Lüdenscheidt");
    expect(guestTyped("Dr. Anna O'Neill 3.5")).toBe("Dr. Anna O'Neill 3.5");
    expect(guestTyped("Zeile 1\nZeile 2")).toBe("Zeile 1\nZeile 2");
  });
});

describe("an own text in the mail", () => {
  const mail = (above: string, guestName = "Anna Becker") =>
    bookingConfirmedHtml({
      lang: "de",
      guestName,
      restaurantName: "Rosmarin",
      restaurantAddress: "Hauptstr. 1",
      restaurantPhone: "",
      date: "Freitag, 15. Januar 2027",
      time: "19:00",
      partySize: 4,
      own: { above, below: "" },
    });

  it("fills the placeholders and links an address without the full stop after it", () => {
    const html = mail("Hallo {Name},\nbis {Datum}, {Uhrzeit} Uhr, zu {Personen}: https://rosmarin.example/karte.");
    expect(html).toContain("Hallo Anna Becker,<br>bis Freitag, 15. Januar 2027, 19:00 Uhr, zu 4:");
    expect(html).toContain('href="https://rosmarin.example/karte"');
  });

  it("shows markup as text and makes no link of what a guest calls themselves", () => {
    const html = mail('<b>Hallo</b> {Name} "', "https://boese.example <img src=x>");
    expect(html).toContain("&lt;b&gt;Hallo&lt;/b&gt;");
    expect(html).not.toContain("<img src=x>");
    expect(html).not.toContain('href="https://boese.example');
  });
});
