// The forms for events and activities inside the embed (finding AC-218, the
// rest): the list is hidden while a form is open, so the button that opened
// it is gone when the form closes. Escape used to leave the focus on the
// page's body; it belongs on the card the guest came from.
import { addDaysStr, todayStr, zonedDateTime } from "@/lib/dates";
import { db, schema } from "../helpers/db";
import { tenantUrl, uniqueEmail } from "../helpers/env";
import { createBookableRestaurant } from "../helpers/fixtures";
import { expect, test } from "./fixtures";

test("Escape in the embed gives the focus back to the card, after Weiter and after sending", async ({ page }) => {
  const { restaurant } = await createBookableRestaurant({ name: "Wirtshaus Rahmen" });
  const day = addDaysStr(todayStr(), 9);
  await db.insert(schema.events).values({
    restaurantId: restaurant.id,
    title: "Weinabend",
    slug: "weinabend",
    startsAt: zonedDateTime(day, "19:00"),
    endsAt: zonedDateTime(day, "23:00"),
    published: true,
    signupEnabled: true,
    signupCapacity: 12,
  });
  await db.insert(schema.resources).values({
    restaurantId: restaurant.id,
    name: "Kegelbahn",
    maxPartySize: 8,
    minDurationMinutes: 60,
    maxDurationMinutes: 120,
    slotIntervalMinutes: 30,
    minAdvanceHours: 0,
    maxAdvanceDays: 60,
    bufferMinutes: 0,
    cancellationHours: 24,
  });

  await page.goto(tenantUrl(restaurant.slug, "/embed?sections=all"));

  // The activity: first step, Escape.
  const card = page.getByRole("button", { name: /Kegelbahn/ });
  await card.click();
  const activity = page.getByRole("group", { name: "Kegelbahn" });
  await expect(activity).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(activity).toHaveCount(0);
  await expect(card).toBeFocused();

  // After "Weiter": the second step has the focus, Escape closes from there.
  await card.click();
  await activity.locator('input[type="date"]').fill(addDaysStr(todayStr(), 3));
  await activity.getByRole("button", { name: "15:00", exact: true }).click();
  await activity.getByRole("button", { name: "Weiter", exact: true }).click();
  await expect(activity.getByLabel("Vorname")).toBeVisible();
  await expect(activity).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(activity).toHaveCount(0);
  await expect(card).toBeFocused();

  // The event: send the sign-up, then Escape on the confirmation.
  const signUp = page.locator("article", { hasText: "Weinabend" }).getByRole("button", { name: "Anmelden", exact: true });
  await signUp.click();
  const signup = page.getByRole("group", { name: "Weinabend" });
  await signup.getByLabel("Vorname").fill("Greta");
  await signup.getByLabel("Nachname").fill("Gast");
  await signup.getByLabel("E-Mail").fill(uniqueEmail("rahmen"));
  await signup.getByRole("button", { name: "Anmeldung absenden" }).click();
  await expect(signup.getByText("Anmeldung bestätigt")).toBeVisible();
  await expect(signup).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(signup).toHaveCount(0);
  await expect(signUp).toBeFocused();
});
