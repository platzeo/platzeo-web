// The restaurant writes its own words into the confirmation, sees them in
// the real mail next to the form, and takes them out again.
import { eq } from "drizzle-orm";
import { db, schema } from "../helpers/db";
import { createOwnedRestaurant } from "../helpers/fixtures";
import { expect, loginAs, test } from "./fixtures";

test("an own text shows in the preview of the mail and is gone after a reset", async ({ page, context, issues }) => {
  const { restaurant, owner } = await createOwnedRestaurant({ name: "Gasthaus Eigenwort" });
  await loginAs(context, owner.email, owner.password);
  await page.goto("/admin/settings?tab=messages");
  const above = page.getByLabel("Über den Angaben", { exact: true });
  const mail = page.frameLocator('iframe[title="Vorschau der E-Mail"]');
  await expect(mail.getByText("Ihre Reservierung ist bestätigt")).toBeVisible();

  await above.fill("Liebe/r ");
  await page.getByRole("group", { name: "Über den Angaben" }).getByRole("button", { name: "Name", exact: true }).click();
  await expect(above).toHaveValue("Liebe/r {Name}");
  await above.press("End");
  await above.pressSequentially(", der Hof ist zum Parken da.");
  await expect(mail.getByText("Liebe/r Anna Becker, der Hof ist zum Parken da.")).toBeVisible();
  const saved = () => db.select().from(schema.guestMailTexts).where(eq(schema.guestMailTexts.restaurantId, restaurant.id));
  await page.getByRole("button", { name: "Speichern" }).first().click();
  await expect.poll(async () => (await saved()).map((t) => t.above)).toEqual(["Liebe/r {Name}, der Hof ist zum Parken da."]);

  await page.getByRole("button", { name: "Zurücksetzen" }).click();
  await expect(mail.getByText("der Hof ist zum Parken da")).toHaveCount(0);
  await expect(mail.getByText("Ihre Reservierung ist bestätigt")).toBeVisible();
  await page.getByRole("button", { name: "Speichern" }).first().click();
  await expect.poll(saved).toEqual([]);
  expect(issues.all()).toEqual([]);
});
