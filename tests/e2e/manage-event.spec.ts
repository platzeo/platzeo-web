// The page a guest reaches from the mail of an event sign-up (finding
// V2G-501): it named neither the end of the event nor the price per person,
// and the restaurant only by the headline of its booking page.
import { addDaysStr, todayStr, zonedDateTime } from "@/lib/dates";
import { db, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createBookableRestaurant } from "../helpers/fixtures";
import { request } from "../helpers/http";
import { mailLink, toTestUrl, waitForMail } from "../helpers/mailpit";
import { expect, expectNoHorizontalOverflow, test } from "./fixtures";

test("the manage page of an event sign-up shows the end, the price per person and the restaurant's name", { tag: "@phone" }, async ({ page }) => {
  const { restaurant } = await createBookableRestaurant({
    name: "Wirtshaus Anmeldung",
    pageTitle: "Herzlich willkommen",
  });
  const day = addDaysStr(todayStr(), 9);
  await db.insert(schema.events).values({
    restaurantId: restaurant.id,
    title: "Weinabend",
    slug: "weinabend",
    startsAt: zonedDateTime(day, "19:00"),
    endsAt: zonedDateTime(day, "22:30"),
    published: true,
    signupEnabled: true,
    signupCapacity: 12,
    signupPriceCents: 4990,
  });
  const email = uniqueEmail("anmeldung");
  const signup = await request(`/api/booking/${restaurant.slug}/events/weinabend/signup`, {
    json: { firstName: "Greta", lastName: "Gast", email, partySize: 2 },
  });
  expect(signup.status, signup.body).toBe(200);
  const mail = await waitForMail({ to: email, subject: "Anmeldung bestätigt" });

  await page.goto(toTestUrl(mailLink(mail, "/manage?event_token=")));
  await expect(page.getByRole("heading", { name: "Ihre Anmeldung" })).toBeVisible();
  const details = page.locator("body");
  await expect(details).toContainText("Weinabend");
  await expect(details).toContainText("19:00 bis 22:30 Uhr");
  await expect(details).toContainText("49,90 € pro Person, zahlbar vor Ort");
  await expect(details).toContainText(/Personen\s*2/);
  // The headline is the restaurant's own text; its name stands below.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Herzlich willkommen");
  await expect(page.getByText("Wirtshaus Anmeldung", { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});
