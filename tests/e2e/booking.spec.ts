import { eq } from "drizzle-orm";
import { addDaysStr, todayStr } from "@/lib/dates";
import { db, schema } from "../helpers/db";
import { tenantUrl, uniqueEmail } from "../helpers/env";
import { login } from "../helpers/auth";
import { createBookableRestaurant, createOwnedRestaurant } from "../helpers/fixtures";
import { mailLink, toTestUrl, waitForMail } from "../helpers/mailpit";
import { request } from "../helpers/http";
import { expect, expectNoHorizontalOverflow, test, type Page } from "./fixtures";

/**
 * Pick a day in the booking calendar. The calendar opens on the current
 * month; `date` may be in this month or the next.
 */
async function pickDate(page: Page, date: string): Promise<void> {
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

test("a guest books a table on the restaurant's own site and gets a working manage link by mail", { tag: "@phone" }, async ({
  page,
  issues,
}) => {
  const { restaurant } = await createBookableRestaurant({ name: "Wirtshaus am Markt" });
  await db.insert(schema.reviewMailSettings).values({ restaurantId: restaurant.id, enabled: true, url: "https://g.page/r/x/review" });
  const email = uniqueEmail("gast");
  const date = addDaysStr(todayStr(), 2);

  // Step 1: date and time.
  await page.goto(tenantUrl(restaurant.slug));
  await expect(page.getByRole("heading", { name: "Wirtshaus am Markt" }).first()).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await pickDate(page, date);
  await page.getByRole("button", { name: "18:00", exact: true }).click();
  await page.getByRole("button", { name: "Weiter", exact: true }).click();

  // Step 2: who is coming.
  await expect(page.getByText("bittet Wirtshaus am Markt Sie per E-Mail um eine Bewertung")).toBeVisible();
  await page.getByLabel("Vorname").fill("Jonas");
  await page.getByLabel("Nachname").fill("Becker");
  await page.getByLabel("E-Mail", { exact: true }).fill(email);
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: "Weiter", exact: true }).click();

  // Step 3: check and send.
  await expect(page.getByText("Jonas Becker")).toBeVisible();
  await expect(page.getByText("18:00 Uhr")).toBeVisible();
  await page.getByRole("button", { name: "Jetzt reservieren" }).click();

  // Confirmation screen.
  await expect(page.getByRole("heading", { name: "Reservierung bestätigt!" })).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // The reservation exists, on the day and time the guest picked.
  const [guest] = await db.select().from(schema.guests).where(eq(schema.guests.email, email));
  expect(guest).toMatchObject({ restaurantId: restaurant.id, firstName: "Jonas", lastName: "Becker" });
  const reservations = await db
    .select()
    .from(schema.reservations)
    .where(eq(schema.reservations.guestId, guest.id));
  // With the notice about the review mail that the form showed.
  expect(reservations).toMatchObject([{ date, time: "18:00:00", partySize: 2, status: "confirmed", reviewNotice: "2026-12" }]);

  // The confirmation mail carries a link to manage the reservation.
  const mail = await waitForMail({ to: email, subject: "Reservierung bestätigt" });
  expect(mail.subject).toContain("Wirtshaus am Markt");
  await page.goto(toTestUrl(mailLink(mail, "/manage?token=")));
  await expect(page.getByText("Jonas", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Reservierung stornieren" })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  expect(issues.all()).toEqual([]);
});

test("a guest who books in the English form of a German restaurant gets the mail in English (WP-S1)", async ({ page }) => {
  const { restaurant } = await createBookableRestaurant({ name: "Gasthaus Zweisprachig" });
  expect(restaurant.bookingLanguage ?? "de").toBe("de");
  const email = uniqueEmail("english-form");
  const date = addDaysStr(todayStr(), 2);

  await page.goto(tenantUrl(restaurant.slug, "/embed?lang=en"));
  await pickDate(page, date);
  await page.getByRole("button", { name: "18:00", exact: true }).click();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByLabel("First name").fill("Emma");
  await page.getByLabel("Last name").fill("Baker");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByRole("button", { name: "Next", exact: true }).click();

  const sent = page.waitForRequest((r) => r.url().includes(`/api/booking/${restaurant.slug}/reserve`) && r.method() === "POST");
  await page.getByRole("button", { name: "Book now" }).click();
  expect((await sent).postDataJSON()).toMatchObject({ lang: "en" });
  await expect(page.getByRole("heading", { name: "Reservation confirmed!" })).toBeVisible();

  const mail = await waitForMail({ to: email, subject: "Reservation confirmed" });
  expect(mail.subject).toBe("Reservation confirmed – Gasthaus Zweisprachig");
  expect(mail.html).toContain("Dear Emma Baker,");
  expect(mail.html).not.toContain("Guten Tag");
});

test("the booking page of a restaurant that is closed every day offers no dates", async ({ page }) => {
  const { restaurant, shifts } = await createBookableRestaurant();
  for (const shift of shifts) {
    await db.update(schema.shifts).set({ isActive: false }).where(eq(schema.shifts.id, shift.id));
  }
  await page.goto(tenantUrl(restaurant.slug));
  // The calendar stays and says that the month has no free day.
  await expect(page.getByText(/In diesem Monat ist für 2 Personen kein Termin frei/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Weiter", exact: true })).toBeDisabled();
});

test("an unknown restaurant and a reserved name show the 404 page", async ({ page }) => {
  for (const slug of ["gibt-es-nicht", "preise"]) {
    const response = await page.goto(tenantUrl(slug));
    expect(response?.status(), slug).toBe(404);
  }
});

test("the embed can be framed by another site", async ({ page, partnerSite }) => {
  const { restaurant } = await createBookableRestaurant({ name: "Im Rahmen" });
  // A page on another origin stands in for the restaurant's own website.
  const url = await partnerSite(
    `<!doctype html><title>Partner</title><iframe id="embed" src="${tenantUrl(restaurant.slug, "/embed")}" style="width:360px;height:700px;border:0"></iframe>`,
  );
  await page.goto(url);
  const frame = page.frameLocator("#embed");
  await expect(frame.getByRole("button", { name: "Weiter", exact: true })).toBeVisible();
});

test("the booking page itself refuses to be framed", async ({ page, partnerSite }) => {
  const { restaurant } = await createBookableRestaurant({ name: "Nicht im Rahmen" });
  const url = await partnerSite(
    `<!doctype html><title>Partner</title><iframe id="page" src="${tenantUrl(restaurant.slug)}" style="width:360px;height:700px;border:0"></iframe>`,
  );
  await page.goto(url);
  await page.waitForTimeout(1500);
  await expect(page.frameLocator("#page").getByText("Nicht im Rahmen")).toHaveCount(0);
});

// TT-019: the manage page printed the time as the database returns it.
test("the manage page shows the time without seconds", async ({ page }) => {
  const { restaurant } = await createBookableRestaurant();
  const email = uniqueEmail("gast");
  const res = await request(`/api/booking/${restaurant.slug}/reserve`, {
    json: { date: addDaysStr(todayStr(), 2), time: "18:00", partySize: 2, firstName: "Jonas", lastName: "Becker", email },
  });
  expect(res.status).toBe(201);
  const mail = await waitForMail({ to: email, subject: "Reservierung bestätigt" });
  await page.goto(toTestUrl(mailLink(mail, "/manage?token=")));
  await expect(page.getByText("Jonas", { exact: true })).toBeVisible();
  await expect(page.getByText("18:00 Uhr", { exact: true })).toBeVisible({ timeout: 3000 });
});

// The font name from the design settings is written into a <style> element
// without escaping, and the settings API accepts any string up to 50
// characters. The page's CSP allows inline scripts, so the markup runs.
test("markup in a restaurant's font setting does not run as script on its booking page", async ({ page }) => {
  const home = await createOwnedRestaurant();
  const jar = await login(home.owner.email, home.owner.password);
  const saved = await request("/api/admin/restaurant", {
    method: "PUT",
    jar,
    json: { fontFamily: 'x"}</style><script>window.__tt003=1</script>' },
  });
  expect([200, 400]).toContain(saved.status);
  await page.goto(tenantUrl(home.restaurant.slug));
  await expect(page.getByRole("button", { name: "Weiter", exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __tt003?: number }).__tt003)).toBeUndefined();
});
