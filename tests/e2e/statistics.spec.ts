/** The restaurant's statistics services on its booking page: nothing of them before the guest said yes. */
import { addDaysStr, todayStr } from "@/lib/dates";
import { db, schema } from "../helpers/db";
import { tenantUrl, uniqueEmail } from "../helpers/env";
import { createBookableRestaurant } from "../helpers/fixtures";
import { expect, expectNoHorizontalOverflow, pickDate, test } from "./fixtures";

test("nothing of a third party is loaded before the yes, and afterwards no name goes there @phone", async ({ page, context, issues }) => {
  const { restaurant } = await createBookableRestaurant({ name: "Gasthof Zähler" });
  await db.insert(schema.connections).values([
    { restaurantId: restaurant.id, kind: "ga4", settings: { id: "G-TEST12345" } },
    { restaurantId: restaurant.id, kind: "matomo", settings: { url: "https://matomo.example.invalid/", id: "4" } },
    { restaurantId: restaurant.id, kind: "meta", settings: { id: "123456789012345" } },
  ]);
  const outside: { host: string; url: string; body: string }[] = [];
  context.on("request", (request) => {
    const url = new URL(request.url());
    if (!url.host.includes("localhost") && url.protocol.startsWith("http")) {
      outside.push({ host: url.host, url: decodeURIComponent(request.url()), body: decodeURIComponent(request.postData() ?? "") });
    }
  });

  const response = await page.goto(tenantUrl(restaurant.slug, "/?utm_source=insta&von=Gerlinde"));
  // The page with the form never allows a script of Google's, only its hidden frame does.
  expect(response?.headers()["content-security-policy"]).not.toContain("googletagmanager");
  const question = page.getByTestId("statistics-consent");
  await expect(question).toContainText("Google Analytics, Matomo und Meta");
  await expectNoHorizontalOverflow(page);

  // A time is chosen and the guest's name typed while the question is open.
  await pickDate(page, addDaysStr(todayStr(), 2));
  await page.getByRole("button", { name: "18:00", exact: true }).click();
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByLabel("Vorname").fill("Gerlinde");
  expect(outside).toEqual([]);
  expect(await context.cookies()).toEqual([]);

  // No: still nothing, and the page does not ask again.
  await question.getByRole("button", { name: "Nein" }).click();
  await expect(question).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "Statistik" })).toBeVisible();
  await expect(question).toHaveCount(0);
  expect(outside).toEqual([]);

  // The guest changes the answer.
  await page.getByRole("button", { name: "Statistik" }).click();
  await question.getByRole("button", { name: "Ja" }).click();
  await expect.poll(() => [...new Set(outside.map((r) => r.host))].sort()).toEqual(
    ["matomo.example.invalid", "www.facebook.com", "www.googletagmanager.com"],
  );

  await page.getByLabel("Vorname").fill("Gerlinde");
  await page.getByLabel("Nachname").fill("Geheim");
  await page.getByLabel("E-Mail", { exact: true }).fill(uniqueEmail("geheim"));
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByRole("button", { name: "Jetzt reservieren" }).click();
  await expect(page.getByRole("heading", { name: "Reservierung bestätigt!" })).toBeVisible();
  await expect.poll(() => outside.filter((r) => r.url.includes("ev=Schedule") || r.body.includes("e_a=Reserviert")).length).toBe(2);
  const sent = outside.map((r) => `${r.url} ${r.body}`).join("\n");
  expect(sent).toContain("e_n=confirmed&e_v=2");
  expect(sent).not.toMatch(/Gerlinde|Geheim/i);
  expect(issues.pageErrors).toEqual([]);
});
