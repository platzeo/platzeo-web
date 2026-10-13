import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PLAN_LIST, VAT_INCLUDED, VAT_INCLUDED_SHORT } from "@/lib/billing/plans";
import { FOUNDING_PARTNER_OFFER } from "@/lib/billing/plan-texts";
import { grossAmount, perMonth } from "@/lib/billing/page-texts";
import { explain, recommend } from "@/lib/billing/plan-finder";
import { BILLING_MAIL_KINDS, buildBillingMail, type BillingMailContext } from "@/lib/email/billing-templates";
import { LEGAL_TEXTS_DATE, LEGAL_TEXTS_DATE_LABEL, legalDateLabel } from "@/lib/legal-texts-date";
import { WEB_DIR } from "../../scripts/test-env.mjs";

// The owner's decisions of 2026-10-12 on prices and terms: prices include
// VAT (M-024), the offer for new restaurants is the founding-partner
// discount and nothing is free "in the beta" (W-020, M-019), § 18 keeps the
// data until the customer asks (BU-004), and the "Stand" of the legal texts
// is one shared date (BU-005, M-026).

const read = (...parts: string[]) => readFileSync(join(WEB_DIR, ...parts), "utf8");

describe("prices include VAT", () => {
  it("the admin billing page says so with every monthly and one-time price", () => {
    expect(perMonth(2800)).toBe("28 € pro Monat inkl. USt.");
    expect(grossAmount(1000)).toBe("10 € inkl. USt.");
    expect(VAT_INCLUDED).toBe("inkl. 19 % USt.");
  });

  it("every billing mail that names a price says that it includes VAT", () => {
    const ctx: BillingMailContext = {
      orgName: "Probe GmbH",
      billingUrl: "http://localhost.test/admin/billing",
      planName: "Pro",
      planPrice: "28 €",
      date: "22.10.2026",
      date2: "22.11.2026",
      month: "Oktober 2026",
      used: 40,
      quota: 50,
      grace: 10,
      graceLeft: 4,
      credits: 50,
      amount: "1 Paket",
      count: 1,
      oldPlanName: "Max",
      restaurantLimit: 2,
      restaurantCount: 3,
      restaurantNames: ["Zweites Haus"],
      withLoyalty: true,
      detail: "Probe",
    };
    const withPrice: string[] = [];
    const missing: string[] = [];
    for (const kind of BILLING_MAIL_KINDS) {
      const mail = buildBillingMail(kind, ctx);
      const chunks = [...mail.paragraphs, ...(mail.facts ?? []).map(([, value]) => value), mail.note ?? ""];
      for (const chunk of chunks) {
        if (!/\d €/.test(chunk)) continue;
        withPrice.push(kind);
        if (!chunk.includes(VAT_INCLUDED_SHORT) && !chunk.includes(VAT_INCLUDED)) missing.push(`${kind}: ${chunk}`);
        // "inkl. USt." ends on a period; the sentence must not add another.
        if (chunk.includes("USt..")) missing.push(`${kind}: double period in ${chunk}`);
      }
    }
    // The test means something only if mails with prices exist.
    expect(withPrice.length).toBeGreaterThan(5);
    expect(missing).toEqual([]);
  });

  it("the help articles name VAT with the plan prices", () => {
    const docs = read("lib", "db", "seed-docs.ts");
    const planLines = docs.match(/- \*\*\$\{p\.name\}\*\* – \$\{euro\(p\.priceCents\)\} pro Monat[^,]*/g) ?? [];
    expect(planLines.length).toBe(2);
    for (const line of planLines) expect(line).toContain("${VAT_INCLUDED_SHORT}");
    expect(docs).toContain("Alle Preise sind Bruttopreise und enthalten ${VAT_PERCENT} % Umsatzsteuer.");
  });

  it("every price written into a sentence of the site, the plan finder or the help articles names VAT in that sentence", () => {
    // A price in a template string, up to the end of its sentence (a period
    // followed by a space or the end of the string, a backtick or a line end).
    const priced = /\$\{(?:PACK_PRICE|LOYALTY_PRICE|price|euro\([^)]*\))\}(?:[^.`\n]|\.(?=\w))*/g;
    const files = [
      ["app", "preise", "page.tsx"],
      ["app", "features", "page.tsx"],
      ["app", "page.tsx"],
      ["lib", "billing", "plan-finder.ts"],
      ["lib", "db", "seed-docs.ts"],
    ];
    const seen: string[] = [];
    const missing: string[] = [];
    for (const file of files) {
      for (const sentence of read(...file).match(priced) ?? []) {
        seen.push(sentence);
        if (!/VAT_INCLUDED/.test(sentence)) missing.push(`${file.join("/")}: ${sentence}`);
      }
      // "inkl. USt." ends on a period; the sentence must not add another.
      if (/\$\{VAT_INCLUDED_SHORT\}\./.test(read(...file))) missing.push(`${file.join("/")}: a period after VAT_INCLUDED_SHORT`);
    }
    // The /preise FAQ (pack and loyalty add-on), the plan finder's pack lines
    // and the help articles: the test means something only if it finds them.
    expect(seen.length).toBeGreaterThan(8);
    expect(missing).toEqual([]);
  });

  it("the plan finder names VAT with every pack price it advises, without a double period", () => {
    const lines = new Set<string>();
    for (const restaurants of [1, 2, 3])
      for (const normalMonth of [0, 30, 60, 120, 180, 250, 400, 800])
        for (const busyMonth of [normalMonth, normalMonth * 2])
          for (const loyalty of [false, true]) {
            const r = recommend({ restaurants, normalMonth, busyMonth, busyMonths: 2, loyalty });
            if (r.best) for (const line of explain(r)) lines.add(line);
          }
    const priced = [...lines].filter((line) => /\d\s€/.test(line));
    // Pack lines with and without a bigger plan to point to.
    expect(priced.filter((line) => line.includes("Paket")).length).toBeGreaterThan(1);
    expect(priced.filter((line) => !line.includes(VAT_INCLUDED_SHORT) && !line.includes(VAT_INCLUDED))).toEqual([]);
    expect([...lines].filter((line) => line.includes("USt.."))).toEqual([]);
  });

  // A second node process that loads the stripe package: about 0.3 s alone,
  // 7.7 s in the full parallel run, so it gets its own limit.
  it("the Stripe setup creates every price with tax behaviour inclusive", { timeout: 60_000 }, () => {
    // The dry run must not reach the network: every way out throws.
    const noNetwork = [
      'import net from "node:net"; import tls from "node:tls";',
      'const refuse = (what) => () => { throw new Error("the dry run reached the network: " + what); };',
      'net.Socket.prototype.connect = refuse("socket"); tls.connect = refuse("tls"); globalThis.fetch = refuse("fetch");',
    ].join(" ");
    const out = execFileSync(
      process.execPath,
      ["--import", `data:text/javascript,${encodeURIComponent(noNetwork)}`, join(WEB_DIR, "scripts", "stripe-setup.mjs"), "--dry-run"],
      { encoding: "utf8", env: { PATH: process.env.PATH ?? "", NODE_ENV: "test" } },
    );
    const lines = out.split("\n");
    const priceLines = lines.filter((line) => line.includes("would ensure product"));
    expect(priceLines).toHaveLength(PLAN_LIST.length + 2);
    for (const line of priceLines) expect(line).toContain("tax behaviour inclusive (VAT included)");
    // The VAT line on the invoices (S3PR-02) and the founding-partner coupon
    // on the plans only (S3PR-03).
    expect(lines.filter((line) => line.includes('would ensure tax rate "USt." 19 % inclusive (DE, vat)'))).toHaveLength(1);
    const coupon = lines.filter((line) => line.includes("would ensure coupon platzeo_founding_partner"));
    expect(coupon).toHaveLength(1);
    expect(coupon[0]).toContain("30 % off, duration forever, applies to platzeo_plan_starter, platzeo_plan_pro, platzeo_plan_kette only");
    expect(out).toContain("STRIPE_TAX_RATE_ID=<txr id>");
    const source = read("scripts", "stripe-setup.mjs");
    expect(source).toContain("tax_behavior: TAX_BEHAVIOR,");
    expect(source).toMatch(/const TAX_BEHAVIOR = "inclusive";/);
  });
});

describe("the offer for new restaurants", () => {
  const sources = [
    "app/page.tsx",
    "app/preise/page.tsx",
    "app/signup/signup-form.tsx",
    "app/signup/layout.tsx",
    "components/beta-banner.tsx",
    "lib/db/seed-docs.ts",
  ];

  it("no page or help article promises free use in a beta", () => {
    const found: string[] = [];
    for (const file of sources) {
      const text = read(...file.split("/"));
      const match = /dauerhaft kostenlos|Beta-Tester|lebenslang|In der Beta|Beta nutzt/i.exec(text);
      if (match) found.push(`${file}: "${match[0]}"`);
    }
    expect(found).toEqual([]);
  });

  // The owner fixed the amount on 2026-10-12 (S3PR-03): 30 % off the plan
  // for as long as the subscription runs, add-on and packs excluded.
  it("is the founding-partner discount of 30 % for as long as the subscription runs", () => {
    expect(FOUNDING_PARTNER_OFFER).toContain("Gründungspartner");
    expect(FOUNDING_PARTNER_OFFER).toContain("zahlen 30 % weniger für ihren monatlichen Tarif, solange ihr Abonnement läuft");
    expect(FOUNDING_PARTNER_OFFER).toContain("Das Treueprogramm und Reservierungspakete sind davon ausgenommen.");
    expect(FOUNDING_PARTNER_OFFER).not.toMatch(/dauerhaft/);
    expect(read("app", "preise", "page.tsx")).toContain('id="gruendungspartner"');
    expect(read("components", "beta-banner.tsx")).toContain("/preise#gruendungspartner");
  });
});

describe("the legal texts", () => {
  it("print one shared date as Stand", () => {
    expect(legalDateLabel("2026-10-12")).toBe("12. Oktober 2026");
    expect(legalDateLabel("2027-03-01")).toBe("1. März 2027");
    expect(LEGAL_TEXTS_DATE_LABEL).toBe(legalDateLabel(LEGAL_TEXTS_DATE));
    for (const page of ["agb", "datenschutz"]) {
      const source = read("app", page, "page.tsx");
      expect(source, page).toContain("Stand: {LEGAL_TEXTS_DATE_LABEL}");
      expect(source, page).not.toContain("17. April 2026");
    }
  });

  it("the terms charge gross prices and keep the data until the customer asks for deletion", () => {
    const terms = read("app", "agb", "page.tsx").replace(/\s+/g, " ");
    expect(terms).toContain("Alle Preise sind Bruttopreise in Euro und enthalten die gesetzliche Umsatzsteuer");
    expect(terms).not.toMatch(/Nettopreise|zuzüglich/);
    expect(terms).toContain("Nach Vertragsende bleiben die Kundendaten gespeichert, bis der Kunde ihre Löschung verlangt.");
    expect(terms).toContain("werden die Kundendaten innerhalb von 30 Tagen aus den produktiven Systemen gelöscht");
    expect(terms).not.toContain("für einen Zeitraum von 30 Tagen");
  });
});
