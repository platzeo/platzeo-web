import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { WEB_DIR } from "../../scripts/test-env.mjs";

// S3CJ-02: the help articles of "Erste Schritte" describe the sign-up and
// the way to a live booking page as they are built: since 61546b5 the
// sign-up sets a password and goes straight to the dashboard, the address
// is confirmed afterwards, and since M-015 the booking page also needs an
// Impressum. The numbers are read from the code the articles describe.

const read = (...parts: string[]) => readFileSync(join(WEB_DIR, ...parts), "utf8");
const docs = read("lib", "db", "seed-docs.ts");

/** The body of one article in the seed: from its slug to the next article's. */
function article(slug: string): string {
  const start = docs.indexOf(`slug: "${slug}"`);
  expect(start, slug).toBeGreaterThan(-1);
  const next = docs.indexOf("\n        slug: ", start + 1);
  return docs.slice(start, next === -1 ? undefined : next);
}

function constant(source: string, name: string): number {
  const match = source.match(new RegExp(`export const ${name} = (\\d+);`));
  expect(match, name).not.toBeNull();
  return Number(match![1]);
}

const GERMAN_NUMBERS: Record<number, string> = { 7: "sieben" };

describe("the help articles of Erste Schritte (S3CJ-02)", () => {
  it("describe the sign-up with a password, straight into the dashboard, confirmed afterwards", () => {
    const body = article("account-anlegen");
    expect(body).not.toMatch(/Ein Passwort vergeben Sie dabei noch nicht/);
    expect(body).not.toMatch(/Konto aktivieren/);
    expect(body).not.toMatch(/Darüber legen Sie Ihr Passwort fest/);

    const passwordMin = constant(read("lib", "account.ts"), "PASSWORD_MIN_LENGTH");
    expect(body).toContain(`Passwort mit mindestens ${passwordMin} Zeichen`);
    expect(body).toMatch(/angemeldet und in der Übersicht/);

    const verifyHours = constant(read("lib", "sign-in-links.ts"), "VERIFY_TTL_HOURS");
    expect(body).toMatch(new RegExp(`bestätigt\\. Der Link ist ${verifyHours} Stunden gültig`));
    const days = constant(read("lib", "organisation", "unconfirmed-signups.ts"), "UNCONFIRMED_SIGNUP_DAYS");
    expect(body).toContain(`nicht innerhalb von ${GERMAN_NUMBERS[days] ?? days} Tagen bestätigt`);
    // The guide's resend button, by its label.
    expect(read("components", "organisation", "setup-guide.tsx")).toContain('"Link erneut senden"');
    expect(body).toContain("*Link erneut senden*");
  });

  it("name every condition of switching the booking page on", () => {
    // The conditions the code checks (lib/organisation/setup.ts, the
    // EMAIL_UNVERIFIED answer of app/api/admin/setup and /restaurant).
    const setup = read("lib", "organisation", "setup.ts");
    expect(setup).toMatch(/if \(state\.hasImprint === false\) missing\.push\("imprint"\)/);
    expect(read("app", "api", "admin", "restaurant", "route.ts")).toContain('apiError("EMAIL_UNVERIFIED"');

    const sentence = /Einschalten (?:können Sie sie|lässt sie sich erst), (?:sobald|wenn) Öffnungszeiten, mindestens ein Tisch und ein Impressum eingetragen sind/;
    const first = article("account-anlegen");
    expect(first).toMatch(sentence);
    expect(first).toMatch(/Sie Ihre E-Mail-Adresse bestätigt haben/);
    expect(first).toMatch(/## 5\. Impressum/);
    expect(first).toContain("*Impressum-URL*");
    expect(first).toContain("*Impressum von Platzeo*");

    const page = article("buchungsseite-aktivieren");
    expect(page).toMatch(sentence);
    expect(page).toMatch(/E-Mail-Adresse bestätigt haben/);
    expect(page).not.toMatch(/wenn Öffnungszeiten und mindestens ein Tisch eingetragen sind\./);
  });
});
