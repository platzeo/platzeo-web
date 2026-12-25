/**
 * Platzeo's own legal pages (/agb, /datenschutz, /impressum) say what the
 * owner approved on 2026-10-14 and 2026-10-15, and the mail footer names
 * the country in the mail's language. The pages are rendered without the
 * marketing shell (navigation and footer need the app router) and read as
 * text, the way a visitor reads them.
 */
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { htmlToText } from "@/lib/email/text";
import { bookingConfirmedHtml } from "@/lib/email/templates";
import AgbPage from "@/app/agb/page";
import DatenschutzPage from "@/app/datenschutz/page";
import ImpressumPage from "@/app/impressum/page";
import { BOOKING_EVENTS_MONTHS } from "@/components/marketing/privacy-facts";
import { PLAN_LIST, RESERVATION_PACK } from "@/lib/billing/plans";
import { GUEST_RETENTION_MONTHS } from "@/lib/guests/retention-period";

vi.mock("@/components/marketing/marketing-page", () => ({
  MarketingPageShell: ({ children }: { children: ReactNode }) => createElement("main", null, children),
}));
vi.mock("@/components/marketing/page-shell", () => ({
  PageHeader: ({ title, subtitle }: { title: string; subtitle?: string }) =>
    createElement("header", null, createElement("h1", null, title), subtitle ? createElement("p", null, subtitle) : null),
}));

function render(page: () => ReactNode): { html: string; text: string } {
  const html = renderToStaticMarkup(createElement(page));
  const text = htmlToText(html).replace(/­/g, "").replace(/\s+/g, " ");
  return { html, text };
}

const agb = render(AgbPage);
const privacy = render(DatenschutzPage);
const imprint = render(ImpressumPage);

describe("the word for a loyalty reward (S2FP-2)", () => {
  it("is Belohnung on the terms and the privacy page, never Prämie", () => {
    expect(agb.text).not.toMatch(/Prämie/);
    expect(privacy.text).not.toMatch(/Prämie/);
    expect(agb.text).toContain("bereits verdiente Belohnungen können noch");
    expect(privacy.text).toContain("Ihren Stand und die Belohnung.");
    expect(privacy.text).toContain("Ihren Stand, die Belohnung und die Gültigkeit.");
  });
});

describe("links to the own site (V2A-106)", () => {
  it("are relative on all three pages", () => {
    for (const { html } of [agb, privacy, imprint]) {
      expect(html).not.toMatch(/href="https?:\/\/(www\.)?platzeo\.de/);
    }
    expect(agb.html).toContain('href="/preise"');
    expect(agb.html).toContain('href="/datenschutz"');
    expect(privacy.html).toContain('href="/datenschutz"');
  });
});

describe("the three sentences of S3CI-03 on /datenschutz", () => {
  it("Google Wallet gets a card only after the guest's tap", () => {
    expect(privacy.text).toContain(
      "Wählen Sie „Zu Google Wallet hinzufügen“, übermitteln wir ein Kartenobjekt an Google (Google Wallet API) und leiten Sie zu Google weiter.",
    );
    expect(privacy.text).toContain("Solange Sie diese Schaltfläche nicht wählen, erhält Google keine Daten Ihrer Karte.");
    expect(privacy.text).not.toContain("beim Ausstellen einer Treuekarte und bei jeder Änderung");
  });

  it("the statistics events are deleted after 13 months", () => {
    expect(BOOKING_EVENTS_MONTHS).toBe(13);
    expect(privacy.text).toContain("Die Ereignisse werden nach 13 Monaten automatisch gelöscht.");
    expect(privacy.text).toContain("Ereignisse der Nutzungsstatistik (Abschnitt 14): 13 Monate, danach werden sie automatisch gelöscht");
    expect(privacy.text).not.toContain("bis zur Löschung des Restaurant-Accounts");
  });

  it("an unused loyalty card no longer keeps its guest", () => {
    expect(privacy.text).toContain(
      `Ausgenommen sind Gäste mit einem Gästekonto, solange das Konto besteht. Eine Treuekarte zählt wie ein Besuch, wenn sie ausgegeben, gestempelt oder eingelöst wurde; eine Karte, die ${GUEST_RETENTION_MONTHS} Monate lang nicht genutzt wurde, hält die Daten nicht länger.`,
    );
    expect(privacy.text).toContain("(mit Gästekonto: solange es besteht; die Nutzung einer Treuekarte zählt als Besuch)");
    expect(privacy.text).not.toMatch(/aktive[rn]? Treuekarte/);
  });
});

describe("the contract on /agb", () => {
  it("names the plans as they are sold, bills monthly and pauses instead of locking", () => {
    expect(agb.text).toContain(`Tarif (${PLAN_LIST.map((p) => p.name).join(", ")})`);
    expect(agb.text).toContain(`Paketen zu je ${RESERVATION_PACK.size} Reservierungen`);
    expect(agb.text).toContain("Die Abrechnung erfolgt monatlich im Voraus.");
    expect(agb.text).toContain("jederzeit zum Ende des laufenden Abrechnungszeitraums kündigen");
    expect(agb.text).toContain("ist der Anbieter berechtigt, die Online-Reservierung des Kunden zu pausieren");
    expect(agb.text).not.toMatch(/Kette|jährlich|Jahrestarif|sperren|Sperrung/);
  });
});

describe("the services named on /datenschutz", () => {
  it("are the ones that get personal data", () => {
    for (const service of ["Apple Push Notification service", "Google Wallet API", "Firebase Cloud Messaging", "Stripe Payments Europe"]) {
      expect(privacy.text, service).toContain(service);
    }
  });
});

describe("push notifications and browser storage on /datenschutz (S2SC-03, V2A-102)", () => {
  it("says that the staff app's device token comes from and goes through Google's Firebase Cloud Messaging", () => {
    expect(privacy.text).toContain(
      "Wir speichern dieses Push-Token je Gerät und senden Benachrichtigungen über Firebase Cloud Messaging an das Gerät",
    );
    expect(privacy.text).toContain("löschen wir das Push-Token.");
    // The staff app (lib/push.ts, sync) registers the token right after the
    // login, before it checks or asks for the notification permission
    // (S4V-LEGAL-1): the text must not tie the token to that permission.
    expect(privacy.text).toContain(
      "Nach der Anmeldung erhält die App vom Dienst Firebase Cloud Messaging von Google ein Push-Token für das Gerät, auch wenn Benachrichtigungen auf dem Gerät nicht erlaubt sind.",
    );
    expect(privacy.text).not.toContain("Erlauben Sie Benachrichtigungen auf dem Gerät");
    // Push is set up in production: the text no longer says "if".
    expect(privacy.text).not.toContain("Sofern Push-Benachrichtigungen für die Staff-App eingerichtet sind");
  });

  it("names the drafts the booking form and the sign-up keep in the browser", () => {
    expect(privacy.text).toContain("speichert das Buchungsformular dort außerdem einen Entwurf Ihrer Eingaben");
    expect(privacy.text).toContain(
      "Auch das Formular zur Registrierung eines Restaurants speichert im SessionStorage einen Entwurf Ihrer Eingaben (Vor- und Nachname, E-Mail-Adresse, Name des Restaurants und Adresse der Buchungsseite, nicht aber das Passwort).",
    );
  });
});

describe("the brand in running text (V2A-107)", () => {
  it("is written platzeo on the privacy page", () => {
    expect(privacy.text).not.toMatch(/\bPlatzeo\b/);
  });
});

describe("the Impressum (M-025)", () => {
  it("names the partners, the person responsible, the register, the VAT id and the branch", () => {
    expect(imprint.text).toContain("Vertreten durch die Gesellschafter Linus Rath und Leon Blume.");
    expect(imprint.text).toContain("Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV Linus Rath Weingärten 22, 31134 Hildesheim");
    expect(imprint.text).toContain("nicht im Gesellschaftsregister eingetragen");
    expect(imprint.text).toContain("Umsatzsteuer-Identifikationsnummer nach § 27a UStG haben wir beantragt; sie ist uns noch nicht zugeteilt.");
    expect(imprint.text).toContain("Zweigstelle Rath & Blume GbR Am Dornbusch 23 23730 Altenkrempe");
    // Contact details stay.
    expect(imprint.text).toContain("Telefon: +49 5121 9570705");
    expect(imprint.text).toContain("E-Mail: hallo@platzeo.de");
    // No placeholder number.
    expect(imprint.text).not.toMatch(/DE ?X{3,}|DE ?\d{9}|\[.*\]/);
  });
});

describe("the mail footer", () => {
  const mail = {
    guestName: "Erika Müller",
    restaurantName: "Neue Stube",
    restaurantAddress: "",
    restaurantPhone: "",
    date: "Freitag, 16. Oktober 2026",
    time: "19:00",
    partySize: 4,
  };

  it("names the country in the mail's language", () => {
    const de = htmlToText(bookingConfirmedHtml({ ...mail, lang: "de" })).replace(/\s+/g, " ");
    expect(de).toContain("31134 Hildesheim, Deutschland");
    expect(de).not.toContain("Germany");
    const en = htmlToText(bookingConfirmedHtml({ ...mail, lang: "en" })).replace(/\s+/g, " ");
    expect(en).toContain("31134 Hildesheim, Germany");
  });
});
