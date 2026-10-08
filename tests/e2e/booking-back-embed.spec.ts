// The form's own "Zurück" inside a website (finding V2G-103). Every step of
// the form is an entry in the tab's history, and "Zurück" used to step that
// history back whatever was on top of it: the entry of a second widget on
// the page, or one the website itself had added.
import { tenantUrl } from "../helpers/env";
import { createBookableRestaurant } from "../helpers/fixtures";
import { expect, test } from "./fixtures";
import type { FrameLocator } from "@playwright/test";

const DAY = "div.grid.grid-cols-7 > button";

async function toContactStep(frame: FrameLocator): Promise<void> {
  const free = frame.locator(`${DAY}:not([disabled])`);
  await expect(free.first()).toBeVisible();
  await free.nth(1).click();
  await frame.getByRole("button", { name: "18:00", exact: true }).click();
  await frame.getByRole("button", { name: "Weiter", exact: true }).click();
  await expect(frame.getByLabel("Vorname")).toBeVisible();
}

const onFirstStep = (frame: FrameLocator) => expect(frame.getByRole("button", { name: "18:00", exact: true })).toBeVisible();

test("Zurück in one widget leaves a second widget on the page alone", async ({ page, partnerSite }) => {
  const one = await createBookableRestaurant({ name: "Erstes Haus" });
  const two = await createBookableRestaurant({ name: "Zweites Haus" });
  const frameTag = (id: string, slug: string) =>
    `<iframe id="${id}" src="${tenantUrl(slug, "/embed")}" style="width:400px;height:900px;border:0"></iframe>`;
  await page.goto(
    await partnerSite(`<!doctype html><title>Partner</title>${frameTag("a", one.restaurant.slug)}${frameTag("b", two.restaurant.slug)}`),
  );
  const a = page.frameLocator("#a");
  const b = page.frameLocator("#b");
  await toContactStep(a);
  await a.getByLabel("Vorname").fill("Anna");
  // The second widget moves last: its entry is on top of the history.
  await toContactStep(b);
  await b.getByLabel("Vorname").fill("Bert");

  await a.getByRole("button", { name: "Zurück", exact: true }).click();
  await onFirstStep(a);
  // It used to be thrown back to its first step as well.
  await page.waitForTimeout(800);
  await expect(b.getByLabel("Vorname")).toHaveValue("Bert");

  // The first widget goes on as usual, and so does the second.
  await a.getByRole("button", { name: "Weiter", exact: true }).click();
  await expect(a.getByLabel("Vorname")).toHaveValue("Anna");
  await b.getByRole("button", { name: "Zurück", exact: true }).click();
  await onFirstStep(b);
  await page.waitForTimeout(800);
  await expect(a.getByLabel("Vorname")).toHaveValue("Anna");
});

test("Zurück in the form does not take an entry of the website around it", async ({ page, partnerSite }) => {
  const { restaurant } = await createBookableRestaurant({ name: "Haus mit Anfahrt" });
  const url = await partnerSite(
    `<!doctype html><title>Partner</title>
     <p><a id="a1" href="#anfahrt">Anfahrt</a> <a id="a2" href="#reservieren">Reservieren</a></p>
     <iframe id="reservieren" src="${tenantUrl(restaurant.slug, "/embed")}" style="width:400px;height:900px;border:0"></iframe>
     <div style="height:1500px"></div><h2 id="anfahrt">Anfahrt</h2><div style="height:900px"></div>`,
  );
  await page.goto(tenantUrl(restaurant.slug, "/verify"));
  await page.goto(url);
  const frame = page.frameLocator("#reservieren");
  await toContactStep(frame);
  await frame.getByLabel("Vorname").fill("Anna");
  // The guest follows two links inside the website: two entries of its own.
  await page.locator("#a1").click();
  await page.locator("#a2").click();
  await expect(page).toHaveURL(/#reservieren$/);

  await frame.getByRole("button", { name: "Zurück", exact: true }).click();
  await onFirstStep(frame);
  await page.waitForTimeout(800);
  // The website's address is where the guest left it.
  await expect(page).toHaveURL(/#reservieren$/);

  // The browser's Back walks the website's own entries, the form stays.
  await page.goBack();
  await expect(page).toHaveURL(/#anfahrt$/);
  await onFirstStep(frame);
});

test("Zurück twice in a framed form takes both of its entries along", async ({ page, partnerSite }) => {
  const { restaurant } = await createBookableRestaurant({ name: "Haus im Rahmen" });
  const url = await partnerSite(
    `<!doctype html><title>Partner</title><iframe id="embed" src="${tenantUrl(restaurant.slug, "/embed")}" style="width:400px;height:900px;border:0"></iframe>`,
  );
  await page.goto(tenantUrl(restaurant.slug, "/verify"));
  await page.goto(url);
  const frame = page.frameLocator("#embed");
  await toContactStep(frame);
  await frame.getByLabel("Vorname").fill("Anna");
  await frame.getByLabel("Nachname").fill("Gast");
  await frame.getByLabel("E-Mail", { exact: true }).fill("anna@example.test");
  await frame.getByRole("button", { name: "Weiter", exact: true }).click();
  await expect(frame.getByRole("button", { name: "Jetzt reservieren" })).toBeVisible();

  await frame.getByRole("button", { name: "Zurück", exact: true }).click();
  await expect(frame.getByLabel("Vorname")).toHaveValue("Anna");
  await frame.getByRole("button", { name: "Zurück", exact: true }).click();
  await onFirstStep(frame);
  await page.waitForTimeout(500);

  // Nothing of the form is left in the history: one Back leaves the website.
  await page.goBack();
  await expect(page).toHaveURL(/\/verify$/);
});
