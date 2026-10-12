import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { goLiveProblem } from "@/lib/organisation/setup";

// S3CK-01: the page behind the sign-up's confirmation link says what the
// booking page still needs before it can be switched on. Since M-015 that is
// an Impressum too, next to opening hours and a table; the address is
// confirmed by the time the page says it.
const source = readFileSync(path.join(process.cwd(), "app/invite/verify/page.tsx"), "utf8");
const confirmedIntro = source.match(/title="E-Mail-Adresse bestätigt"\s+intro="([^"]+)"/)?.[1] ?? "";

/** A word of the sentence for each go-live condition goLiveProblem knows. */
const WORDS: Record<string, RegExp> = {
  hours: /Öffnungszeiten/,
  tables: /Tisch/,
  imprint: /Impressum/,
};

describe("confirmation page after sign-up", () => {
  it("names every condition for switching the booking page on", () => {
    expect(confirmedIntro).toMatch(/Buchungsseite einschalten/);
    const all = goLiveProblem({ hasHours: false, hasTables: false, hasImprint: false });
    expect(all?.missing.length).toBeGreaterThan(0);
    for (const step of all!.missing) {
      // A new condition without a word here fails, so the page gets updated.
      expect(WORDS[step], `no word for go-live step ${step}`).toBeDefined();
      expect(confirmedIntro, `confirmation page leaves out ${step}`).toMatch(WORDS[step]);
    }
  });
});
