import { eq } from "drizzle-orm";
import { addDaysStr, todayStr } from "@/lib/dates";
import { certificates, giveOwnDomain, inDays, OWN_DOMAINS, ownDomain, ownUrl } from "../helpers/custom-domain";
import { db, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createBookableRestaurant, createOwnedRestaurant } from "../helpers/fixtures";
import { mailLink, waitForMail } from "../helpers/mailpit";
import { expect, loginAs, test } from "./fixtures";

// The names under OWN_DOMAINS exist nowhere; this browser finds the test
// server behind them.
test.use({ launchOptions: { args: [`--host-resolver-rules=MAP *.${OWN_DOMAINS} localhost`] } });

test("a guest books under the restaurant's own name and opens the booking there from the mail", async ({ page, issues }) => {
  const { restaurant } = await createBookableRestaurant({ name: "Alte Mühle" });
  const name = await giveOwnDomain(restaurant.id);
  const email = uniqueEmail("gast");
  const date = addDaysStr(todayStr(), 1);

  await page.goto(ownUrl(name));
  await expect(page.getByRole("heading", { name: "Alte Mühle" }).first()).toBeVisible();
  const calendar = page.locator("div:has(> div.grid.grid-cols-7)").last();
  const days = calendar.locator("div.grid.grid-cols-7").last();
  await expect(days.locator("button").first()).toBeVisible();
  if (date.slice(0, 7) !== todayStr().slice(0, 7)) {
    await calendar.locator("> div").first().locator("button").nth(1).click();
  }
  await days.locator("button", { hasText: new RegExp(`^${Number(date.slice(8))}$`) }).click();
  await page.getByRole("button", { name: "18:00", exact: true }).click();
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByLabel("Vorname").fill("Jonas");
  await page.getByLabel("Nachname").fill("Becker");
  await page.getByLabel("E-Mail", { exact: true }).fill(email);
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByRole("button", { name: "Jetzt reservieren" }).click();
  await expect(page.getByRole("heading", { name: "Reservierung bestätigt!" })).toBeVisible();

  const manage = mailLink(await waitForMail({ to: email }), "/manage?token=");
  expect(manage.startsWith(ownUrl(name, "/manage?token="))).toBe(true);
  await page.goto(manage);
  await expect(page.getByText("Jonas", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Weitere Reservierung" }).click();
  await expect(page).toHaveURL(new RegExp(`^${ownUrl(name)}`));
  await expect(page.getByRole("heading", { name: "Alte Mühle" }).first()).toBeVisible();
  expect(issues.all()).toEqual([]);
});

test("the owner enters a name, sees the DNS entry and later that it is active", async ({ page, context }) => {
  const { owner } = await createOwnedRestaurant({ name: "Gasthaus Linde" });
  await loginAs(context, owner.email, owner.password);
  await page.goto("/admin/booking-page?tab=domain");
  await page.getByLabel("Name der Buchungsseite").fill("linde.platzeo.de");
  await page.getByRole("button", { name: "Domain hinzufügen" }).click();
  await expect(page.getByText("Namen unter platzeo.de vergibt Platzeo.")).toBeVisible();

  const name = ownDomain();
  await page.getByLabel("Name der Buchungsseite").fill(name);
  await page.getByRole("button", { name: "Domain hinzufügen" }).click();
  await expect(page.getByTestId("domain-status")).toContainText("Wartet auf den DNS-Eintrag");
  await expect(page.getByTestId("dns-entry")).toContainText(".kunden.platzeo.de");

  // Found and certified while the page is open.
  await db.update(schema.customDomains).set({ state: "certificate" }).where(eq(schema.customDomains.name, name));
  await certificates({ name, ok: true, expiresAt: inDays(90) });
  await expect(page.getByTestId("domain-status")).toContainText("Aktiv", { timeout: 20_000 });
  await expect(page.getByRole("link", { name })).toHaveAttribute("href", ownUrl(name, ""));

  await page.getByRole("button", { name: "Domain entfernen" }).click();
  await page.getByRole("button", { name: "Entfernen", exact: true }).click();
  await expect(page.getByLabel("Name der Buchungsseite")).toBeVisible();
});
