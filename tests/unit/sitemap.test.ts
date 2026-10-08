import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NOT_IN_SITEMAP, ROBOTS_DISALLOW, SITEMAP_PAGES } from "@/lib/seo";
import { WEB_DIR } from "../../scripts/test-env.mjs";

// TT-027: the sitemap is built from a list (lib/seo.ts). These checks keep
// the list in step with the pages that exist under app/.

const APP = join(WEB_DIR, "app");

/** Folders directly under app/ that contain a page somewhere below. */
function pageFolders(): string[] {
  const hasPage = (dir: string): boolean =>
    readdirSync(dir, { withFileTypes: true }).some((entry) =>
      entry.isDirectory() ? hasPage(join(dir, entry.name)) : entry.name === "page.tsx",
    );
  return readdirSync(APP, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== "api" && hasPage(join(APP, entry.name)))
    .map((entry) => entry.name)
    .sort();
}

describe("sitemap pages", () => {
  it("every listed page exists", () => {
    for (const path of SITEMAP_PAGES) {
      expect(existsSync(join(APP, ...path.split("/").filter(Boolean), "page.tsx")), path).toBe(true);
    }
  });

  it("every folder with pages is either listed or left out on purpose", () => {
    const listed = new Set<string>(SITEMAP_PAGES.map((p) => p.split("/")[1]).filter(Boolean));
    const leftOut = new Set<string>(NOT_IN_SITEMAP);
    const undecided = pageFolders().filter((name) => !listed.has(name) && !leftOut.has(name));
    expect(undecided, "add these to SITEMAP_PAGES or NOT_IN_SITEMAP in lib/seo.ts").toEqual([]);
    for (const name of leftOut) expect(listed.has(name), name).toBe(false);
  });

  it("lists nothing that robots.txt keeps crawlers out of", () => {
    const disallowed: readonly string[] = ROBOTS_DISALLOW;
    for (const path of SITEMAP_PAGES as readonly string[]) {
      // A rule of robots.txt is a plain prefix: "/api" also covers
      // "/api-referenz" (VG-11), "/api/" does not.
      expect(
        disallowed.some((prefix) => path.startsWith(prefix)),
        path,
      ).toBe(false);
    }
    expect(SITEMAP_PAGES).toContain("/api-referenz");
    expect(disallowed).toContain("/api/");
    expect(disallowed).not.toContain("/api");
  });

  it("leaves out the forms, the private areas and the restaurants' pages", () => {
    for (const name of ["admin", "platform", "my", "login", "invite", "forgot-password", "reset-password", "[slug]"]) {
      expect(NOT_IN_SITEMAP, name).toContain(name);
    }
    // The sign-up form is a page to be found (M-034): listed, and not kept
    // from crawlers.
    expect(SITEMAP_PAGES).toContain("/signup");
    expect(ROBOTS_DISALLOW).not.toContain("/signup");
    expect(SITEMAP_PAGES).toContain("/");
    expect(new Set(SITEMAP_PAGES).size).toBe(SITEMAP_PAGES.length);
  });
});
