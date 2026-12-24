/**
 * The admin calendar at the three widths: the view switch and the header
 * stay inside the screen, combined tables show on every table, reservations
 * outside the opening hours are drawn, a busy time slot in the week stays
 * readable, the month counts where it has no room for names, and the roles
 * see what they may use.
 */
import { and, eq } from "drizzle-orm";
import { db, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createOwnedRestaurant, createUser, type OwnedRestaurant } from "../helpers/fixtures";
import { createOrganisation } from "../helpers/roles";
import { dateStrInTz, timeStrInTz, todayStr } from "@/lib/dates";
import { expect, expectNoHorizontalOverflow, loginAs, test, type Page } from "./fixtures";

const VIEWS = ["Tag", "Woche", "Monat", "Belegung"];

/** How many parties book 20:00 in the busy restaurant. */
const BUSY = 6;

type Booking = {
  time: string;
  name: string;
  partySize?: number;
  durationMinutes?: number;
  /** Indexes into the restaurant's tables (T1, T2, T3); none: no table yet. */
  tables?: number[];
};

/** A restaurant (open 11:00 to 22:00, tables T1 to T3) with reservations today. */
async function calendarWorld(bookings: Booking[]): Promise<OwnedRestaurant> {
  // With an organisation, as every real restaurant has one (billing asks for it).
  const org = await createOrganisation("Kalender GmbH");
  const home = await createOwnedRestaurant({ orgId: org.id });
  const restaurantId = home.restaurant.id;
  for (const b of bookings) {
    const [guest] = await db
      .insert(schema.guests)
      .values({ restaurantId, firstName: b.name, lastName: "Test", email: uniqueEmail("gast") })
      .returning();
    const tableIds = (b.tables ?? []).map((i) => home.tables[i].id);
    await db.insert(schema.reservations).values({
      restaurantId,
      guestId: guest.id,
      tableId: tableIds[0] ?? null,
      combinedTableIds: tableIds.length > 1 ? tableIds : [],
      // The restaurant's day, which is what the calendar opens on.
      date: todayStr(),
      time: b.time,
      partySize: b.partySize ?? 2,
      durationMinutes: b.durationMinutes ?? 90,
      status: "confirmed",
      source: "phone",
    });
  }
  return home;
}

async function openCalendar(page: Page, view?: string): Promise<void> {
  await page.goto("/admin/calendar");
  await expect(page.getByRole("tab", { name: "Tag", exact: true })).toBeVisible();
  if (view) await showView(page, view);
}

async function showView(page: Page, view: string): Promise<void> {
  const tab = page.getByRole("tab", { name: view, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  // The views load their range; the spinner is gone when the grid is there.
  // Generous: the first requests after a server start take their time.
  await expect(page.locator("main .animate-spin")).toHaveCount(0, { timeout: 30_000 });
}

/** The element lies completely inside the viewport, left to right. */
async function expectInsideViewport(page: Page, locator: ReturnType<Page["locator"]>, what: string) {
  const box = await locator.boundingBox();
  const width = page.viewportSize()!.width;
  expect(box, `${what} is rendered`).not.toBeNull();
  expect(box!.x, `${what} starts inside the screen`).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width, `${what} ends inside the screen`).toBeLessThanOrEqual(width + 1);
}

test("every view is one tap away and nothing leaves the screen", { tag: ["@tablet", "@phone"] }, async ({ page, context, issues }) => {
  // Four views, each measured: more steps than the usual test.
  test.slow();
  const home = await calendarWorld([{ time: "19:00", name: "Abend" }]);
  await loginAs(context, home.owner.email, home.owner.password);
  await openCalendar(page);

  // The week is the first view for roles that see every day.
  await expect(page.getByRole("tab", { name: "Woche", exact: true })).toHaveAttribute("aria-selected", "true");

  for (const view of VIEWS) {
    await showView(page, view);
    for (const name of VIEWS) {
      await expectInsideViewport(page, page.getByRole("tab", { name, exact: true }), `tab ${name}`);
    }
    // Walk-in, new reservation and the bell stay reachable next to the title.
    await expectInsideViewport(page, page.getByRole("button", { name: "Walk-in platzieren" }), "Walk-in");
    await expectInsideViewport(page, page.getByRole("button", { name: "Neue Reservierung" }), "Reservierung");
    await expectInsideViewport(page, page.getByRole("button", { name: /^Benachrichtigungen/ }), "the bell");
    await expectInsideViewport(page, page.getByRole("button", { name: "Heute", exact: true }), "Heute");
    await expectNoHorizontalOverflow(page);
    // Only a grid may scroll sideways, never the page or the area around it.
    const slid = await page.evaluate(() => {
      const moved: string[] = [];
      for (const el of Array.from(document.querySelectorAll<HTMLElement>("body, body *"))) {
        if (el.scrollWidth <= el.clientWidth + 1) continue;
        const overflowX = getComputedStyle(el).overflowX;
        if (overflowX === "visible" || overflowX === "hidden" || overflowX === "clip") continue;
        if (!el.closest("main")) moved.push(el.tagName);
        else if (el.querySelector("[role=tab]")) moved.push(`${el.tagName} around the view switch`);
      }
      return moved;
    });
    expect(slid, `${view}: sideways scrolling outside a grid`).toEqual([]);
  }
  expect(issues.all()).toEqual([]);
});

test("a party at combined tables shows on each table and is named as a combination", async ({ page, context }) => {
  const home = await calendarWorld([
    { time: "19:30", name: "Kombi", partySize: 5, durationMinutes: 120, tables: [0, 1] },
    { time: "12:00", name: "Einzel", tables: [2] },
  ]);
  await loginAs(context, home.owner.email, home.owner.password);

  await openCalendar(page, "Belegung");
  const bars = page.getByRole("button", { name: /19:30 · Kombi Test · 5 Personen · Tische T1 \+ T2/ });
  // One bar on T1 and one on T2.
  await expect(bars).toHaveCount(2);
  await expect(page.getByRole("button", { name: /12:00 · Einzel Test/ })).toHaveCount(1);

  await showView(page, "Tag");
  await expect(page.getByRole("button", { name: /^19:30 Kombi Test, 5 Personen, Tische T1 \+ T2$/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^12:00 Einzel Test, 2 Personen, Tisch T3$/ })).toBeVisible();
});

test("a reservation outside the opening hours is drawn in the day and the week", async ({ page, context }) => {
  // Open from 11:00; the axis used to start at 10:00 and dropped the breakfast.
  const home = await calendarWorld([
    { time: "08:15", name: "Fruehstueck", tables: [0] },
    { time: "19:00", name: "Abend", tables: [1] },
  ]);
  await loginAs(context, home.owner.email, home.owner.password);

  for (const view of ["Tag", "Woche"]) {
    await openCalendar(page, view);
    const early = page.getByRole("button", { name: /^08:15 Fruehstueck Test/ });
    // The grid opens at the hour before now on today (AO2-08), so the
    // breakfast is drawn above it: bring it into view first.
    await expect(early, `${view}: the early reservation is drawn`).toBeAttached();
    await early.scrollIntoViewIfNeeded();
    await expect(early, `${view}: the early reservation`).toBeVisible();
    // At the top of the grid the first hour label is on the screen, not cut
    // off by the day header.
    await early.evaluate((el) => {
      for (let p = el.parentElement; p; p = p.parentElement) {
        if (p.scrollHeight > p.clientHeight + 1 && getComputedStyle(p).overflowY !== "visible") p.scrollTo(0, 0);
      }
      window.scrollTo(0, 0);
    });
    const label = page.getByText("8 Uhr", { exact: true });
    await expect(label).toBeVisible();
    const header = await page.locator("main .sticky.top-0").first().boundingBox();
    const labelBox = await label.boundingBox();
    expect(labelBox!.y, `${view}: the label of the first hour is below the header`).toBeGreaterThanOrEqual(
      header!.y + header!.height - 1,
    );
  }
});

test("many reservations at one time stay readable in the week and lead to the day", { tag: ["@tablet", "@phone"] }, async ({ page, context }) => {
  const home = await calendarWorld(
    Array.from({ length: BUSY }, (_, i) => ({ time: "20:00", name: `Voll${i + 1}` })),
  );
  await loginAs(context, home.owner.email, home.owner.password);
  await openCalendar(page, "Woche");

  // No entry is squeezed into a sliver; what does not fit is counted.
  const entries = page.getByRole("button", { name: /^20:00 Voll\d Test/ });
  await expect(entries.first()).toBeVisible();
  const drawn = await entries.count();
  for (let i = 0; i < drawn; i++) {
    const box = await entries.nth(i).boundingBox();
    expect(box!.width, "width of a week entry").toBeGreaterThanOrEqual(64);
  }
  const more = page.getByRole("button", { name: /weitere Reservierung(en)? um diese Zeit/ });
  await expect(more).toHaveCount(1);
  await expect(more).toHaveText(`+${BUSY - drawn}`);
  if (test.info().project.name !== "desktop") {
    // Where a finger does the pointing, an entry and its counter are 44 px targets.
    for (let i = 0; i < drawn; i++) {
      const box = await entries.nth(i).boundingBox();
      expect(box!.height, "height of a week entry on a touch screen").toBeGreaterThanOrEqual(44);
    }
    const counter = await more.boundingBox();
    expect(counter!.width, "width of the counter on a touch screen").toBeGreaterThanOrEqual(44);
    expect(counter!.height, "height of the counter on a touch screen").toBeGreaterThanOrEqual(44);
  }
  // The day header says how many there are in all.
  await expect(page.locator('[aria-current="date"]')).toContainText(`${BUSY} Res.`);

  // "+n" opens the day, where every one of them is drawn.
  await more.click();
  await expect(page.getByRole("tab", { name: "Tag", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: /^20:00 Voll\d Test/ })).toHaveCount(BUSY);
  await expect(page.getByText(`${BUSY} Reservierungen · ${BUSY * 2} Personen`)).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test("the month counts the day where names do not fit, and a tap opens the day", { tag: "@phone" }, async ({ page, context }) => {
  const home = await calendarWorld([
    { time: "12:00", name: "Mittag" },
    { time: "18:00", name: "Abend1" },
    { time: "19:00", name: "Abend2" },
    { time: "20:00", name: "Abend3" },
  ]);
  await loginAs(context, home.owner.email, home.owner.password);
  await openCalendar(page, "Monat");

  const wide = test.info().project.name === "desktop";
  const today = page.locator('main [aria-current="date"]:visible');
  await expect(today).toHaveCount(1);
  await expect(today).toHaveAccessibleName(/: 4 Reservierungen\. Tag öffnen$/);
  if (wide) {
    // Room for names: the first three, and the rest as a number.
    await expect(page.getByRole("button", { name: "12:00 Mittag Test" })).toBeVisible();
    await expect(page.getByRole("button", { name: "+1 weitere" })).toBeVisible();
  } else {
    // No room: the count, in a cell that is one button.
    await expect(today).toContainText("4 Res.");
    await expect(page.getByRole("button", { name: "12:00 Mittag Test" })).toBeHidden();
    const box = await today.boundingBox();
    expect(box!.height, "height of a day in the month").toBeGreaterThanOrEqual(44);
  }
  await today.click();
  await expect(page.getByRole("tab", { name: "Tag", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("4 Reservierungen · 8 Personen")).toBeVisible();
});

test("the closed weekday is marked in the week and in the month", async ({ page, context }) => {
  const home = await calendarWorld([]);
  // Closed on Mondays (day 0).
  await db
    .delete(schema.shifts)
    .where(and(eq(schema.shifts.restaurantId, home.restaurant.id), eq(schema.shifts.dayOfWeek, 0)));
  await loginAs(context, home.owner.email, home.owner.password);

  await openCalendar(page, "Woche");
  await expect(page.getByRole("button", { name: /^Montag, .*, geschlossen\. Tag öffnen$/ })).toHaveCount(1);
  await expect(page.getByRole("button", { name: /^Dienstag, .*, geschlossen/ })).toHaveCount(0);

  await showView(page, "Monat");
  // Every Monday of the month grid (four to six rows) and no other day.
  const marks = page.locator("main").getByText(/^(Ruhetag|Geschlossen)$/).filter({ visible: true });
  const rows = await marks.count();
  expect(rows).toBeGreaterThanOrEqual(4);
  expect(rows).toBeLessThanOrEqual(6);
  await expect(
    page.getByRole("button", { name: /^Montag, .*, geschlossen\. Tag öffnen$/ }).filter({ visible: true }),
  ).toHaveCount(rows);
  await expect(page.getByRole("button", { name: /, geschlossen\. Tag öffnen$/ }).filter({ visible: true })).toHaveCount(rows);
});

test("a closed day says Geschlossen with its reason and keeps its reservations", async ({ page, context, issues }) => {
  // Four views and a drawer: more steps than the usual test.
  test.slow();
  const home = await calendarWorld([{ time: "19:00", name: "Trotzdem", tables: [0] }]);
  const restaurantId = home.restaurant.id;
  const today = todayStr();
  // Today is closed with a reason; the two days after it without one.
  const [y, m, d] = today.split("-").map(Number);
  const dayAfter = (n: number) => new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
  await db.insert(schema.restaurantClosures).values([
    { restaurantId, startDate: today, endDate: today, note: "Betriebsausflug" },
    { restaurantId, startDate: dayAfter(1), endDate: dayAfter(2) },
    { restaurantId, startDate: dayAfter(3), endDate: dayAfter(3), note: "Heiligabend", hours: [{ startTime: "11:00", endTime: "14:00" }] },
  ]);
  // A host reads the closed days like the manager who entered them.
  const host = await createUser({ role: "host", restaurantId });
  await loginAs(context, host.email, host.password);

  await openCalendar(page, "Woche");
  const todayHeader = page.locator('main [aria-current="date"]');
  await expect(todayHeader).toHaveAccessibleName(/: 1 Reservierung, geschlossen \(Betriebsausflug\)\. Tag öffnen$/);
  await expect(todayHeader).toContainText("1 Res.");
  await expect(todayHeader).toContainText("Geschlossen");
  await expect(todayHeader).toContainText("Betriebsausflug");
  // The party staff entered for the closed day is drawn like any other.
  await expect(page.getByRole("button", { name: /^19:00 Trotzdem Test/ })).toBeVisible();

  await showView(page, "Monat");
  const todayCell = page.locator('main [aria-current="date"]:visible');
  await expect(todayCell).toHaveAccessibleName(/: 1 Reservierung, geschlossen \(Betriebsausflug\)\. Tag öffnen$/);
  // The reason is written in the cell of that day, at every width.
  await expect(page.locator("main").getByText("Betriebsausflug", { exact: true }).filter({ visible: true })).toHaveCount(1);

  await showView(page, "Belegung");
  await expect(page.getByText("Geschlossen: Betriebsausflug", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /19:00 · Trotzdem Test/ })).toHaveCount(1);

  await showView(page, "Tag");
  await expect(page.getByText("Geschlossen: Betriebsausflug", { exact: true })).toBeVisible();
  await expect(page.getByText("1 Reservierung · 2 Personen")).toBeVisible();
  // Still usable: the entry opens the reservation.
  await page.getByRole("button", { name: /^19:00 Trotzdem Test/ }).click();
  const drawer = page.getByRole("dialog").filter({ hasText: "Trotzdem Test" });
  await expect(drawer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();

  // The next day is closed without a reason: the word alone.
  await page.getByRole("button", { name: "Nächster Tag" }).click();
  await expect(page.locator("main .animate-spin")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator("main").getByText("Geschlossen", { exact: true })).toBeVisible();
  await expect(page.locator("main").getByText(/Betriebsausflug/)).toHaveCount(0);

  // Two days on it opens at other times than usual.
  await page.getByRole("button", { name: "Nächster Tag" }).click();
  await page.getByRole("button", { name: "Nächster Tag" }).click();
  await expect(page.locator("main").getByText("Sonderöffnung: Heiligabend", { exact: true })).toBeVisible();

  await expectNoHorizontalOverflow(page);
  // No failed request and no console error for a role that may not edit the hours.
  expect(issues.all()).toEqual([]);
});

test("a table that was seated again shows its two visits next to each other in the occupancy view", async ({
  page,
  context,
}) => {
  // The first party sat down 40 minutes ago and has just left; the next one
  // sits at the same table now. Both were planned for 90 minutes.
  const now = new Date();
  const before = new Date(now.getTime() - 40 * 60_000);
  test.skip(dateStrInTz(before) !== todayStr(), "needs 40 minutes of today behind it");
  const home = await calendarWorld([]);
  const restaurantId = home.restaurant.id;
  const visit = async (name: string, at: Date, status: "completed" | "seated") => {
    const [guest] = await db
      .insert(schema.guests)
      .values({ restaurantId, firstName: name, lastName: "Test", email: uniqueEmail("gast") })
      .returning();
    await db.insert(schema.reservations).values({
      restaurantId,
      guestId: guest.id,
      tableId: home.tables[0].id,
      date: todayStr(),
      time: timeStrInTz(at),
      partySize: 2,
      durationMinutes: 90,
      status,
      source: "walkin",
      // The status change sets this; for the first party it is when it left.
      updatedAt: now,
    });
  };
  await visit("Erst", before, "completed");
  await visit("Zweit", now, "seated");
  await loginAs(context, home.owner.email, home.owner.password);

  await openCalendar(page, "Belegung");
  const first = page.getByRole("button", { name: /· Erst Test ·/ });
  const second = page.getByRole("button", { name: /· Zweit Test ·/ });
  await expect(first).toHaveCount(1);
  await expect(second).toHaveCount(1);
  // The finished visit says when it ended, and its bar ends there.
  await expect(first).toHaveAccessibleName(new RegExp(` ${timeStrInTz(before)} bis ${timeStrInTz(now)} · Erst Test · 2 Personen$`));
  // The timeline scrolls sideways on narrow screens; positions are compared, not visibility.
  const a = await first.evaluate((el) => el.getBoundingClientRect().toJSON());
  const b = await second.evaluate((el) => el.getBoundingClientRect().toJSON());
  expect(a.width, "the finished visit is drawn").toBeGreaterThan(10);
  expect(a.x + a.width, "the first bar ends where the second starts").toBeLessThanOrEqual(b.x + 0.5);
  expect(b.x - (a.x + a.width), "and no gap opens between them").toBeLessThan(2);
});

test("service gets the day plan and no buttons for what it may not do", async ({ page, context, issues }) => {
  const home = await calendarWorld([{ time: "19:00", name: "Heute", tables: [0] }]);
  const service = await createUser({ role: "service", restaurantId: home.restaurant.id });
  await loginAs(context, service.email, service.password);
  await openCalendar(page);

  // Starts on the day, with the reason why other days are empty.
  await expect(page.getByRole("tab", { name: "Tag", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("Sie sehen den Tagesplan: nur die Reservierungen von heute.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^19:00 Heute Test/ })).toBeVisible();
  // May not create reservations: neither button is offered.
  await expect(page.getByRole("button", { name: "Neue Reservierung" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Walk-in platzieren" })).toHaveCount(0);
  await expectInsideViewport(page, page.getByRole("button", { name: /^Benachrichtigungen/ }), "the bell");

  for (const view of VIEWS) {
    await showView(page, view);
    await expectNoHorizontalOverflow(page);
  }
  expect(issues.all()).toEqual([]);
});

test.describe("in a browser set to another time zone", () => {
  for (const timezoneId of ["America/Los_Angeles", "Asia/Tokyo"]) {
    test.describe(timezoneId, () => {
      test.use({ timezoneId });

      test("the calendar marks the restaurant's today", async ({ page, context, issues }) => {
        const home = await calendarWorld([{ time: "19:00", name: "Heute", tables: [0] }]);
        await loginAs(context, home.owner.email, home.owner.password);
        await openCalendar(page, "Woche");

        // Europe/Berlin decides what today is, whatever the browser thinks.
        const [y, m, d] = todayStr().split("-").map(Number);
        const berlinToday = new Intl.DateTimeFormat("de-DE", {
          weekday: "long",
          day: "numeric",
          month: "long",
          timeZone: "UTC",
        }).format(new Date(Date.UTC(y, m - 1, d)));
        const today = page.locator('main [aria-current="date"]');
        await expect(today).toHaveCount(1);
        await expect(today).toHaveAccessibleName(new RegExp(`^${berlinToday}: 1 Reservierung\\.`));
        // The reservation stored for the restaurant's today is in that column.
        await expect(page.getByRole("button", { name: /^19:00 Heute Test/ })).toBeVisible();

        // "Heute" comes back to it from another week.
        await page.getByRole("button", { name: "Nächste Woche" }).click();
        await expect(page.locator('main [aria-current="date"]')).toHaveCount(0);
        await page.getByRole("button", { name: "Heute", exact: true }).click();
        await expect(today).toHaveAccessibleName(new RegExp(`^${berlinToday}:`));

        // No hydration mismatch, no failed request.
        expect(issues.all()).toEqual([]);
      });
    });
  }
});
