/**
 * MF-09: owners get the staff app through its Google Play listing. One
 * setting holds the address; with it the help article links to the
 * listing, without it the article keeps its old text.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PLAY_LINK_TEXT, staffAppPlayUrl, withPlayListing } from "@/lib/staff-app-store";

const LISTING = "https://play.google.com/store/apps/details?id=com.platzeo.staff";
const OLD_TEXT = "Die Datei erhalten Sie über den [Support](/support).";

/** The article as the seed writes it (the seed runs when imported, so it is read as text). */
function installArticle(): string {
  const seed = readFileSync(join(process.cwd(), "lib", "db", "seed-docs.ts"), "utf8").replace(/\r\n/g, "\n");
  const start = seed.indexOf('slug: "staff-app-installieren"');
  const end = seed.indexOf("slug:", start + 10);
  if (start < 0 || end < 0) throw new Error("no article staff-app-installieren in the seed");
  return seed.slice(start, end);
}

describe("the setting", () => {
  it("takes an https address on play.google.com", () => {
    expect(staffAppPlayUrl(LISTING)).toBe(LISTING);
    expect(staffAppPlayUrl(`  ${LISTING}  `)).toBe(LISTING);
  });

  it.each([
    ["empty", ""],
    ["unset", undefined],
    ["not https", "http://play.google.com/store/apps/details?id=com.platzeo.staff"],
    ["another host", "https://play.google.com.example/store"],
    ["no address", "Google Play"],
    ["with brackets", "https://play.google.com/store/apps/details?id=a)b"],
  ])("ignores %s", (_label, value) => {
    expect(staffAppPlayUrl(value)).toBeNull();
  });
});

describe("the help article", () => {
  it("links to the listing when the setting is there", () => {
    const body = withPlayListing(installArticle(), LISTING);
    expect(body).toContain(`[${PLAY_LINK_TEXT}](${LISTING})`);
    expect(body).not.toContain(OLD_TEXT);
    expect(body).not.toMatch(/\[\[|\{\{/);
  });

  it("keeps the old text when it is empty", () => {
    const body = withPlayListing(installArticle(), staffAppPlayUrl(""));
    expect(body).toContain(OLD_TEXT);
    expect(body).not.toContain(PLAY_LINK_TEXT);
    expect(body).not.toMatch(/\[\[|\{\{/);
  });

  it("leaves an article without the markers alone", () => {
    expect(withPlayListing("# Text\n\nNichts.", LISTING)).toBe("# Text\n\nNichts.");
  });
});
