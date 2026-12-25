import { eq } from "drizzle-orm";
import { db, schema } from "../helpers/db";
import { TEST_ORIGIN, tenantUrl, uniqueEmail } from "../helpers/env";
import { startFakeConnect, type FakeConnect } from "../helpers/fake-stripe-connect";
import { createUser } from "../helpers/fixtures";
import { waitForMail } from "../helpers/mailpit";
import { expect, expectNoHorizontalOverflow, loginAs, test } from "./fixtures";
import { payingRestaurant, stripeInBrowser } from "./payment-world";

let stripe: FakeConnect;
test.beforeAll(async () => {
  // The other files that pay use the same port.
  test.setTimeout(260_000);
  stripe = await startFakeConnect(240_000);
});
test.afterAll(() => stripe.close());

test("a guest signs up on a phone, pays, shows the code, and is ticked off at the door", { tag: ["@phone", "@no-desktop"] }, async ({ page, context, browser }) => {
  test.setTimeout(120_000);
  const home = await payingRestaurant(stripe, "off");
  const startsAt = new Date(Date.now() + 2 * 3_600_000);
  await db.insert(schema.events).values({
    restaurantId: home.restaurant.id, title: "Weinabend", slug: "weinabend", startsAt, endsAt: new Date(startsAt.getTime() + 4 * 3_600_000),
    published: true, signupEnabled: true, signupCapacity: 30, signupPriceCents: 4500, paymentMode: "online",
  });
  await stripeInBrowser(context, stripe);
  const email = uniqueEmail("weinabend");
  await page.goto(tenantUrl(home.restaurant.slug, "/"));
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Weinabend" });
  await dialog.getByLabel("Vorname").fill("Greta");
  await dialog.getByLabel("Nachname").fill("Wein");
  await dialog.getByLabel("E-Mail").fill(email);
  await dialog.getByLabel("Personen").fill("2");
  await dialog.getByRole("button", { name: /^Weiter zur Zahlung, 90/ }).click();
  await expect(dialog.getByTestId("payment-total")).toHaveText(/^90/);
  await dialog.getByLabel("Kartennummer").fill("4242 4242 4242 4242");
  await expectNoHorizontalOverflow(page);
  await dialog.getByRole("button", { name: /^Zahlungspflichtig buchen, 90/ }).click();
  await expect(dialog.getByRole("heading", { name: "Bezahlt, Ihre Plätze sind sicher" })).toBeVisible();
  const picture = dialog.getByTestId("ticket-code").getByRole("img");
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(200);
  // The mail has the same code.
  const code = new URL((await picture.getAttribute("src"))!, page.url()).searchParams.get("code")!;
  expect((await waitForMail({ to: email, subject: "Anmeldung bestätigt" })).html).toContain(encodeURIComponent(code));

  // At the door: the phone's camera opens the address of the code.
  const door = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const user = await createUser({ role: "org_owner", orgId: home.orgId });
  await loginAs(door, user.email, user.password);
  await door.request.post(`${TEST_ORIGIN}/api/platform/impersonate`, { data: { restaurantId: home.restaurant.id } });
  const staff = await door.newPage();
  await staff.goto(`${TEST_ORIGIN}/admin/events/checkin?code=${encodeURIComponent(code)}`);
  const result = staff.getByTestId("check-in-result");
  await expect(result).toContainText("Ist da");
  await expect(result).toContainText("Greta Wein");
  await expect(result).toContainText("90 € bezahlt");
  await staff.reload();
  await expect(result).toContainText("Schon da seit");
  await door.close();
  const [row] = await db.select().from(schema.eventSignups).where(eq(schema.eventSignups.email, email));
  expect(row.arrivedAt).not.toBeNull();
});
