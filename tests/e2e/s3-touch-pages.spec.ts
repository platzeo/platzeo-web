// AO-33 and S3CI-04, owner's answer of 2026-10-12: on a touch screen every
// control is at least 44 px high and every field has 16 px text (below that
// iOS zooms into the page); with a mouse the controls stay compact.
//
// s3-design.spec.ts covers the shared Input, Select and Button. This file
// covers the pages that draw controls of their own: the activity log (admin
// and platform), the guest search, the loyalty forms, the settings tabs and
// their switches and row buttons, the booking page editor, the floor plan's
// area buttons, team and roles, and the platform pages with their menu; and
// the guest pages (S3R5-01): the booking page with all its steps, the event
// text, the embed, the manage page, the loyalty pages and /my.
// Further: the admin dialogs and drawers with their disclosures and the
// restaurant switcher (AO-33), and stand-alone links (S3CJ-03, links in
// running text and names or figures in tables stay as they are). The staff
// app page: its device disclosures and the "Sitzungen" dialog, which is the
// shared dialog (AO-33, S3CK-03).
//
// The "phone" and "tablet" projects emulate touch (pointer: coarse),
// "desktop" has a mouse.
import { createHash, randomBytes } from "crypto";
import { eq } from "drizzle-orm";
import { addDaysStr, todayStr, zonedDateTime } from "@/lib/dates";
import { db, schema } from "../helpers/db";
import { tenantUrl, uniqueEmail } from "../helpers/env";
import { createBookableRestaurant, createOwnedRestaurant, createPlatformAdmin, createUser } from "../helpers/fixtures";
import { mailLink, toTestUrl, waitForMail } from "../helpers/mailpit";
import { addMember, createFullRestaurant, createOrganisation, pairDevice } from "../helpers/roles";
import { expect, loginAs, test, type Page } from "./fixtures";

type Control = { n: string; h: number; fs: number };

/** Every visible control under 44 px and every field with text under 16 px. */
async function tooSmall(page: Page): Promise<string[]> {
  await page.waitForLoadState("networkidle").catch(() => {});
  const found = await page.evaluate(() => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      if (!(r.width > 0 && r.height > 0) || s.visibility === "hidden" || s.display === "none") return false;
      if (r.right <= 0 || r.left >= innerWidth) return false;
      return !el.closest("[hidden], [aria-hidden='true'], [inert]");
    };
    const name = (el: Element) =>
      (el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.textContent || el.getAttribute("type") || el.tagName)
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, 40);
    const box = (el: Element) => ({
      n: `${el.tagName.toLowerCase()} ${name(el)}`,
      h: el.getBoundingClientRect().height,
      fs: parseFloat(getComputedStyle(el).fontSize),
    });
    const fields = [
      ...document.querySelectorAll(
        "input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=color]):not([type=file]):not([type=range]), select, textarea",
      ),
    ]
      .filter(visible)
      .map(box);
    const controls = [...document.querySelectorAll("button, [role=button], [role=switch], [role=tab], nav a")]
      .filter(visible)
      .map(box);
    return { fields, controls };
  });
  return [
    ...found.fields.filter((f: Control) => f.h < 43.5 || f.fs < 16).map((f: Control) => `${f.n}: ${Math.round(f.h)} px, ${f.fs} px text`),
    ...found.controls.filter((c: Control) => c.h < 43.5).map((c: Control) => `${c.n}: ${Math.round(c.h)} px`),
  ];
}

async function height(page: Page, selector: string): Promise<{ h: number; fs: number }> {
  return page.locator(selector).first().evaluate((el) => ({
    h: el.getBoundingClientRect().height,
    fs: parseFloat(getComputedStyle(el).fontSize),
  }));
}

async function ownerWithAreas() {
  const org = await createOrganisation("Wirtshaus Finger GmbH");
  const home = await createOwnedRestaurant({ orgId: org.id, name: "Wirtshaus Finger" });
  const [inside, terrace] = await db
    .insert(schema.areas)
    .values([
      { restaurantId: home.restaurant.id, name: "Gaststube" },
      { restaurantId: home.restaurant.id, name: "Terrasse" },
    ])
    .returning();
  await db.insert(schema.tables).values([
    { restaurantId: home.restaurant.id, name: "G1", areaId: inside.id, minCapacity: 1, maxCapacity: 4 },
    { restaurantId: home.restaurant.id, name: "T9", areaId: terrace.id, minCapacity: 1, maxCapacity: 4 },
  ]);
  return home;
}

test("the admin pages' own controls are finger-sized on touch and compact with a mouse (AO-33)", async ({ page, context }, testInfo) => {
  test.setTimeout(120_000);
  const touch = testInfo.project.name !== "desktop";
  const home = await ownerWithAreas();
  await loginAs(context, home.owner.email, home.owner.password);

  const views: [string, string[]][] = [
    ["/admin/activity", []],
    ["/admin/guests", []],
    ["/admin/loyalty", ["Programm", "Ausgeben"]],
    ["/admin/settings", ["Öffnungszeiten", "Buchungseinstellungen", "Benachrichtigungen", "Mein Konto"]],
    ["/admin/booking-page", ["Design & Layout", "Formularfelder", "Widgets"]],
    ["/admin/tables", []],
    ["/admin/settings/tables", []],
    ["/admin/settings/team", []],
    ["/admin/settings/roles", []],
  ];
  if (touch) {
    const problems: string[] = [];
    for (const [path, tabs] of views) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      for (const small of await tooSmall(page)) problems.push(`${path}: ${small}`);
      for (const tab of tabs) {
        // The page's own tabs (a tab list or the section list), not a
        // header button of the same name such as "Benachrichtigungen".
        const own = page.locator("nav, [role=tablist]");
        await own.getByRole("tab", { name: tab, exact: true }).or(own.getByRole("button", { name: tab, exact: true })).first().click();
        for (const small of await tooSmall(page)) problems.push(`${path} [${tab}]: ${small}`);
      }
    }
    expect(problems).toEqual([]);
    return;
  }

  // With a mouse the sizes these pages had before stay.
  await page.goto("/admin/activity");
  const search = await height(page, "input[type=search], input[placeholder='Im Protokoll suchen']");
  expect(search.h).toBeLessThan(40);
  expect(search.fs).toBe(14);
  await page.goto("/admin/settings");
  const tab = await height(page, "nav[aria-label='Bereiche der Einstellungen'] button");
  expect(tab.h).toBeLessThan(40);
  await page.goto("/admin/booking-page");
  const online = await height(page, "[role=switch][aria-label='Online-Buchung']");
  expect(online.h).toBe(24);
  await page.goto("/admin/tables");
  const chip = await page.getByRole("button", { name: "Gaststube", exact: true }).first().evaluate((el) => el.getBoundingClientRect().height);
  expect(chip).toBeLessThan(40);
});

test("the platform pages and their menu are finger-sized on touch and compact with a mouse (S3CI-04)", async ({ page, context }, testInfo) => {
  test.setTimeout(120_000);
  const touch = testInfo.project.name !== "desktop";
  const admin = await createPlatformAdmin();
  await loginAs(context, admin.email, admin.password);

  const paths = ["/platform/overview", "/platform/organisations", "/platform/restaurants", "/platform/users", "/platform/billing", "/platform/activity", "/platform/documentation"];
  if (touch) {
    const problems: string[] = [];
    for (const path of paths) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      for (const small of await tooSmall(page)) problems.push(`${path}: ${small}`);
    }
    // The menu of a phone, with its close and sign-out buttons.
    const menu = page.getByRole("button", { name: "Menü öffnen" });
    if (await menu.isVisible()) {
      await menu.click();
      await expect(page.getByRole("button", { name: "Menü schließen" })).toBeVisible();
      for (const small of await tooSmall(page)) problems.push(`menu: ${small}`);
    }
    expect(problems).toEqual([]);
    return;
  }

  await page.goto("/platform/billing");
  const select = await height(page, "main select");
  expect(select.h).toBeLessThan(40);
  expect(select.fs).toBe(14);
  await page.goto("/platform/organisations");
  const search = await height(page, "main input[type=search], main input[placeholder^='Name']");
  expect(search.fs).toBe(14);
});

/** A day of the booking calendar: the first one that can be booked. */
const bookableDay = (page: Page) => page.locator(".grid-cols-7 > button:not([disabled])").first();

test("the guest pages are finger-sized on touch and compact with a mouse, and the days stay inside the calendar (S3R5-01)", async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  const touch = testInfo.project.name !== "desktop";
  // Stepper for the party size, time buttons, an occasion select, links to
  // the restaurant's legal pages, and an event whose text is folded.
  const { restaurant: stepper } = await createBookableRestaurant({
    name: "Wirtshaus Finger",
    guestCountStyle: "stepper",
    occasionVisible: true,
    impressumUrl: "https://wirtshaus-finger.example/impressum",
    privacyUrl: "https://wirtshaus-finger.example/datenschutz",
  });
  const day = addDaysStr(todayStr(), 9);
  await db.insert(schema.events).values({
    restaurantId: stepper.id,
    title: "Weinabend",
    slug: "weinabend",
    description: "Fünf Gänge und sieben Weine. ".repeat(20),
    startsAt: zonedDateTime(day, "19:00"),
    endsAt: zonedDateTime(day, "22:30"),
    published: true,
    signupEnabled: true,
    signupCapacity: 20,
  });
  // Buttons for the party size and a select for the time.
  const { restaurant: dropdown } = await createBookableRestaurant({ name: "Wirtshaus Auswahl", timeSlotStyle: "dropdown" });
  const org = await createOrganisation("Wirtshaus Karte GmbH");
  const full = await createFullRestaurant(org.id, "karte");

  const problems: string[] = [];
  const look = async (where: string) => {
    for (const small of await tooSmall(page)) problems.push(`${where}: ${small}`);
  };

  // The booking page, step by step, up to the manage page from the mail.
  await page.goto(tenantUrl(stepper.slug));
  await expect(bookableDay(page)).toBeVisible();
  await page.getByRole("button", { name: "Eine Person mehr" }).click();
  if (touch) await look("booking page");
  else {
    const arrow = await height(page, "button[aria-label='Nächster Monat']");
    expect(arrow.h).toBe(40);
    const minus = await height(page, "button[aria-label='Eine Person weniger']");
    expect(minus.h).toBe(40);
    const more = await page.getByRole("button", { name: /mehr lesen/i }).first().boundingBox();
    expect(more!.height).toBeLessThan(40);
  }
  // The days keep inside the calendar, at any width (MA-W17).
  const days = await page.locator(".grid-cols-7 > button").evaluateAll((cells) => {
    const grid = cells[0].parentElement!.getBoundingClientRect();
    const r = cells.map((c) => c.getBoundingClientRect());
    return { right: Math.max(...r.map((x) => x.right)), gridRight: grid.right, w: r[0].width, h: r[0].height };
  });
  expect(days.right).toBeLessThanOrEqual(days.gridRight + 0.5);
  if (touch) expect(days.h).toBeGreaterThanOrEqual(43.5);
  else expect(days.h).toBeCloseTo(days.w, 0);

  await page.getByRole("button", { name: /mehr lesen/i }).first().click();
  if (touch) await look("event text opened");
  await bookableDay(page).click();
  const times = page.locator("[role=group][aria-labelledby$='-time-label'] button");
  await times.first().click();
  if (touch) await look("day and time chosen");
  else expect((await times.first().boundingBox())!.height).toBe(40);
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByRole("button", { name: /Besondere Wünsche/ }).click();
  if (touch) await look("guest step");
  else expect((await height(page, "form select")).h).toBeLessThan(43.5);
  const email = uniqueEmail("finger");
  await page.locator("input[name=firstName]").fill("Tara");
  await page.locator("input[name=lastName]").fill("Touch");
  await page.locator("input[name=email]").fill(email);
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  if (touch) await look("confirm step");
  await page.getByRole("button", { name: "Jetzt reservieren" }).click();
  await expect(page.getByRole("heading", { name: "Reservierung bestätigt!" })).toBeVisible();
  const mail = await waitForMail({ to: email, subject: "Reservierung bestätigt" });
  await page.goto(toTestUrl(mailLink(mail, "/manage?token=")));
  await page.getByRole("button", { name: /stornieren/i }).first().click();
  await expect(page.getByRole("button", { name: "Ja, stornieren" })).toBeVisible();
  if (touch) await look("manage page, cancel asked");
  else expect((await page.getByRole("button", { name: "Ja, stornieren" }).boundingBox())!.height).toBeLessThan(43.5);

  if (touch) {
    // Party size buttons and the time select, on the page and in the embed.
    for (const path of ["", "/embed"]) {
      await page.goto(tenantUrl(dropdown.slug, path));
      await bookableDay(page).click();
      await expect(page.locator("select[aria-labelledby$='-time-label']")).toBeVisible();
      await look(`dropdown${path}`);
    }
    for (const path of ["/loyalty", `/loyalty/${full.card.id}`]) {
      await page.goto(tenantUrl(full.restaurant.slug, path));
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      await look(path.split("/").slice(0, 2).join("/"));
    }
    await page.goto("/my/login");
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await look("/my/login");
    expect(problems).toEqual([]);
  }
});

/** As tooSmall, plus every visible `summary` (a disclosure is a button too). */
async function tooSmallInDialogs(page: Page): Promise<string[]> {
  const problems = await tooSmall(page);
  const summaries = await page.locator("summary").evaluateAll((all) =>
    all
      .filter((el) => el.getBoundingClientRect().height > 0 && !el.closest("[hidden], [aria-hidden='true'], [inert]"))
      .map((el) => ({ n: (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40), h: el.getBoundingClientRect().height })),
  );
  return [...problems, ...summaries.filter((x) => x.h < 43.5).map((x) => `summary ${x.n}: ${Math.round(x.h)} px`)];
}

/** Clicks a header action; on a phone it may sit in the "Weitere Aktionen" menu. */
async function headerAction(page: Page, name: string) {
  const direct = page.getByRole("button", { name, exact: true }).filter({ visible: true });
  if (await direct.count()) {
    await direct.first().click();
    return;
  }
  await page.getByRole("button", { name: "Weitere Aktionen" }).click();
  await page.getByRole("menuitem", { name }).click();
}

type Found = ReturnType<Page["locator"]>;

/** Height and text size of the first visible match. */
async function size(locator: Found): Promise<{ h: number; fs: number }> {
  const first = locator.filter({ visible: true }).first();
  await expect(first).toBeVisible();
  return first.evaluate((el) => ({ h: el.getBoundingClientRect().height, fs: parseFloat(getComputedStyle(el).fontSize) }));
}

test("the admin dialogs and drawers, their disclosures and the restaurant switcher are finger-sized on touch (AO-33)", async ({ page, context }, testInfo) => {
  test.setTimeout(180_000);
  const touch = testInfo.project.name !== "desktop";
  const org = await createOrganisation("Wirtshaus Dialog GmbH");
  const home = await createFullRestaurant(org.id, "dialog");
  const second = await createFullRestaurant(org.id, "dialog2");
  const owner = await createUser({ role: "org_owner", orgId: org.id });
  await addMember(owner.user.id, home.restaurant.id, "restaurant_owner");
  await addMember(owner.user.id, second.restaurant.id, "restaurant_owner");
  await loginAs(context, owner.email, owner.password);

  const views: [string, string, (() => Promise<void>)?][] = [
    ["new table", "/admin/settings/tables", () => page.getByRole("button", { name: "Neuer Tisch", exact: true }).filter({ visible: true }).first().click()],
    ["new event", "/admin/events", () => headerAction(page, "Neue Veranstaltung")],
    ["new activity", "/admin/resources", () => headerAction(page, "Aktivität anlegen")],
    ["new reservation", "/admin/reservations", () => headerAction(page, "Neue Reservierung")],
    ["guest drawer", "/admin/guests", () => page.locator("button[data-guest-row]").filter({ visible: true }).first().click()],
    ["roles", "/admin/settings/roles"],
    ["new role", "/admin/settings/roles", () => page.getByRole("button", { name: "Eigene Rolle anlegen" }).click()],
    ["webhooks", "/admin/webhooks"],
    ["new webhook", "/admin/webhooks", () => headerAction(page, "Neuer Webhook")],
    ["new API key", "/admin/settings/api-keys", () => page.getByRole("button", { name: "Schlüssel erstellen" }).click()],
    ["invite", "/admin/settings/team", () => page.getByRole("button", { name: "Person einladen" }).click()],
  ];

  if (touch) {
    const problems: string[] = [];
    for (const [label, path, open] of views) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      await page.waitForLoadState("networkidle").catch(() => {});
      if (open) {
        await open();
        await page.waitForTimeout(500);
      }
      for (const small of await tooSmallInDialogs(page)) problems.push(`${label}: ${small}`);
    }
    // The restaurant switcher, in the sidebar or in the phone's menu.
    await page.goto("/admin/dashboard");
    const switcher = page.getByRole("button", { name: "Restaurant wechseln" });
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    if (!(await switcher.isVisible())) await page.getByRole("button", { name: "Menü öffnen" }).click();
    const h = (await size(switcher)).h;
    if (h < 43.5) problems.push(`switcher: ${Math.round(h)} px`);
    expect(problems).toEqual([]);
    return;
  }

  // With a mouse: as compact as before.
  await page.goto("/admin/dashboard");
  expect((await size(page.getByRole("button", { name: "Restaurant wechseln" }))).h).toBe(36);
  await page.goto("/admin/events");
  await headerAction(page, "Neue Veranstaltung");
  expect((await size(page.locator("#ev-description"))).fs).toBe(14);
  await page.goto("/admin/settings/roles");
  expect((await size(page.locator("summary"))).h).toBeLessThan(40);
  await page.goto("/admin/webhooks");
  expect((await size(page.locator("summary"))).h).toBeLessThan(40);
});

test("stand-alone links are finger-sized on touch and stay as they were with a mouse (S3CJ-03)", async ({ page, context }, testInfo) => {
  test.setTimeout(150_000);
  const touch = testInfo.project.name !== "desktop";
  const org = await createOrganisation("Wirtshaus Link GmbH");
  const home = await createFullRestaurant(org.id, "link");
  await db.update(schema.restaurants).set({ phone: "+49 69 1234560" }).where(eq(schema.restaurants.id, home.restaurant.id));
  const owner = await createUser({ role: "org_owner", orgId: org.id });
  await addMember(owner.user.id, home.restaurant.id, "restaurant_owner");
  await pairDevice(owner.user.id, home.restaurant.id);
  // A booking in a few days with a manage link.
  const [booking] = await db
    .insert(schema.reservations)
    .values({ restaurantId: home.restaurant.id, guestId: home.guest.id, date: addDaysStr(todayStr(), 5), time: "19:00", partySize: 2, status: "confirmed" })
    .returning();
  const token = randomBytes(24).toString("base64url");
  await db.insert(schema.reservationManageTokens).values({ reservationId: booking.id, token: createHash("sha256").update(token).digest("hex") });
  const [category] = await db.insert(schema.docCategories).values({ slug: `s3r7-${randomBytes(4).toString("hex")}`, title: "Prüfkategorie" }).returning();
  const [article] = await db
    .insert(schema.docArticles)
    .values({ categoryId: category.id, slug: `s3r7-${randomBytes(4).toString("hex")}`, title: "Prüfartikel", body: "Text", published: true })
    .returning();
  const manage = tenantUrl(home.restaurant.slug, `/manage?token=${token}`);

  // [name, address, link, text must be 16 px on touch]
  const owners: [string, string, Found, boolean?][] = [
    ["team devices", "/admin/settings/team", page.getByRole("link", { name: "1 Gerät" })],
    ["manage phone", manage, page.getByRole("link", { name: "+49 69 1234560" })],
    ["manage another booking", manage, page.getByRole("link", { name: "Weitere Reservierung" })],
    ["manage bad link", tenantUrl(home.restaurant.slug, "/manage?token=nope"), page.getByRole("link", { name: "Zur Buchungsseite" })],
    ["/my forgot back", "/my/forgot-password", page.getByRole("link", { name: "Zurück zur Anmeldung" })],
    ["/my logo", "/my/login", page.locator("header a[href='/my']")],
  ];
  // A guest account with a password and a session, for /my/settings.
  const guestEmail = uniqueEmail("s3r8-link");
  const [account] = await db
    .insert(schema.guestAccounts)
    .values({ email: guestEmail, firstName: "Greta", lastName: "Link", emailVerifiedAt: new Date(), passwordHash: "$2a$04$notarealhashnotarealhashnotarealhashnotarealhashnota" })
    .returning();
  const guestSession = randomBytes(48).toString("base64url");
  await db.insert(schema.guestSessions).values({
    accountId: account.id,
    token: createHash("sha256").update(guestSession).digest("hex"),
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  const admin = await createPlatformAdmin();
  const platform: [string, string, Found, boolean?][] = [
    ["editor back", `/platform/documentation/${article.id}`, page.getByRole("link", { name: "Zurück zur Dokumentation" })],
    ["editor preview", `/platform/documentation/${article.id}`, page.getByRole("link", { name: "Vorschau" }), true],
    ["billing overview", "/platform/billing", page.getByRole("link", { name: /Zur Übersicht mit Testphasen/ })],
    ["new restaurant back", "/platform/restaurants/new", page.locator("header a[href='/platform/restaurants']")],
  ];

  const problems: string[] = [];
  const measured: Record<string, { h: number; fs: number }> = {};
  const run = async (list: [string, string, Found, boolean?][]) => {
    for (const [name, path, link, text16] of list) {
      await page.goto(path);
      const s = await size(link);
      measured[name] = s;
      if (s.h < 43.5) problems.push(`${name}: ${Math.round(s.h)} px`);
      if (text16 && s.fs < 16) problems.push(`${name}: ${s.fs} px text`);
    }
  };
  await loginAs(context, owner.email, owner.password);
  await run(owners);
  await context.clearCookies();
  await loginAs(context, admin.email, admin.password);
  await run(platform);
  await context.clearCookies();

  // /my: "Passwort vergessen?" after the address on the login page, and next
  // to the button on the settings page (S3CJ-03, found by check-k).
  await page.goto("/my/login");
  await page.locator("input[type=email]").fill(guestEmail);
  await page.locator("form button[type=submit]").first().click();
  const loginForgot = await size(page.getByRole("link", { name: "Passwort vergessen?" }));
  measured["/my login forgot"] = loginForgot;
  if (loginForgot.h < 43.5) problems.push(`/my login forgot: ${Math.round(loginForgot.h)} px`);
  await context.addCookies([
    { name: "platzeo_guest_session", value: guestSession, domain: "localhost", path: "/", httpOnly: true, sameSite: "Lax" },
  ]);
  await page.goto("/my/settings");
  const settingsForgot = await size(page.getByRole("link", { name: "Passwort vergessen?" }));
  measured["/my settings forgot"] = settingsForgot;
  if (settingsForgot.h < 43.5) problems.push(`/my settings forgot: ${Math.round(settingsForgot.h)} px`);

  if (touch) {
    expect(problems).toEqual([]);
    return;
  }
  // With a mouse nothing grows: the arrows keep 32 px, the links their line.
  expect(measured["editor back"].h).toBe(32);
  expect(measured["new restaurant back"].h).toBe(32);
  expect(measured["editor preview"].fs).toBe(12);
  for (const [name, s] of Object.entries(measured)) {
    if (!name.endsWith("back") || name === "/my forgot back") expect(s.h, name).toBeLessThan(30);
  }
});

test("the staff app page's device disclosures and its sessions dialog are finger-sized on touch and a real dialog (AO-33, S3CK-03)", async ({ page, context }, testInfo) => {
  test.setTimeout(120_000);
  const touch = testInfo.project.name !== "desktop";
  const org = await createOrganisation("Wirtshaus Geräte GmbH");
  const home = await createFullRestaurant(org.id, "geraete");
  const owner = await createUser({ role: "org_owner", orgId: org.id, firstName: "Paula", lastName: "Paarung" });
  await addMember(owner.user.id, home.restaurant.id, "restaurant_owner");
  await pairDevice(owner.user.id, home.restaurant.id);
  await loginAs(context, owner.email, owner.password);

  await page.goto("/admin/staff-app");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await page.locator("button[aria-pressed]").filter({ hasText: "Paula Paarung" }).first().click();
  const disclosure = await size(page.locator("summary").filter({ hasText: "Was dieses Gerät kann" }));
  if (touch) expect(disclosure.h, "disclosure 'Was dieses Gerät kann'").toBeGreaterThanOrEqual(43.5);
  else expect(disclosure.h).toBeLessThan(40);

  // "Sitzungen": a dialog with a name, a named close button, Escape closes
  // it, focus moves into it and back to the button that opened it.
  const opener = page.getByRole("button", { name: "Sitzungen", exact: true }).first();
  await opener.click();
  const dialog = page.getByRole("dialog", { name: /Sitzungen – Testgerät/ });
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  const close = dialog.getByRole("button", { name: "Schließen" });
  const closeSize = await size(close);
  if (touch) expect(closeSize.h, "close button").toBeGreaterThanOrEqual(43.5);
  if (touch) expect(await tooSmallInDialogs(page)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  // The close button closes it too.
  await opener.click();
  await expect(dialog).toBeVisible();
  await close.click();
  await expect(dialog).toBeHidden();
});

test("the filter selects of the platform stay inside a 320 px phone (S3CN-01)", async ({ page, context }) => {
  test.skip(test.info().project.name === "desktop", "touch only");
  const admin = await createPlatformAdmin();
  await loginAs(context, admin.email, admin.password);
  await page.setViewportSize({ width: 320, height: 640 });
  for (const path of ["/platform/billing", "/platform/users", "/platform/restaurants"]) {
    await page.goto(path);
    const selects = page.locator("main select");
    await expect(selects.first(), path).toBeVisible();
    for (const box of await selects.evaluateAll((els) =>
      els.map((el) => ({ right: el.getBoundingClientRect().right, label: el.getAttribute("aria-label") ?? el.id })),
    )) {
      expect(box.right, `${path} ${box.label} ends inside the screen`).toBeLessThanOrEqual(320);
    }
  }
});
