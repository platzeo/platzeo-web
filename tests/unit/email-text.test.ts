/**
 * The text part of a mail (lib/email/text.ts) and what the templates put
 * into the footer and the header of event and activity mails.
 */
import { describe, expect, it } from "vitest";
import { decodeEntities, htmlToText } from "@/lib/email/text";
import {
  bookingConfirmedHtml,
  bookingVerificationHtml,
  eventSignupConfirmedHtml,
  resourceBookingConfirmedHtml,
} from "@/lib/email/templates";

const reservation = {
  lang: "de" as const,
  guestName: "Erika Müller",
  restaurantName: "Weinstube Rebstock",
  restaurantAddress: "Kirchgasse 3, 65185 Wiesbaden",
  restaurantPhone: "0611 123456",
  date: "Freitag, 16. Oktober 2026",
  time: "19:00",
  partySize: 4,
  manageUrl: "https://weinstube-rebstock.platzeo.de/manage?token=abc&x=1",
  notes: "Ein Kinderstuhl, bitte.\nFensterplatz <wenn möglich>",
};

describe("decodeEntities", () => {
  it("decodes what the templates write", () => {
    expect(decodeEntities("Best&auml;tigung &amp; W&uuml;nsche &ndash; Stra&szlig;e &#39;x&#39; &#x41;")).toBe(
      "Bestätigung & Wünsche – Straße 'x' A",
    );
  });

  it("leaves an unknown entity alone", () => {
    expect(decodeEntities("&nosuch; &amp;")).toBe("&nosuch; &");
  });
});

describe("htmlToText", () => {
  const text = htmlToText(bookingConfirmedHtml(reservation));

  it("has no markup, no style sheet and no comment left", () => {
    expect(text).not.toMatch(/<\/?(p|td|tr|table|a|strong|span|h1|br|img|html|body)/i);
    expect(text).not.toContain("<!");
    expect(text).not.toContain("pz-pad");
    expect(text).not.toContain("[if mso]");
    expect(text).not.toMatch(/&[a-z]+;/);
  });

  it("keeps what the guest needs, one fact per line", () => {
    const lines = text.split("\n");
    expect(lines).toContain("Ihre Reservierung ist bestätigt");
    expect(lines).toContain("Guten Tag Erika Müller,");
    expect(lines).toContain("Freitag, 16. Oktober 2026, 19:00 Uhr");
    expect(lines).toContain("Kirchgasse 3, 65185 Wiesbaden");
    // The guest's own words, with what looked like a tag intact.
    expect(text).toContain("Fensterplatz <wenn möglich>");
  });

  it("writes a link out with its address, and a phone number once", () => {
    expect(text).toContain("Reservierung verwalten: https://weinstube-rebstock.platzeo.de/manage?token=abc&x=1");
    expect(text).toContain("unter 0611 123456.");
    expect(text).not.toContain("tel:");
  });

  it("never has two empty lines in a row and ends with one line break", () => {
    expect(text).not.toMatch(/\n\n\n/);
    expect(text.endsWith("\n")).toBe(true);
    expect(text.startsWith("\n")).toBe(false);
  });

  it("writes the address of a button once when the mail repeats it as text", () => {
    const verify = htmlToText(
      bookingVerificationHtml({
        lang: "en",
        guestName: "Erika Müller",
        restaurantName: "Hafenküche",
        verifyUrl: "https://hafenkueche.platzeo.de/verify?token=t1",
        date: "Friday, 16 October 2026",
        time: "19:00",
        partySize: 2,
      }),
    );
    expect(verify).toContain("Confirm reservation: https://hafenkueche.platzeo.de/verify?token=t1");
    expect(verify).toContain("Please confirm your reservation");
  });
});

describe("mails about events and activities", () => {
  const event = eventSignupConfirmedHtml({
    lang: "de",
    guestName: "Erika Müller",
    restaurantName: "Weinstube Rebstock",
    restaurantPhone: "0611 123456",
    eventTitle: "Weinprobe",
    date: "Freitag, 16. Oktober 2026",
    time: "19:00",
    partySize: 2,
  });
  const activity = resourceBookingConfirmedHtml({
    lang: "en",
    guestName: "Erika Müller",
    restaurantName: "Alte Mühle",
    restaurantPhone: "",
    resourceName: "Kegelbahn",
    date: "Friday, 16 October 2026",
    time: "19:00",
    endTime: "20:00",
    partySize: 6,
    priceCents: 0,
    manageUrl: "https://alte-muehle.platzeo.de/manage?token=t&kind=resource",
    pending: false,
  });

  it("do not say the mail is about a reservation", () => {
    expect(event).toContain("weil eine Anmeldung zu einer Veranstaltung in Ihrem Namen erstellt wurde");
    expect(event).not.toContain("weil eine Reservierung in Ihrem Namen");
    expect(activity).toContain("because a booking was made in your name");
    expect(activity).not.toContain("because a reservation was made in your name");
  });

  it("show the logo as a PNG, with a size and an alt text", () => {
    expect(event).toMatch(/<img src="[^"]*\/logos\/platzeo-header\.png" alt="platzeo" width="131" height="34"/);
    expect(event).not.toContain(".svg");
  });
});
