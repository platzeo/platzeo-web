/**
 * The guest page of the admin (/admin/guests) at 1440, 820 and 390 px: the
 * list tells who is who at every width, the search finds names as staff type
 * them, the drawer words dates and times in German and keeps unsaved input,
 * and export and delete are there for the roles that may use them.
 *
 * Browser tests share one database, so every test builds its own restaurant.
 * What the routes store and refuse is checked in tests/api/guests.api.test.ts.
 */
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { db, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createOwnedRestaurant, createUser, type OwnedRestaurant, type TestUser } from "../helpers/fixtures";
import { addMember, createOrganisation } from "../helpers/roles";
import { addDaysStr, todayStr } from "@/lib/dates";
import { WALKIN_GUEST_EMAIL } from "@/lib/guest-placeholder";
import { expect, expectNoHorizontalOverflow, loginAs, test, type Page } from "./fixtures";

type House = OwnedRestaurant & {
  manager: TestUser;
  host: TestUser;
  guests: Record<"anna" | "juergen" | "cagla" | "sean" | "long" | "caller", typeof schema.guests.$inferSelect>;
};

const LONG_NAME = "Maximilian-Alexander Freiherr von und zu Hohenlohe-Waldenburg-Schillingsfürst";

/**
 * A restaurant with guests whose names and numbers are awkward to type. It
 * sits in an organisation: one without answers 409 for its billing state on
 * every admin page, which would be a console error in every test here.
 */
async function house(): Promise<House> {
  const org = await createOrganisation("Gästehaus GmbH");
  const home = await createOwnedRestaurant({ orgId: org.id });
  const restaurantId = home.restaurant.id;
  const manager = await createUser({ role: "manager", restaurantId });
  const host = await createUser({ role: "host", restaurantId });

  const [anna, juergen, cagla, sean, long, caller] = await db
    .insert(schema.guests)
    .values([
      { restaurantId, firstName: "Anna", lastName: "Schmidt", email: uniqueEmail("anna.schmidt"), phone: "+49 176 20000013", notes: "Sitzt gern am Fenster." },
      { restaurantId, firstName: "Jürgen", lastName: "Weißmüller", email: uniqueEmail("j.weissmueller"), phone: "069 123456", noShowCount: 2 },
      { restaurantId, firstName: "Çağla", lastName: "Öztürk", email: uniqueEmail("cagla"), phone: "0151 5550001" },
      { restaurantId, firstName: "Seán", lastName: "O'Connor", email: uniqueEmail("sean"), phone: "" },
      { restaurantId, firstName: LONG_NAME.split(" ")[0], lastName: LONG_NAME.split(" ").slice(1).join(" "), email: uniqueEmail("hohenlohe-waldenburg-schillingsfuerst.lange.adresse"), phone: "+49 7942 000000" },
      // Known by phone only: stored with a placeholder address.
      { restaurantId, firstName: "Paul", lastName: "Anrufer", email: "tel-01715550002-anrufer-paul@platzeo.invalid", phone: "0171 5550002" },
      // The row all walk-ins share. Not a person.
      { restaurantId, firstName: "Walk-in", lastName: "", email: WALKIN_GUEST_EMAIL },
    ])
    .returning();

  const today = todayStr();
  await db.insert(schema.reservations).values([
    // Anna: an old visit, a recent one, a cancelled one. Nothing ahead.
    { restaurantId, guestId: anna.id, tableId: home.tables[1].id, date: addDaysStr(today, -60), time: "12:30", partySize: 2, status: "completed" },
    { restaurantId, guestId: anna.id, tableId: home.tables[2].id, date: addDaysStr(today, -2), time: "19:00", partySize: 4, status: "completed", notes: "Geburtstag der Mutter", occasion: "Geburtstag" },
    { restaurantId, guestId: anna.id, date: addDaysStr(today, -30), time: "20:15", partySize: 3, status: "cancelled" },
    // Jürgen comes tomorrow.
    { restaurantId, guestId: juergen.id, tableId: home.tables[0].id, date: addDaysStr(today, 1), time: "18:00", partySize: 2, status: "confirmed" },
  ]);
  const [program] = await db
    .insert(schema.loyaltyPrograms)
    .values({ restaurantId, slug: Math.random().toString(36).slice(2, 10), active: true, rewardTitle: "Ein Hauptgericht gratis" })
    .returning();
  await db.insert(schema.loyaltyCards).values({
    programId: program.id,
    guestId: anna.id,
    cardNumber: `E2E-${Math.random().toString(36).slice(2, 12)}`,
    qrToken: `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`,
    stampCount: 7,
  });

  return { ...home, manager, host, guests: { anna, juergen, cagla, sean, long, caller } };
}

const rows = (page: Page) => page.locator("[data-guest-row]");
const row = (page: Page, name: string) => rows(page).filter({ hasText: name });
const searchBox = (page: Page) => page.getByPlaceholder("Name, E-Mail oder Telefon…");
// A closed drawer stays in the page for its slide animation, inert.
const drawer = (page: Page) =>
  page.locator('div:not([inert]) > [role="dialog"]').filter({ has: page.getByRole("heading", { name: "Gast-Details" }) });

async function openGuests(page: Page, context: Parameters<typeof loginAs>[0], user: TestUser) {
  await loginAs(context, user.email, user.password);
  await page.goto("/admin/guests");
  await expect(rows(page).first()).toBeVisible();
}

async function openGuest(page: Page, name: string) {
  await row(page, name).click();
  await expect(drawer(page).getByRole("heading", { name: "Statistik" })).toBeVisible();
}

test("every row shows who it is, and nothing collides", { tag: ["@tablet", "@phone"] }, async ({ page, context, issues }) => {
  const h = await house();
  await openGuests(page, context, h.host);

  // People only: the shared walk-in row is not a guest, a placeholder is not an address.
  await expect(rows(page)).toHaveCount(6);
  await expect(page.getByText("platzeo.invalid")).toHaveCount(0);
  await expect(row(page, "Paul Anrufer")).toContainText("0171 5550002");
  await expectNoHorizontalOverflow(page);

  const report = await rows(page).evaluateAll((list) =>
    list.map((el) => {
      const box = el.getBoundingClientRect();
      const name = el.querySelector("[data-guest-name]")!;
      const nameBox = name.getBoundingClientRect();
      // Every piece of text that is shown, with the room it takes.
      const cells = [...el.querySelectorAll("span")]
        .filter((s) => s.children.length === 0 && s.textContent!.trim() !== "")
        .map((s) => ({ text: s.textContent!.trim(), rect: s.getBoundingClientRect() }))
        .filter((c) => c.rect.width > 0 && c.rect.height > 0);
      let collisions = 0;
      for (let i = 0; i < cells.length; i++) {
        for (let j = i + 1; j < cells.length; j++) {
          const a = cells[i].rect;
          const b = cells[j].rect;
          const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (x > 1 && y > 1) collisions += 1;
        }
      }
      return {
        name: name.textContent,
        nameWidth: nameBox.width,
        outside: cells.filter((c) => c.rect.right > box.right + 1 || c.rect.left < box.left - 1).map((c) => c.text),
        collisions,
        height: box.height,
      };
    }),
  );
  for (const r of report) {
    expect(r.nameWidth, `name of ${r.name}`).toBeGreaterThan(60);
    expect(r.outside, `text outside the row of ${r.name}`).toEqual([]);
    expect(r.collisions, `overlapping text in the row of ${r.name}`).toBe(0);
    // A row is tapped: at least a finger high.
    expect(r.height, `row of ${r.name}`).toBeGreaterThanOrEqual(44);
  }
  // The longest name is cut or wrapped inside its own cell, and can be read in full.
  await expect(row(page, "Hohenlohe").locator("[data-guest-name]")).toHaveAttribute("title", LONG_NAME);

  expect(issues.all()).toEqual([]);
});

test("the table has its columns where there is room for them", { tag: "@phone" }, async ({ page, context }, info) => {
  const h = await house();
  await openGuests(page, context, h.host);
  const headers = page.getByRole("button", { name: /^(Gast|E-Mail|Telefon|Treue|No-Shows|Res\.)/ });
  if (info.project.name === "desktop") {
    await expect(headers).toHaveCount(6);
    const list = await rows(page).first().boundingBox();
    for (const header of await headers.all()) {
      const box = (await header.boundingBox())!;
      expect(box.x + box.width, await header.innerText()).toBeLessThanOrEqual(list!.x + list!.width + 1);
    }
    // No-shows are a figure, reservations too: Jürgen 2 and 1.
    await expect(row(page, "Jürgen Weißmüller")).toContainText("069 123456");
    await headers.filter({ hasText: "No-Shows" }).click();
    await headers.filter({ hasText: "No-Shows" }).click();
    await expect(rows(page).first()).toContainText("Jürgen Weißmüller");
  } else {
    // Next to the sidebar (tablet) or on a phone there is no room: short rows and a sort choice instead.
    await expect(headers).toHaveCount(0);
    await page.getByLabel("Sortierung").selectOption({ label: "Meiste No-Shows" });
    await expect(rows(page).first()).toContainText("Jürgen Weißmüller");
    await expect(row(page, "Anna Schmidt")).toContainText("Res.");
  }
});

test("the search finds guests the way staff type them", { tag: "@phone" }, async ({ page, context }, info) => {
  const h = await house();
  await openGuests(page, context, h.host);
  const cases: Array<[string, string[]]> = [
    ["weissmuller", ["Jürgen Weißmüller"]],
    ["weissmueller", ["Jürgen Weißmüller"]],
    ["ozturk", ["Çağla Öztürk"]],
    ["O’Connor", ["Seán O'Connor"]],
    ["sean oconnor", ["Seán O'Connor"]],
    ["+4917620000013", ["Anna Schmidt"]],
    ["0176", ["Anna Schmidt"]],
    ["schmidt anna", ["Anna Schmidt"]],
    [" anna", ["Anna Schmidt"]],
    ["0171 555", ["Paul Anrufer"]],
    // A placeholder address is not something to search for.
    ["platzeo.invalid", []],
  ];
  for (const [query, expected] of cases) {
    await searchBox(page).fill(query);
    await expect(rows(page), `search for "${query}"`).toHaveCount(expected.length);
    for (const name of expected) await expect(row(page, name), query).toBeVisible();
  }
  await expect(page.getByText("Keine Gäste gefunden")).toBeVisible();
  await page.getByRole("button", { name: "Suche und Filter zurücksetzen" }).click();
  await expect(rows(page)).toHaveCount(6);

  // The filters are one control with one choice: side by side where there
  // is room, a select on a phone.
  const filters = page.getByRole("radiogroup", { name: "Gäste filtern" });
  const choose = async (label: string) => {
    if (info.project.name === "phone") {
      await expect(filters).toBeHidden();
      await page.getByLabel("Anzeigen").selectOption({ label });
    } else {
      await filters.getByRole("radio", { name: label }).click();
      await expect(filters.getByRole("radio", { name: label })).toBeChecked();
    }
  };
  await choose("No-Shows");
  await expect(rows(page)).toHaveCount(1);
  await expect(row(page, "Jürgen Weißmüller")).toBeVisible();
  await choose("Treueprogramm");
  await expect(row(page, "Anna Schmidt")).toBeVisible();
  await expect(rows(page)).toHaveCount(1);
  await expectNoHorizontalOverflow(page);
});

test("the drawer words visits in German, newest first, and has no caps headings or pills", async ({ page, context, issues }) => {
  const h = await house();
  await openGuests(page, context, h.host);
  await openGuest(page, "Anna Schmidt");
  const d = drawer(page);

  const history = d.locator("[data-guest-history] li");
  await expect(history).toHaveCount(3);
  const lines = await history.allInnerTexts();
  // Two days ago, thirty days ago, sixty days ago.
  expect(lines[0]).toMatch(/^[A-Z][a-z]\., \d{2}\.\d{2}\.\d{4}, 19:00 Uhr\s+4 Personen · T3\s+Abgeschlossen$/);
  expect(lines[1]).toMatch(/, 20:15 Uhr\s+3 Personen\s+Storniert$/);
  expect(lines[2]).toMatch(/, 12:30 Uhr\s+2 Personen · T2\s+Abgeschlossen$/);
  await expect(d.getByText(/Letzter Besuch:.*\d{2}\.\d{2}\.\d{4}, 19:00 Uhr/)).toBeVisible();
  await expect(d).not.toContainText(/\d{2}:\d{2}:\d{2}/);
  await expect(d).not.toContainText(/\d{4}-\d{2}-\d{2}/);

  // Sentence-case headings; a status is text behind a dot, not a pill.
  for (const heading of ["Statistik", "Treueprogramm", "Reservierungen"]) {
    await expect(d.getByRole("heading", { name: heading, exact: true })).toHaveCSS("text-transform", "none");
  }
  const status = d.getByText("Aktiv", { exact: true });
  await expect(status).toHaveCSS("text-transform", "none");
  await expect(status).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

  // What a finger has to hit is at least 44 px high; a box is hit through its label.
  const small = await d.locator("input, textarea, button").evaluateAll((list) =>
    list
      .map((el) => ({ label: el.getAttribute("aria-label") || el.id || el.textContent || "", h: (el.closest("label") ?? el).getBoundingClientRect().height }))
      .filter((c) => c.h > 0 && c.h < 43.5),
  );
  expect(small).toEqual([]);
  await expectNoHorizontalOverflow(page);
  expect(issues.all()).toEqual([]);
});

test("saving a guest is confirmed, and unsaved input is not thrown away by Escape", async ({ page, context }) => {
  const h = await house();
  await openGuests(page, context, h.host);
  await openGuest(page, "Anna Schmidt");
  const d = drawer(page);

  await d.getByLabel("Notizen").fill("Sitzt gern am Fenster. Allergie: Nüsse.");
  await page.keyboard.press("Escape");
  await expect(d.getByText("Ihre Eingaben sind noch nicht gespeichert. Verwerfen?")).toBeVisible();
  await d.getByRole("button", { name: "Weiter bearbeiten" }).click();
  await expect(d.getByLabel("Notizen")).toHaveValue("Sitzt gern am Fenster. Allergie: Nüsse.");

  // The address can be changed too.
  const address = uniqueEmail("anna.neu");
  await d.getByLabel("E-Mail").fill(address);
  await d.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Anna Schmidt gespeichert" })).toBeVisible();
  await expect(d.getByRole("button", { name: "Änderungen speichern" })).toHaveCount(0);
  const [stored] = await db.select().from(schema.guests).where(eq(schema.guests.id, h.guests.anna.id));
  expect(stored).toMatchObject({ email: address, notes: "Sitzt gern am Fenster. Allergie: Nüsse." });

  // Saved: Escape closes without a question, and the list shows the new address or name.
  await page.keyboard.press("Escape");
  await expect(drawer(page)).toHaveCount(0);

  // An address another guest has: the server's sentence, at the field.
  await openGuest(page, "Jürgen Weißmüller");
  await drawer(page).getByLabel("E-Mail").fill(address);
  await drawer(page).getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(
    drawer(page).getByText("Diese E-Mail-Adresse ist bereits bei Anna Schmidt hinterlegt. Zwei Gäste können nicht dieselbe Adresse haben."),
  ).toBeVisible();
  const [untouched] = await db.select().from(schema.guests).where(eq(schema.guests.id, h.guests.juergen.id));
  expect(untouched.email).toBe(h.guests.juergen.email);
});

test("a guest known by phone only shows no address and can be given one", async ({ page, context }) => {
  const h = await house();
  await openGuests(page, context, h.host);
  await openGuest(page, "Paul Anrufer");
  const d = drawer(page);
  await expect(d.getByLabel("E-Mail")).toHaveValue("");
  await expect(d).not.toContainText("platzeo.invalid");
  const address = uniqueEmail("paul");
  await d.getByLabel("E-Mail").fill(address);
  await d.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Paul Anrufer gespeichert" })).toBeVisible();
  const [stored] = await db.select().from(schema.guests).where(eq(schema.guests.id, h.guests.caller.id));
  expect(stored.email).toBe(address);
});

test("export and delete are offered to the roles that may use them", async ({ page, context }) => {
  const h = await house();
  const exportGroup = () => drawer(page).getByRole("group", { name: "Daten exportieren" });
  const deleteGroup = () => drawer(page).getByRole("group", { name: "Gast löschen" });

  // Host: neither.
  await openGuests(page, context, h.host);
  await openGuest(page, "Anna Schmidt");
  await expect(drawer(page).getByLabel("Vorname")).toBeEditable();
  await expect(exportGroup()).toHaveCount(0);
  await expect(deleteGroup()).toHaveCount(0);

  // Manager: export, not delete. Leave the page first: a late answer to the
  // previous person's page could write that session cookie back.
  await page.goto("about:blank");
  await context.clearCookies();
  await openGuests(page, context, h.manager);
  await openGuest(page, "Anna Schmidt");
  await expect(exportGroup().getByRole("button", { name: "Als CSV-Datei" })).toBeVisible();
  await expect(exportGroup().getByRole("button", { name: "Als JSON-Datei" })).toBeVisible();
  await expect(deleteGroup()).toHaveCount(0);

  // Owner: both.
  await page.goto("about:blank");
  await context.clearCookies();
  await openGuests(page, context, h.owner);
  await openGuest(page, "Anna Schmidt");
  await expect(exportGroup()).toBeVisible();
  await expect(deleteGroup().getByRole("button", { name: "Gast löschen" })).toBeVisible();
});

test("the owner downloads a guest's data as CSV and as JSON", async ({ page, context }) => {
  const h = await house();
  await openGuests(page, context, h.owner);
  await openGuest(page, "Jürgen Weißmüller");
  const group = drawer(page).getByRole("group", { name: "Daten exportieren" });

  for (const [button, extension] of [["Als CSV-Datei", "csv"], ["Als JSON-Datei", "json"]] as const) {
    const [download] = await Promise.all([page.waitForEvent("download"), group.getByRole("button", { name: button }).click()]);
    const name = download.suggestedFilename();
    expect(name).toBe(`Gastdaten_Jürgen-Weißmüller_${todayStr()}.${extension}`);
    await expect(page.getByRole("status").filter({ hasText: `Export gespeichert: ${name}` })).toBeVisible();
    const content = readFileSync(await download.path());
    if (extension === "csv") {
      expect([...content.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
      expect(content.toString("utf8")).toContain("Gespeicherte Daten;Jürgen Weißmüller");
    } else {
      expect(JSON.parse(content.toString("utf8")).gast).toMatchObject({ vorname: "Jürgen", nachname: "Weißmüller", telefon: "069 123456" });
    }
  }
});

test("deleting a guest says what happens, shows the server's refusal, and confirms when done", async ({ page, context }) => {
  const h = await house();
  await openGuests(page, context, h.owner);

  // Jürgen has a table tomorrow: the server refuses and says why.
  await openGuest(page, "Jürgen Weißmüller");
  await drawer(page).getByRole("button", { name: "Gast löschen" }).click();
  const ask = drawer(page).getByRole("alertdialog", { name: "Jürgen Weißmüller löschen" });
  await expect(ask).toContainText("Das lässt sich nicht rückgängig machen.");
  await ask.getByRole("button", { name: "Endgültig löschen" }).click();
  await expect(ask.getByRole("alert")).toContainText("Dieser Gast hat noch eine offene Reservierung");
  await expect(ask.getByRole("alert")).toContainText("18:00 Uhr");
  expect(await db.select().from(schema.guests).where(eq(schema.guests.id, h.guests.juergen.id))).toHaveLength(1);
  await ask.getByRole("button", { name: "Abbrechen" }).click();
  await expect(ask).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(drawer(page)).toHaveCount(0);

  // Anna has nothing ahead.
  await openGuest(page, "Anna Schmidt");
  await drawer(page).getByRole("button", { name: "Gast löschen" }).click();
  const confirm = drawer(page).getByRole("alertdialog", { name: "Anna Schmidt löschen" });
  await expect(confirm).toContainText("Anna Schmidt wirklich löschen?");
  await expect(confirm).toContainText("Die 3 Reservierungen bleiben für die Statistik erhalten, ohne persönliche Daten, Notizen und Anlass.");
  await expect(confirm).toContainText("Die Treuekarte wird mit ihrem Guthaben gelöscht.");
  await expect(confirm).toContainText("Das lässt sich nicht rückgängig machen.");
  await expectNoHorizontalOverflow(page);
  await confirm.getByRole("button", { name: "Endgültig löschen" }).click();

  await expect(page.getByRole("status").filter({ hasText: "Anna Schmidt wurde gelöscht. Die 3 Reservierungen bleiben ohne persönliche Daten erhalten." })).toBeVisible();
  await expect(drawer(page)).toHaveCount(0);
  await expect(row(page, "Anna Schmidt")).toHaveCount(0);
  await expect(rows(page)).toHaveCount(5);

  expect(await db.select().from(schema.guests).where(eq(schema.guests.id, h.guests.anna.id))).toEqual([]);
  const kept = await db.select().from(schema.reservations).where(eq(schema.reservations.restaurantId, h.restaurant.id));
  expect(kept).toHaveLength(4);
  expect(kept.filter((r) => r.notes !== null || r.occasion !== null)).toEqual([]);

  // After a reload the stand-in row "Gelöschter Gast" is not a guest in the list.
  await page.reload();
  await expect(rows(page)).toHaveCount(5);
  await expect(page.getByText("Gelöschter Gast")).toHaveCount(0);
});

test("a role that may only look sees the profile as text and no actions", async ({ page, context }) => {
  const h = await house();
  const [role] = await db
    .insert(schema.customRoles)
    .values({ restaurantId: h.restaurant.id, name: "Nur Gästeliste", permissions: ["guests.read", "settings.read"] })
    .returning();
  const reader = await createUser({ role: "viewer" });
  await addMember(reader.user.id, h.restaurant.id, "viewer", { customRoleId: role.id });

  await openGuests(page, context, reader);
  await openGuest(page, "Anna Schmidt");
  const d = drawer(page);
  await expect(d.locator("input, textarea")).toHaveCount(0);
  await expect(d.getByText("Sitzt gern am Fenster.")).toBeVisible();
  await expect(d.getByText("Sie können Gästedaten ansehen, aber nicht ändern.")).toBeVisible();
  await expect(d.getByRole("button", { name: /speichern|löschen|Datei/i })).toHaveCount(0);
});

test("a list that cannot be loaded says so in German and offers to try again", async ({ page, context }) => {
  const h = await house();
  await loginAs(context, h.host.email, h.host.password);
  let fail = true;
  await page.route("**/api/admin/guests", (route) =>
    fail ? route.fulfill({ status: 500, contentType: "text/plain", body: "Internal Server Error" }) : route.continue(),
  );
  await page.goto("/admin/guests");
  await expect(page.getByRole("alert").filter({ hasText: "Der Server hat einen Fehler gemeldet." })).toBeVisible();
  await expect(page.getByText("Internal Server Error")).toHaveCount(0);
  fail = false;
  await page.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(rows(page)).toHaveCount(6);
});
