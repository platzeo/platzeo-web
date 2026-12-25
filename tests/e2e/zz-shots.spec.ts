// Pictures of the most used screens, for looking at them. Never on master.
import { mkdirSync, writeFileSync } from "node:fs";
import { devices, type Browser, type BrowserContext } from "@playwright/test";
import sharp from "sharp";
import { addDaysStr, todayStr } from "@/lib/dates";
import { fixedToken } from "@/lib/db/seed/util";
import { STAFF_PASSWORD, restaurantId } from "@/lib/db/seed/world";
import { applyMailBrand } from "@/lib/email/brand";
import * as mails from "@/lib/email/templates";
import { waitlistToken } from "@/lib/waitlist/link";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { TEST_ORIGIN, tenantUrl, uniqueEmail } from "../helpers/env";
import { createOwnedRestaurant } from "../helpers/fixtures";
import { expect, loginAs, test, type Page } from "./fixtures";

const OUT = "tests/.output/shots";
mkdirSync(OUT, { recursive: true });
process.env.AUTH_SECRET ??= "test-only-auth-secret-0123456789abcdef0123456789abcdef";
process.env.NEXT_PUBLIC_APP_URL = TEST_ORIGIN;

type Who = "owner" | "platform" | "guest" | undefined;
interface Screen { name: string; url: string; as?: Who; act?: (page: Page) => Promise<void>; html?: () => Promise<string>; }

const report: string[] = [];

/** What the rules forbid, found in the computed styles of a page. */
async function audit(page: Page, name: string, phone: boolean) {
  const found = await page.evaluate((isPhone) => {
    const out = new Map<string, number>();
    const add = (kind: string, el: Element) => {
      const cls = typeof el.className === "string" ? el.className.split(/\s+/).slice(0, 7).join(" ") : "";
      const text = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 34);
      const box = el.getBoundingClientRect();
      const key = `${kind} <${el.tagName.toLowerCase()}> "${text}" ${Math.round(box.width)}x${Math.round(box.height)} .${cls}`;
      out.set(key, (out.get(key) ?? 0) + 1);
    };
    const wide = document.documentElement.clientWidth;
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      const s = getComputedStyle(el);
      if (s.visibility === "hidden") continue;
      if (/gradient/.test(s.backgroundImage)) add("gradient", el);
      if (s.boxShadow !== "none" && /[1-9]\d*px/.test(s.boxShadow.replace(/rgba?\([^)]*\)/g, "")) && !/rgba\(0, 0, 0, 0\) 0px 0px 0px 0px$/.test(s.boxShadow)) add("shadow", el);
      if (s.backdropFilter && s.backdropFilter !== "none") add("glass", el);
      if (s.textTransform === "uppercase" && el.children.length === 0) add("caps", el);
      const acts = el.matches("button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=switch]");
      if (acts) {
        const label = el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent?.trim() || el.getAttribute("placeholder") || el.querySelector("img[alt]:not([alt=''])") ||
          el.getAttribute("aria-labelledby") || (el as HTMLInputElement).labels?.length;
        if (!label) add("noname", el);
        const inText = el.tagName === "A" && s.display === "inline";
        const hidden = box.right <= 0 || box.left >= wide;
        const small = el.matches("input[type=checkbox], input[type=radio]") && el.closest("label");
        if (isPhone && !inText && !small && !hidden && box.height < 43.5) add("small", el);
      }
      if (isPhone && box.right > wide + 1 && s.position !== "fixed" && el.children.length === 0) {
        let clipped = false;
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          if (getComputedStyle(p).overflowX !== "visible" && p.getBoundingClientRect().right <= wide + 1 && p.scrollWidth <= p.clientWidth + 1) clipped = true;
        }
        if (!clipped) add("wide", el);
      }
    }
    const scrolls = Array.from(document.querySelectorAll<HTMLElement>("html, body *")).filter((e) => e.scrollWidth > e.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(e).overflowX) && e.clientWidth > 200);
    for (const el of scrolls) if (isPhone) add(`scrollsx+${el.scrollWidth - el.clientWidth}`, el);
    if (document.documentElement.scrollWidth > wide + 1) add(`PAGEWIDE+${document.documentElement.scrollWidth - wide}`, document.documentElement);
    return Array.from(out, ([k, n]) => `  ${n}x ${k}`);
  }, phone);
  report.push(`## ${name}`, ...found);
}

async function shoot(page: Page, name: string, phone: boolean) {
  // The admin scrolls inside a column: make the window as high as its content.
  const start = page.viewportSize()!;
  const height = await page.evaluate(() => {
    let most = document.documentElement.scrollHeight;
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      if (!/auto|scroll/.test(getComputedStyle(el).overflowY) || el.clientWidth < window.innerWidth * 0.6) continue;
      most = Math.max(most, el.scrollHeight + window.innerHeight - el.clientHeight);
    }
    return most;
  });
  const high = Math.min(Math.max(start.height, height), phone ? 2600 : 2000);
  await page.setViewportSize({ width: start.width, height: high });
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  await page.setViewportSize(start);
}

async function sheet(names: string[], file: string, width: number, height: number, perRow: number) {
  const tiles = await Promise.all(names.map(async (name, i) => ({
    input: await sharp(`${OUT}/${name}.png`).resize({ width }).toBuffer().then(async (b) => {
      const meta = await sharp(b).metadata();
      return sharp(b).extract({ left: 0, top: 0, width, height: Math.min(height, meta.height!) }).toBuffer();
    }),
    left: (i % perRow) * (width + 20) + 10,
    top: Math.floor(i / perRow) * (height + 20) + 10,
  })));
  await sharp({ create: { width: perRow * (width + 20), height: Math.ceil(names.length / perRow) * (height + 20), channels: 3, background: "#ff00aa" } })
    .composite(tiles).png().toFile(`${OUT}/${file}.png`);
}

async function open(browser: Browser, phone: boolean, dark = false): Promise<BrowserContext> {
  const context = await browser.newContext({
    ...(phone ? { ...devices["Pixel 7"], viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 } : { viewport: { width: 1440, height: 900 } }),
    locale: "de-DE", timezoneId: "Europe/Berlin", colorScheme: dark ? "dark" : "light",
  });
  // Without it a click that finds nothing waits until the end of the test.
  context.setDefaultTimeout(10_000);
  await context.route((url) => !/localhost/.test(url.host), (route) => route.abort());
  return context;
}

test.describe.configure({ retries: 0 });

test("shots", async ({ browser }) => {
  test.setTimeout(8 * 60_000);
  await resetDb({ seed: true });
  const waiting = await createOwnedRestaurant({ name: "Gasthaus Voll", waitlistEnabled: true, maxPartySize: 6 });
  const tomorrow = addDaysStr(todayStr(), 1);
  const [stranger] = await db.insert(schema.guests).values({ restaurantId: waiting.restaurant.id, firstName: "Alle", lastName: "Plätze", email: uniqueEmail("voll"), phone: "" }).returning();
  await db.insert(schema.reservations).values(waiting.tables.map((t) => ({
    restaurantId: waiting.restaurant.id, guestId: stranger.id, tableId: t.id, date: tomorrow, time: "11:00", durationMinutes: 720, partySize: 2, status: "confirmed" as const,
  })));
  const [entry] = await db.insert(schema.waitlistEntries).values({
    restaurantId: waiting.restaurant.id, firstName: "Willi", lastName: "Wartet", email: uniqueEmail("wartet"), phone: "", date: tomorrow, timeFrom: "18:00", timeTo: "20:00", partySize: 2,
  } as typeof schema.waitlistEntries.$inferInsert).returning();
  const manage = (key: string, venue = "alte-muehle") => tenantUrl(venue, `/manage?token=${fixedToken(`manage:${venue}:${key}`, 32)}`);

  const mail = async (kind: "confirmed" | "cancelled" | "verify" | "invite" | "event") => {
    const t = mails;
    const data = {
      lang: "de" as const, guestName: "Anna Schmidt", restaurantName: "Gasthaus Alte Mühle", restaurantAddress: "Mühlgasse 12, 60311 Frankfurt am Main", restaurantPhone: "+49 69 1234560",
      restaurantEmail: "reservierung@alte-muehle.test", date: "Freitag, 15. Januar 2027", time: "19:00", partySize: 4, manageUrl: "https://alte-muehle.platzeo.de/manage?token=abc", occasion: "Geburtstag", notes: "Gern am Fenster.",
      calendarLinks: { google: "https://a.test", outlook: "https://b.test", file: "https://c.test" },
    };
    const brand = { restaurantId: restaurantId("alte-muehle"), name: "Gasthaus Alte Mühle", logoUrl: "/logos/platzeo-header.png", primaryColor: "#7a4a21" };
    if (kind === "invite") return t.passwordResetHtml({ firstName: "Kathrin", resetUrl: "https://platzeo.de/reset-password?token=abc" });
    const html = kind === "confirmed" ? t.bookingConfirmedHtml(data) : kind === "cancelled" ? t.bookingCancelledHtml(data) : t.bookingReminderHtml({ ...data, comingUrl: "https://alte-muehle.platzeo.de/manage?token=abc" });
    return applyMailBrand(html, brand, TEST_ORIGIN);
  };
  const pickTime = async (page: Page) => {
    await page.locator("[aria-label*='. ']:not([disabled])").filter({ hasText: /^\d+$/ }).nth(3).click();
    await page.getByRole("button", { name: /^1[89]:\d\d$/ }).first().click();
  };

  const admin = (name: string, path: string, act?: Screen["act"]): Screen => ({ name: `a-${name}`, url: `${TEST_ORIGIN}/admin/${path}`, as: "owner", act });
  const screens: Screen[] = [
    { name: "g-booking", url: tenantUrl("alte-muehle") },
    { name: "g-booking-time", url: tenantUrl("alte-muehle"), act: pickTime },
    { name: "g-booking-contact", url: tenantUrl("alte-muehle"), act: async (p) => { await pickTime(p); await p.getByRole("button", { name: "Weiter", exact: true }).click(); await p.getByLabel("Vorname").waitFor(); } },
    { name: "g-booking-dark", url: tenantUrl("hafenkueche") },
    { name: "g-booking-compact", url: tenantUrl("weinstube-rebstock") },
    { name: "g-booking-en", url: tenantUrl("green-fork") },
    { name: "g-booking-plain", url: tenantUrl("cafe-morgenrot") },
    { name: "g-booking-closed", url: tenantUrl("biergarten-am-see") },
    { name: "g-embed", url: tenantUrl("cafe-morgenrot", "/embed") },
    { name: "g-manage", url: manage("tomorrow-confirmed") },
    { name: "g-manage-dark", url: manage("tomorrow-confirmed", "hafenkueche") },
    { name: "g-verify", url: tenantUrl("hafenkueche", `/verify?token=${fixedToken("verify:hafenkueche:verify-open", 32)}`) },
    { name: "g-waitlist-form", url: tenantUrl(waiting.restaurant.slug), act: async (p) => {
      const full = p.getByRole("button", { name: /, ausgebucht$/ }).first();
      if (tomorrow.slice(0, 7) !== todayStr().slice(0, 7)) await p.getByRole("button", { name: "Nächster Monat" }).click();
      await full.click(); await p.getByRole("button", { name: "Auf die Warteliste" }).click(); await p.getByLabel("Vorname").waitFor();
    } },
    { name: "g-waitlist", url: tenantUrl(waiting.restaurant.slug, `/manage/waitlist?token=${encodeURIComponent(waitlistToken(entry.id)!)}`) },
    { name: "g-loyalty", url: tenantUrl("alte-muehle", "/loyalty") },
    { name: "m-login", url: `${TEST_ORIGIN}/my/login` },
    { name: "m-home", url: `${TEST_ORIGIN}/my`, as: "guest" },
    { name: "m-card", url: `${TEST_ORIGIN}/my`, as: "guest", act: async (p) => { await p.locator("a[href*='/my/cards/']").first().click(); await p.waitForURL(/cards/); } },
    { name: "m-settings", url: `${TEST_ORIGIN}/my/settings`, as: "guest" },
    { name: "e-confirmed", url: "", html: () => mail("confirmed") },
    { name: "e-reminder", url: "", html: () => mail("event") },
    { name: "e-reset", url: "", html: () => mail("invite") },
    { name: "s-login", url: `${TEST_ORIGIN}/login` },
    { name: "s-signup", url: `${TEST_ORIGIN}/signup` },
    { name: "s-home", url: `${TEST_ORIGIN}/` },
    { name: "s-preise", url: `${TEST_ORIGIN}/preise` },
    { name: "s-ueber-uns", url: `${TEST_ORIGIN}/ueber-uns` },
    { name: "s-support", url: `${TEST_ORIGIN}/support` },
    { name: "s-features", url: `${TEST_ORIGIN}/features` },
    { name: "s-finder", url: `${TEST_ORIGIN}/tarif-finder` },
    { name: "s-forgot", url: `${TEST_ORIGIN}/forgot-password` },
    { name: "s-restaurants", url: `${TEST_ORIGIN}/restaurants` },
    admin("dashboard", "dashboard"),
    admin("calendar", "calendar"),
    admin("reservations", "reservations"),
    admin("reservation-open", "reservations", async (p) => { await p.getByText(/Schmidt|Müller|Koch|Wagner/).filter({ visible: true }).first().click(); await p.waitForTimeout(500); }),
    admin("reservation-new", "reservations", async (p) => { await p.getByRole("button", { name: "Neue Reservierung" }).first().click(); await p.getByRole("dialog").waitFor(); }),
    admin("events", "events"),
    admin("resources", "resources"),
    admin("tables", "tables"),
    admin("guests", "guests"),
    admin("analytics", "analytics"),
    admin("booking-page", "booking-page"),
    admin("loyalty", "loyalty"),
    admin("staff-app", "staff-app"),
    admin("billing", "billing"),
    admin("activity", "activity"),
    ...["profile", "hours", "booking", "notifications", "messages", "import", "export", "account"].map((tab) => admin(`set-${tab}`, `settings?tab=${tab}`)),
    admin("set-tables", "settings/tables"),
    admin("set-team", "settings/team"),
    admin("set-roles", "settings/roles"),
    admin("set-connections", "settings/connections"),
    admin("set-api-keys", "settings/api-keys"),
    admin("webhooks", "webhooks"),
    admin("support", "support"),
    ...["overview", "restaurants", "organisations", "users", "billing", "activity", "documentation", "settings"].map((p): Screen => ({ name: `p-${p}`, url: `${TEST_ORIGIN}/platform/${p}`, as: "platform" })),
  ];
  const only = (process.env.SHOTS_ONLY ?? "").split(" ").filter(Boolean);
  const wanted = only.length ? screens.filter((s) => only.some((o) => s.name.startsWith(o))) : screens;

  // Once, before the two run side by side: a two-factor code works once.
  await login("kathrin.berger@wirtshausgruppe.test", STAFF_PASSWORD);
  await login("admin@platzeo.test", STAFF_PASSWORD);
  await Promise.all([true, false].map(async (phone) => {
    const contexts = new Map<Who, BrowserContext>();
    for (const who of [undefined, "owner", "platform", "guest"] as Who[]) {
      const context = await open(browser, phone);
      if (who === "guest") {
        await context.addCookies([{ name: "platzeo_guest_session", value: fixedToken("guest-session:anna-active", 48), domain: "localhost", path: "/", httpOnly: true, secure: false, sameSite: "Lax" }]);
      }
      if (who === "owner") await loginAs(context, "kathrin.berger@wirtshausgruppe.test", STAFF_PASSWORD);
      if (who === "platform") await loginAs(context, "admin@platzeo.test", STAFF_PASSWORD);
      contexts.set(who, context);
    }
    const done: string[] = [];
    const queue = [...wanted];
    await Promise.all([0, 1, 2, 3].map(async () => {
      for (let s = queue.shift(); s; s = queue.shift()) {
        const name = `${s.name}${phone ? "-m" : "-d"}`;
        const page = await contexts.get(s.as)!.newPage();
        try {
          if (s.html) await page.setContent(await s.html());
          else await page.goto(s.url, { waitUntil: "load" });
          await page.waitForLoadState("networkidle", { timeout: 1_500 }).catch(() => {});
          await s.act?.(page);
          await page.waitForTimeout(500);
          await audit(page, name, phone);
        } catch (err) {
          report.push(`## ${name} FAILED ${String(err).split("\n")[0]}`);
        }
        await shoot(page, name, phone).then(() => done.push(name), (err) => report.push(`## ${name} NO PICTURE ${String(err).split("\n")[0]}`));
        await page.close();
      }
    }));
    const order = wanted.map((s) => `${s.name}${phone ? "-m" : "-d"}`).filter((n) => done.includes(n));
    const size = phone ? 5 : 4;
    for (let i = 0; i < order.length; i += size) {
      const file = `_sheet-${phone ? "m" : "d"}-${String(i / size + 1).padStart(2, "0")}`;
      report.push(`# ${file}: ${order.slice(i, i + size).join(" ")}`);
      await (phone ? sheet(order.slice(i, i + size), file, 300, 1100, 5) : sheet(order.slice(i, i + size), file, 760, 520, 2));
    }
    for (const context of contexts.values()) await context.close();
  }));
  writeFileSync(`${OUT}/_report.txt`, report.join("\n"));
  expect(report.length).toBeGreaterThan(0);
});
