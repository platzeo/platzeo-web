/**
 * Base for every browser test: import `test` and `expect` from here, not
 * from @playwright/test.
 *
 * What the extended `test` adds to each test:
 *  - requests to anything but the test server are blocked and recorded
 *    (Google Fonts, Stripe, platzeo.de), so no test reaches production;
 *  - `issues` collects console errors, uncaught exceptions, failed requests
 *    and 5xx answers of the pages the test opens;
 *  - every test gets its own client address, so the server's in-memory rate
 *    limiter does not carry over from one test to the next;
 *  - session cookies of the production build are made acceptable to a
 *    browser on localhost (see `acceptProductionCookies`);
 *  - `partnerSite(html)` serves a page from another origin, for anything
 *    that embeds Platzeo in a third-party website.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test as base, expect, type BrowserContext, type Page, type Route } from "@playwright/test";
import { eq } from "drizzle-orm";
import { todayStr } from "@/lib/dates";
import { login } from "../helpers/auth";
import { db, schema } from "../helpers/db";
import { OWN_DOMAINS } from "../helpers/custom-domain";
import { TEST_HOST, TEST_ORIGIN, TEST_PORT } from "../helpers/env";
import { randomIp } from "../helpers/http";
import { freshCode } from "../helpers/two-factor";

export { expect };
export type { Page };

export interface PageIssues {
  /** console.error output of the page. */
  consoleErrors: string[];
  /** Uncaught exceptions in the page. */
  pageErrors: string[];
  /** Requests to the test server that failed or answered 5xx. */
  failedRequests: string[];
  /** Requests to other hosts, all of which were blocked. */
  blockedRequests: string[];
  /** Everything that counts as a defect of the page, in one list. */
  all(): string[];
}

// Origins of the partner sites started by the `partnerSite` fixture.
const partnerOrigins = new Set<string>();

function isTestServer(url: string): boolean {
  try {
    const { host, protocol, origin } = new URL(url);
    if (protocol === "data:" || protocol === "blob:" || protocol === "about:") return true;
    return (
      host === TEST_HOST ||
      host.endsWith(`.${TEST_HOST}`) ||
      host.endsWith(`.${OWN_DOMAINS}:${TEST_PORT}`) ||
      partnerOrigins.has(origin)
    );
  } catch {
    return false;
  }
}

/**
 * The production build sets its session cookies with `Domain=.platzeo.de`
 * (finding TT-013), which a browser on localhost refuses. For the routes
 * that set them, the Domain attribute is removed from the response; nothing
 * else about the cookie changes.
 */
const COOKIE_ROUTES = /\/api\/(auth\/(callback|signout)|my\/auth|platform\/impersonate)(\/|$)/;

async function acceptProductionCookies(route: Route): Promise<void> {
  try {
    // The server closes idle connections; a request sent on one that was
    // just closed fails with ECONNRESET before it reaches the app. Send it
    // once more on a fresh connection.
    const response = await route.fetch({ maxRedirects: 0 }).catch((err) => {
      if (!/ECONNRESET/.test(String(err))) throw err;
      return route.fetch({ maxRedirects: 0 });
    });
    const cookies = response
      .headersArray()
      .filter((h) => h.name.toLowerCase() === "set-cookie")
      .map((h) => h.value.replace(/;\s*Domain=[^;]*/i, ""));
    const headers = { ...response.headers() };
    if (cookies.length > 0) headers["set-cookie"] = cookies.join("\n");
    await route.fulfill({ response, headers });
  } catch (err) {
    // A request that was still in flight when the test ended.
    if (!/Test ended|has been closed/i.test(String(err))) throw err;
  }
}

export const test = base.extend<{
  issues: PageIssues;
  /** Serve `html` from a separate local origin and return its URL. */
  partnerSite: (html: string) => Promise<string>;
}>({
  partnerSite: async ({}, use) => {
    const servers: http.Server[] = [];
    await use(async (html) => {
      const server = http.createServer((_req, res) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(html);
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      servers.push(server);
      const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      partnerOrigins.add(origin);
      return `${origin}/`;
    });
    for (const server of servers) {
      const { port } = server.address() as AddressInfo;
      partnerOrigins.delete(`http://127.0.0.1:${port}`);
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  },

  context: async ({ context }, use) => {
    await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() });
    await context.route(
      (url) => !isTestServer(url.toString()),
      (route) => route.abort("blockedbyclient"),
    );
    await context.route(
      (url) => isTestServer(url.toString()) && COOKIE_ROUTES.test(url.pathname),
      acceptProductionCookies,
    );
    await use(context);
    // Do not let a request that the end of the test cuts off fail the worker.
    await context.unrouteAll({ behavior: "ignoreErrors" });
  },

  issues: [
    async ({ context }, use) => {
      const issues: PageIssues = {
        consoleErrors: [],
        pageErrors: [],
        failedRequests: [],
        blockedRequests: [],
        all() {
          return [
            ...this.pageErrors.map((e) => `uncaught: ${e}`),
            ...this.consoleErrors.map((e) => `console.error: ${e}`),
            ...this.failedRequests.map((e) => `request: ${e}`),
          ];
        },
      };
      const watch = (page: Page) => {
        page.on("console", (msg) => {
          if (msg.type() !== "error") return;
          // The echo of a request this fixture blocked on purpose.
          if (!isTestServer(msg.location().url || TEST_ORIGIN)) return;
          issues.consoleErrors.push(msg.text());
        });
        page.on("pageerror", (err) => issues.pageErrors.push(err.message));
        page.on("requestfailed", (req) => {
          if (!isTestServer(req.url())) {
            issues.blockedRequests.push(req.url());
            return;
          }
          const reason = req.failure()?.errorText ?? "";
          // Navigating away cancels requests that are still in flight.
          if (reason.includes("ERR_ABORTED")) return;
          issues.failedRequests.push(`${req.method()} ${req.url()} ${reason}`);
        });
        page.on("response", (res) => {
          if (res.status() >= 500 && isTestServer(res.url())) {
            issues.failedRequests.push(`${res.request().method()} ${res.url()} -> ${res.status()}`);
          }
        });
      };
      context.pages().forEach(watch);
      context.on("page", watch);
      await use(issues);
    },
    { auto: true },
  ],
});

export const KNOWN_BUG_TAG = "[known bug:";

/**
 * A browser test for a bug that is known and not fixed yet. It asserts the
 * correct behaviour and is expected to fail; once the bug is fixed the test
 * is reported as failing ("expected to fail, but passed") until it is turned
 * back into a plain `test(...)`. Same idea as tests/helpers/known-bug.ts.
 *
 *   knownBug("TT-014", "the success screen tells the owner to check the mail", async ({ page }) => { … });
 */
export function knownBug(finding: string, title: string, body: Parameters<typeof test>[2]): void {
  const name = `${title} ${KNOWN_BUG_TAG} ${finding}]`;
  if (process.env.SHOW_KNOWN_BUGS === "1") test(name, body);
  else test.fail(name, body);
}

/**
 * The same for a bug that shows at some widths only. Call it first thing
 * inside an ordinary test; the test is then expected to fail in the named
 * projects and to pass in the others.
 *
 *   test("/agb fits the screen", async ({ page }) => {
 *     knownBugIn(["phone"], "TT-018");
 *     …
 *   });
 */
export function knownBugIn(projects: ("desktop" | "tablet" | "phone")[], finding: string): void {
  const info = test.info();
  if (!(projects as string[]).includes(info.project.name)) return;
  info.annotations.push({ type: "known bug", description: finding });
  if (process.env.SHOW_KNOWN_BUGS !== "1") test.fail(true, `known bug ${finding}`);
}

/**
 * Fail when the page scrolls sideways, naming the elements that stick out.
 */
export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const result = await page.evaluate(() => {
    const viewport = document.documentElement.clientWidth;
    const scrollWidth = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
    const found: { el: HTMLElement; right: number }[] = [];
    if (scrollWidth > viewport + 1) {
      for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
        const box = el.getBoundingClientRect();
        if (box.width === 0 || box.height === 0) continue;
        // The box itself, or text inside it that does not wrap (a long word
        // in a heading keeps its box narrow and still pushes the page wide).
        const spill = getComputedStyle(el).overflowX === "visible" ? el.scrollWidth - el.clientWidth : 0;
        const rect = { right: box.right + Math.max(0, spill) };
        if (rect.right <= viewport + 1) continue;
        // Skip content that an ancestor clips or scrolls on purpose.
        let clipped = false;
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          const overflowX = getComputedStyle(p).overflowX;
          if (overflowX !== "visible" && p.getBoundingClientRect().right <= viewport + 1) {
            clipped = true;
            break;
          }
        }
        if (clipped) continue;
        found.push({ el, right: rect.right });
      }
    }
    // Name the innermost elements; their ancestors are only wide because of them.
    const offenders = found
      .filter((f) => !found.some((other) => other.el !== f.el && f.el.contains(other.el)))
      .slice(0, 5)
      .map(({ el, right }) => {
        const cls = typeof el.className === "string" ? el.className.split(/\s+/).slice(0, 4).join(".") : "";
        const text = (el.textContent ?? "").trim().slice(0, 40);
        return `<${el.tagName.toLowerCase()}${cls ? "." + cls : ""}> "${text}" reaches ${Math.round(right)}px`;
      });
    return { viewport, scrollWidth, offenders };
  });
  expect(
    result.scrollWidth,
    `page is ${result.scrollWidth}px wide in a ${result.viewport}px viewport; sticking out: ${result.offenders.join("; ") || "(not found)"}`,
  ).toBeLessThanOrEqual(result.viewport + 1);
}

/**
 * Log a staff account in without going through the login page: the API
 * login of tests/helpers/auth.ts, with its cookies copied into the browser.
 * Use it wherever the login form is not what the test is about.
 */
export async function loginAs(context: BrowserContext, email: string, password: string): Promise<void> {
  const jar = await login(email, password);
  await context.addCookies(
    jar.names().map((name) => ({
      name,
      value: jar.get(name)!,
      // Host-only cookie for localhost. Chromium accepts Secure cookies on
      // http://localhost, which the `__Secure-` session cookie needs.
      domain: "localhost",
      path: "/",
      httpOnly: true,
      secure: name.startsWith("__Secure-") || name.startsWith("__Host-"),
      sameSite: "Lax" as const,
    })),
  );
}

/** Log in through the login page, as a person would. */
export async function loginThroughForm(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("E-Mail").fill(email);
  await page.getByLabel("Passwort").fill(password);
  await page.getByRole("button", { name: /anmelden/i }).click();
  const [account] = await db
    .select({ enabledAt: schema.userTwoFactor.enabledAt })
    .from(schema.userTwoFactor)
    .innerJoin(schema.users, eq(schema.users.id, schema.userTwoFactor.userId))
    .where(eq(schema.users.email, email.toLowerCase()));
  if (!account?.enabledAt) return;
  // A complete code is sent at once.
  await page.getByLabel("Code aus Ihrer Authenticator-App").fill(await freshCode(email.toLowerCase()));
}

/**
 * Pick a day in the booking calendar. The calendar opens on the current
 * month; `date` may be in this month or the next.
 */
export async function pickDate(page: Page, date: string): Promise<void> {
  const calendar = page.locator("div:has(> div.grid.grid-cols-7)").last();
  const days = calendar.locator("div.grid.grid-cols-7").last();
  await expect(days.locator("button").first()).toBeVisible();
  if (date.slice(0, 7) !== todayStr().slice(0, 7)) {
    // The month arrows carry no accessible name (finding TT-016): the
    // second button of the header row is "next month".
    await calendar.locator("> div").first().locator("button").nth(1).click();
  }
  // A day's accessible name is its full date ("10. Oktober 2026"); what is
  // printed in the cell is the number.
  const day = String(Number(date.slice(8, 10)));
  await days.locator("button", { hasText: new RegExp(`^${day}$`) }).click();
}
