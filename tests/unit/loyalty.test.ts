import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  cardProgress,
  effectiveCardStatus,
  isUuid,
  mainRewardCost,
  maxCorrection,
  visitAmount,
} from "@/lib/loyalty/card-state";
import { matchesCard } from "@/lib/loyalty/card-search";
import { CSV_BOM, buildCardsCsv, buildCsv, csvCell, neutraliseCsvCell } from "@/lib/loyalty/csv";
import { addMonthsStr, defaultExpiry, expiryInstant } from "@/lib/loyalty/expiry";
import {
  getLoyaltyStrings,
  guestLangFromHeader,
  guestUnitNames,
  resolveGuestLang,
} from "@/lib/loyalty/guest-i18n";
import { isUniqueViolation, validationAnswer } from "@/lib/loyalty/messages";
import { isAppleWalletConfigured, isGoogleWalletConfigured } from "@/lib/loyalty/wallet-config";
import { guestLoyaltyCardIssuedHtml } from "@/lib/email/templates";

const points = { mode: "points" as const, stampsRequired: 10, pointsPerVisit: 10, rewardPointsCost: 100 };
const stamps = { mode: "stamp" as const, stampsRequired: 10, pointsPerVisit: 1, rewardPointsCost: 0 };

describe("csv export of the card list (AC-108)", () => {
  it("turns every cell a spreadsheet would run as a formula into text", () => {
    for (const hostile of ["=cmd|' /C calc'!A0", "@SUM(1+1)", "+49 40 123", "-1+1", "\t=1+1", "\r=1+1", "  =1+1"]) {
      expect(neutraliseCsvCell(hostile).startsWith("'")).toBe(true);
    }
    expect(neutraliseCsvCell("Anna")).toBe("Anna");
    expect(neutraliseCsvCell("a=b")).toBe("a=b");
    expect(neutraliseCsvCell(null)).toBe("");
    // Numbers the app writes itself stay numbers, also negative ones.
    expect(neutraliseCsvCell(-5)).toBe("-5");
  });

  it("quotes every cell and doubles quotes", () => {
    expect(csvCell('-1+1;"quote",komma')).toBe(`"'-1+1;""quote"",komma"`);
    expect(csvCell("Zeile 1\nZeile 2")).toBe('"Zeile 1\nZeile 2"');
  });

  it("writes what German Excel opens by double click: BOM, semicolons, CRLF", () => {
    const csv = buildCsv([
      ["a", "b"],
      ["Öztürk", 3],
    ]);
    expect(csv.startsWith(CSV_BOM)).toBe(true);
    expect(csv).toBe(`${CSV_BOM}"a";"b"\r\n"Öztürk";"3"\r\n`);
  });

  it("exports the card list with German headers and the shown status", () => {
    const csv = buildCardsCsv(
      [
        {
          cardNumber: "HAFES0-0012-4HF5",
          firstName: "=cmd|' /C calc'!A0",
          lastName: "Weißmüller",
          email: null,
          phone: "=1+1",
          status: "expired",
          balance: 5,
          redeemedCount: 0,
          issuedAt: "2026-10-08T10:00:00.000Z",
          lastUsedAt: null,
          expiresAt: null,
          adminNotes: "@note",
        },
      ],
      { unit: "Seemeilen", formatDay: () => "08.10.2026" },
    );
    const [header, row] = csv.slice(1).trimEnd().split("\r\n");
    expect(header).toBe(
      '"Kartennummer";"Vorname";"Nachname";"E-Mail";"Telefon";"Status";"Seemeilen";"Eingelöst";"Ausgegeben am";"Zuletzt genutzt am";"Gültig bis";"Interne Notiz"',
    );
    expect(row).toBe(
      `"HAFES0-0012-4HF5";"'=cmd|' /C calc'!A0";"Weißmüller";"";"'=1+1";"Abgelaufen";"5";"0";"08.10.2026";"";"";"'@note"`,
    );
  });
});

describe("card search (AC-104)", () => {
  const hostRow = { cardNumber: "HAFES0-0008-GNY4", firstName: "Lukas", lastName: "Weber", email: null, phone: null, adminNotes: null };
  it("does not fail on rows without e-mail and phone (role without the export permission)", () => {
    expect(matchesCard(hostRow, "Weber")).toBe(true);
    expect(matchesCard(hostRow, "lukas web")).toBe(true);
    expect(matchesCard(hostRow, "example.com")).toBe(false);
  });
  it("finds a card number typed without dashes and in any case", () => {
    expect(matchesCard(hostRow, "hafes00008")).toBe(true);
    expect(matchesCard(hostRow, "0008-gny4")).toBe(true);
  });
});

describe("card state", () => {
  const now = new Date("2026-10-08T12:00:00Z");
  it("shows a card past its date as expired whatever the row says (AC-116)", () => {
    expect(effectiveCardStatus({ status: "active", expiresAt: "2026-10-01T21:59:59Z" }, now)).toBe("expired");
    expect(effectiveCardStatus({ status: "active", expiresAt: "2026-12-31T22:59:59Z" }, now)).toBe("active");
    expect(effectiveCardStatus({ status: "active", expiresAt: null }, now)).toBe("active");
    expect(effectiveCardStatus({ status: "blocked", expiresAt: "2026-10-01T21:59:59Z" }, now)).toBe("blocked");
    expect(effectiveCardStatus({ status: "expired", expiresAt: null }, now)).toBe("expired");
  });

  it("knows the price of the main reward and what one visit credits", () => {
    expect(mainRewardCost(points)).toBe(100);
    expect(mainRewardCost(stamps)).toBe(10);
    expect(visitAmount(points)).toBe(10);
    expect(visitAmount({ mode: "points", pointsPerVisit: 0 })).toBe(1);
    expect(visitAmount({ mode: "stamp", pointsPerVisit: 50 })).toBe(1);
    expect(maxCorrection(stamps)).toBe(1000);
    expect(maxCorrection(points)).toBe(1_000_000);
  });

  it("reports progress towards the reward (AC-127)", () => {
    expect(cardProgress({ stampCount: 0, pointsBalance: 40 }, points)).toMatchObject({
      current: 40,
      target: 100,
      percent: 40,
      rewardReady: false,
      missing: 60,
    });
    expect(cardProgress({ stampCount: 10, pointsBalance: 0 }, stamps)).toMatchObject({ rewardReady: true, missing: 0, percent: 100 });
    expect(cardProgress({ stampCount: 20, pointsBalance: 0 }, stamps).percent).toBe(100);
    // Points without a price: no target, never "ready".
    expect(cardProgress({ stampCount: 0, pointsBalance: 40 }, { ...points, rewardPointsCost: 0 })).toMatchObject({
      target: 0,
      rewardReady: false,
    });
  });

  it("only takes uuids as ids (AC-128)", () => {
    expect(isUuid("4744b97d-b1b4-5339-a278-ac780c673ffd")).toBe(true);
    expect(isUuid("abc")).toBe(false);
    expect(isUuid("HAFES0-0001-WKDK")).toBe(false);
    expect(isUuid(undefined)).toBe(false);
  });
});

describe("card validity (AC-116)", () => {
  it("adds calendar months and clamps the day", () => {
    expect(addMonthsStr("2026-10-08", 6)).toBe("2027-04-08");
    expect(addMonthsStr("2026-10-08", 12)).toBe("2027-10-08");
    expect(addMonthsStr("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsStr("2027-12-31", 2)).toBe("2028-02-29");
  });

  it("ends a card at the end of that day on the restaurant's clock", () => {
    // 8 October 2026, 23:30 in Berlin is still the 8th (21:30 UTC).
    const issued = new Date("2026-10-08T21:30:00Z");
    expect(defaultExpiry(6, issued, "Europe/Berlin")?.toISOString()).toBe("2027-04-08T21:59:59.999Z");
    // Half an hour later it is the 9th in Berlin.
    expect(defaultExpiry(6, new Date("2026-10-08T22:30:00Z"), "Europe/Berlin")?.toISOString()).toBe(
      "2027-04-09T21:59:59.999Z",
    );
    expect(defaultExpiry(null)).toBeNull();
    expect(defaultExpiry(0)).toBeNull();
    // Winter time: the day ends at 22:59:59 UTC.
    expect(expiryInstant("2026-12-31", "Europe/Berlin")?.toISOString()).toBe("2026-12-31T22:59:59.999Z");
    expect(expiryInstant("31.12.2026")).toBeNull();
  });
});

describe("guest texts (G-20, AC-113)", () => {
  const flatten = (value: unknown, path = ""): [string, unknown][] =>
    value && typeof value === "object"
      ? Object.entries(value).flatMap(([k, v]) => flatten(v, path ? `${path}.${k}` : k))
      : [[path, value]];

  it("has every text in German and in English", () => {
    const de = flatten(getLoyaltyStrings("de")).map(([k, v]) => `${k}:${typeof v}`);
    const en = flatten(getLoyaltyStrings("en")).map(([k, v]) => `${k}:${typeof v}`);
    expect(en).toEqual(de);
  });

  it("addresses guests with Sie, never with du", () => {
    const sample = (v: unknown): string =>
      typeof v === "function"
        ? String((v as (...a: unknown[]) => unknown)(2, { singular: "Punkt", plural: "Punkte" }, "x"))
        : String(v);
    for (const [key, value] of flatten(getLoyaltyStrings("de"))) {
      const text = typeof value === "function" ? sample(value) : String(value);
      expect(text, key).not.toMatch(/\b(du|dir|dich|dein|deine|deinen|deiner|deinem)\b/i);
    }
  });

  it("picks the language from the restaurant setting or the browser", () => {
    expect(resolveGuestLang("en")).toBe("en");
    expect(resolveGuestLang("en-US")).toBe("en");
    expect(resolveGuestLang(null)).toBe("de");
    expect(resolveGuestLang("fr")).toBe("de");
    expect(guestLangFromHeader("en-US,en;q=0.9,de;q=0.8")).toBe("en");
    expect(guestLangFromHeader("fr-FR,de;q=0.8,en;q=0.5")).toBe("de");
    expect(guestLangFromHeader(null)).toBe("de");
  });

  it("uses the restaurant's unit names, singular included (AC-112)", () => {
    const own = { mode: "points" as const, unitNameSingular: "Seemeile", unitNamePlural: "Seemeilen" };
    expect(getLoyaltyStrings("de").balance(1, guestUnitNames(own, "de"))).toBe("1 Seemeile");
    expect(getLoyaltyStrings("de").balance(40, guestUnitNames(own, "de"))).toBe("40 Seemeilen");
    expect(guestUnitNames({ mode: "stamp", unitNameSingular: null, unitNamePlural: null }, "en")).toEqual({
      singular: "stamp",
      plural: "stamps",
    });
  });
});

describe("refused requests say why (AC-106, AC-123)", () => {
  const schema = z.object({
    email: z.string().email(),
    firstName: z.string().min(1).max(100),
    welcomeBonus: z.number().int().min(0).max(1000),
    primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  });
  it("answers in German with a sentence per field", () => {
    const parsed = schema.safeParse({ email: "test@lokal", firstName: "", welcomeBonus: 5000, primaryColor: "rot" });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    const answer = validationAnswer(
      parsed.error.issues,
      { email: "E-Mail", firstName: "Vorname", welcomeBonus: "Willkommensbonus" },
      { primaryColor: "Farbe: Bitte eine Farbe wie #14422b eingeben." },
    );
    expect(answer.errors).toEqual({
      email: "E-Mail: Bitte eine vollständige E-Mail-Adresse eingeben.",
      firstName: "Vorname: Bitte ausfüllen.",
      welcomeBonus: "Willkommensbonus: höchstens 1000.",
      primaryColor: "Farbe: Bitte eine Farbe wie #14422b eingeben.",
    });
    expect(answer.error).toBe(answer.errors.email);
    expect(JSON.stringify(answer)).not.toMatch(/Invalid|payload/);
  });

  it("recognises a unique violation through drizzle's wrapper (AC-107)", () => {
    expect(isUniqueViolation({ code: "23505" })).toBe(true);
    expect(isUniqueViolation(Object.assign(new Error("failed query"), { cause: { code: "23505" } }))).toBe(true);
    expect(isUniqueViolation(new Error("other"))).toBe(false);
  });
});

describe("wallet buttons without credentials (AC-103)", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it("knows that no wallet is configured when the credentials are blank", () => {
    for (const key of Object.keys(process.env)) {
      if (key.startsWith("APPLE_WALLET_") || key.startsWith("GOOGLE_WALLET_")) process.env[key] = "";
    }
    expect(isAppleWalletConfigured()).toBe(false);
    expect(isGoogleWalletConfigured()).toBe(false);
  });

  it("does not call Apple configured when the certificate files are missing", () => {
    process.env.APPLE_WALLET_CERT_DIR = "/nonexistent/platzeo-test-certs";
    process.env.APPLE_WALLET_PASS_TYPE_ID = "pass.test";
    process.env.APPLE_WALLET_TEAM_ID = "TEAM";
    expect(isAppleWalletConfigured()).toBe(false);
  });

  const mail = (extra: Record<string, unknown> = {}) =>
    guestLoyaltyCardIssuedHtml({
      firstName: "Anna",
      restaurantName: "Hafenküche",
      cardNumber: "HAFES0-0001-WKDK",
      cardUrl: "https://hafenkueche.platzeo.de/loyalty/x",
      rewardTitle: "Dessert nach Wahl",
      balance: "40 Seemeilen",
      ...extra,
    });

  it("leaves the wallet buttons out of the card mail unless a link is passed (AC-117)", () => {
    const plain = mail();
    expect(plain).not.toContain("wallet-badges");
    expect(plain).toContain("40 Seemeilen");
    // No caps eyebrow, the footer fits a loyalty card.
    expect(plain).not.toContain("text-transform:uppercase");
    expect(plain).not.toContain("Reservierung");
    expect(plain).toContain("weil für Sie eine Treuekarte bei Hafenküche angelegt wurde");
    const withApple = mail({ appleWalletUrl: "https://hafenkueche.platzeo.de/api/hafenkueche/loyalty/cards/x/apple.pkpass" });
    // A PNG: most mail clients do not show SVG images (H2-05).
    expect(withApple).toContain("add-to-apple-wallet.png");
    expect(withApple).not.toContain("add-to-google-wallet");
    expect(withApple).not.toContain(".svg");
  });

  it("writes the card mail in English for an English restaurant", () => {
    const en = mail({ lang: "en", selfSignup: true });
    expect(en).toContain('<html lang="en">');
    expect(en).toContain("Your loyalty card for Hafenküche");
    expect(en).toContain("Thank you for signing up");
    expect(en).not.toMatch(/Treuekarte|Guthaben|Belohnung/);
  });
});
