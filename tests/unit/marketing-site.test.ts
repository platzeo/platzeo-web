import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ACCOUNT_LINK_DAYS,
  AUDIT_BUSINESS_MONTHS,
  AUDIT_GUEST_MONTHS,
  AUDIT_SIGNIN_DAYS,
  BOOKING_EVENTS_MONTHS,
  IMPORT_UNDO_DAYS,
  KNOWN_ADDRESS_DAYS,
  MAIL_LOG_DAYS,
  PUSH_LOG_DAYS,
  REVIEW_PAUSE_DAYS,
  STRIPE_EVENT_DAYS,
  UNCONFIRMED_DAYS,
  WALLET_PASS_DAYS,
  WEBHOOK_LOG_DAYS,
} from "@/components/marketing/privacy-facts";
import { DEMO_SLUG, LOCAL_DEMO_SLUG, SHARE_IMAGE } from "@/components/marketing/site";
import { WEB_DIR } from "../../scripts/test-env.mjs";

// What the marketing site, the legal pages and the help articles claim is
// held against the code here, without a server. The files that enforce the
// numbers open a database connection when imported, so they are read as
// text.

const read = (...parts: string[]) => readFileSync(join(WEB_DIR, ...parts), "utf8");

/** The number a constant is set to: `export const NAME = 12;` or `NAME: 12,`. */
function numberIn(source: string, name: string): number {
  const match = new RegExp(`\\b${name}\\b\\s*[:=]\\s*(\\d+)`).exec(source);
  if (!match) throw new Error(`${name} not found`);
  return Number(match[1]);
}

describe("the demo restaurant of the home page", () => {
  it("is part of the seeded world", () => {
    // Local and test builds point the demo at LOCAL_DEMO_SLUG; production
    // keeps its own demo restaurant as the default.
    expect(read("lib", "db", "seed", "world.ts")).toContain(`key: "${LOCAL_DEMO_SLUG}"`);
    expect(read("scripts", "test-env.mjs")).toContain(`NEXT_PUBLIC_DEMO_SLUG: "${LOCAL_DEMO_SLUG}"`);
  });

  it("is named in one place only", () => {
    // The slug used to be typed into app/page.tsx; the link then broke
    // when the seed changed.
    const home = read("app", "page.tsx");
    expect(home).toContain("DEMO_SLUG");
    expect(home).not.toMatch(/bella-italia/);
    expect(home).not.toContain(`"${DEMO_SLUG}"`);
  });

  it("has its screenshots and the share image in public/", () => {
    for (const file of ["booking-desktop.webp", "booking-mobile.webp", "admin-desktop.webp", "admin-mobile.webp"]) {
      expect(existsSync(join(WEB_DIR, "public", "photos", file)), file).toBe(true);
    }
    const share = join(WEB_DIR, "public", ...SHARE_IMAGE.url.split("/").filter(Boolean));
    expect(existsSync(share), SHARE_IMAGE.url).toBe(true);
    expect(statSync(share).size).toBeGreaterThan(20_000);
  });
});

describe("the storage periods on the privacy page", () => {
  it("are the ones the code enforces", () => {
    const audit = read("lib", "events", "retention.ts");
    expect(AUDIT_GUEST_MONTHS * 365).toBe(numberIn(audit, "guest") * 12);
    expect(AUDIT_BUSINESS_MONTHS * 365).toBe(numberIn(audit, "business") * 12);
    expect(AUDIT_SIGNIN_DAYS).toBe(numberIn(audit, "signin"));
    expect(PUSH_LOG_DAYS).toBe(numberIn(read("lib", "events", "push", "drain.ts"), "PUSH_RETENTION_DAYS"));
    expect(WEBHOOK_LOG_DAYS).toBe(numberIn(read("lib", "webhooks.ts"), "WEBHOOK_DELIVERY_RETENTION_DAYS"));
    expect(STRIPE_EVENT_DAYS).toBe(numberIn(read("lib", "billing", "cron.ts"), "STRIPE_EVENT_RETENTION_DAYS"));
    expect(BOOKING_EVENTS_MONTHS).toBe(
      numberIn(read("lib", "analytics", "booking-events-retention.ts"), "BOOKING_EVENTS_RETENTION_MONTHS"),
    );
    expect(KNOWN_ADDRESS_DAYS).toBe(numberIn(read("lib", "api-rate-limit.ts"), "KNOWN_ADDRESS_MS"));
    expect(MAIL_LOG_DAYS).toBe(numberIn(read("lib", "events", "mail", "drain.ts"), "MAIL_RETENTION_DAYS"));
    expect(MAIL_LOG_DAYS).toBe(numberIn(read("lib", "events", "mail", "guest-drain.ts"), "GUEST_MAIL_RETENTION_DAYS"));
    expect(ACCOUNT_LINK_DAYS).toBe(numberIn(read("lib", "account-retention.ts"), "ACCOUNT_TOKEN_RETENTION_DAYS"));
    expect(UNCONFIRMED_DAYS).toBe(
      numberIn(read("lib", "organisation", "unconfirmed-signups.ts"), "UNCONFIRMED_SIGNUP_DAYS"),
    );
    expect(IMPORT_UNDO_DAYS).toBe(numberIn(read("lib", "import", "job.ts"), "UNDO_DAYS"));
    expect(WALLET_PASS_DAYS).toBe(numberIn(read("lib", "loyalty", "wallet-retire.ts"), "KEPT_MS"));
    expect(REVIEW_PAUSE_DAYS).toBe(numberIn(read("lib", "reviews", "rules.ts"), "REVIEW_EVERY_DAYS"));
  });

  it("the page takes the guest retention from the constant, not from a typed number", () => {
    const page = read("app", "datenschutz", "page.tsx");
    expect(page).toContain("GUEST_RETENTION_MONTHS");
    expect(page).not.toMatch(/\b36 Monate\b|24 Monate (ab|nach) (dem )?letzte[mn] Besuch/);
  });
});

// Decision M1: a claim follows the product. These are the claims the audit
// found on the site and in the help articles without anything behind them.
const NOT_BUILT: [RegExp, string][] = [
  [/\bSMS\b/, "SMS notifications"],
  [/Reserve with Google/i, "Reserve with Google"],
  [/Coming Soon|bald verfügbar|demnächst verfügbar/i, "something that is not there yet"],
  [/Live-Chat/i, "live chat"],
  [/TestFlight|\biOS und Android\b/i, "an iOS staff app"],
  [/\/api\/auth\/token|\/api\/reservations|\/api\/guests|\/api\/loyalty\/\{slug\}\/(stamp|redeem)/, "API endpoints that do not exist"],
  [/Kette-Tarif|Tarif „Kette|Enterprise-Kunde|Account Manager/, "old plan names"],
];

/**
 * Every .tsx file of the public pages, with its path relative to web/. The
 * terms (app/agb) are left out of the claims check: they name
 * duties of the customer, not features.
 */
function publicSources(withTerms = false): [string, string][] {
  const dirs = [
    ...(withTerms ? ["agb"] : []),
    "features",
    "preise",
    "integrationen",
    "dokumentation",
    "api-referenz",
    "wordpress-plugin",
    "support",
    "ueber-uns",
    "datenschutz",
    "impressum",
    "login",
    "signup",
    "forgot-password",
    "reset-password",
    "invite",
  ];
  const files: string[] = ["app/page.tsx", "app/not-found.tsx"];
  const walk = (dir: string) => {
    for (const entry of readdirSync(join(WEB_DIR, dir), { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (/\.tsx?$/.test(entry.name)) files.push(path);
    }
  };
  for (const dir of dirs) walk(`app/${dir}`);
  walk("components/marketing");
  return files.map((file) => [file, read(...file.split("/"))]);
}

/** Source text without comments, where a page may say what it leaves out. */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

describe("claims on the public pages and in the help articles", () => {
  it("no public page promises something that is not built", () => {
    const found: string[] = [];
    for (const [file, source] of publicSources()) {
      const text = withoutComments(source);
      for (const [pattern, what] of NOT_BUILT) {
        const match = pattern.exec(text);
        if (match) found.push(`${file}: ${what} ("${match[0]}")`);
      }
    }
    expect(found).toEqual([]);
  });

  it("no help article promises something that is not built", () => {
    const source = read("lib", "db", "seed-docs.ts");
    const articles = source.slice(source.indexOf("const CATEGORIES"), source.indexOf("const RETIRED_ARTICLES"));
    const found: string[] = [];
    for (const [pattern, what] of NOT_BUILT) {
      // The privacy article may say that there are no deposits;
      // nothing in the articles does at the moment.
      const match = pattern.exec(articles);
      if (match) found.push(`${what} ("${match[0]}")`);
    }
    expect(found).toEqual([]);
  });

  it("the plugin page names the version of the plugin that is shipped", () => {
    const plugin = join(WEB_DIR, "..", "wordpress-plugin", "platzeo-reservations", "platzeo-reservations.php");
    // The plugin's source lives outside this repository; without it there
    // is nothing to compare with.
    if (!existsSync(plugin)) return;
    const version = /^\s*\*\s*Version:\s*([\d.]+)/m.exec(readFileSync(plugin, "utf8"))?.[1];
    expect(version).toBeTruthy();
    expect(read("app", "wordpress-plugin", "page.tsx")).toContain(`PLUGIN_VERSION = "${version}"`);
  });
});

describe("the look of the marketing pages (DESIGN.md §7)", () => {
  it("no public page uses caps labels, gradient buttons, pills or a width of its own", () => {
    const found: string[] = [];
    for (const [file, source] of publicSources(true)) {
      const text = withoutComments(source);
      if (/\buppercase\b/.test(text)) found.push(`${file}: uppercase`);
      if (/gradient-primary/.test(text)) found.push(`${file}: gradient-primary`);
      if (/rounded-full/.test(text)) found.push(`${file}: rounded-full`);
      if (/\bmx-auto\b/.test(text)) found.push(`${file}: mx-auto (a centred width of its own)`);
      if (/padStart\(2/.test(text)) found.push(`${file}: zero-padded numbering`);
    }
    expect(found).toEqual([]);
  });
});
