// What a guest does alone on the phone: move a reservation, and get from a
// full day over the waitlist to a confirmed table.
import { eq } from "drizzle-orm";
import { addDaysStr, todayStr } from "@/lib/dates";
import { login } from "../helpers/auth";
import { db, schema } from "../helpers/db";
import { tenantUrl, uniqueEmail } from "../helpers/env";
import { createBookableRestaurant, createOwnedRestaurant } from "../helpers/fixtures";
import { request } from "../helpers/http";
import { mailLink, toTestUrl, waitForMail } from "../helpers/mailpit";
import { expect, expectNoHorizontalOverflow, test } from "./fixtures";

const DATE = addDaysStr(todayStr(), 1);

test("a guest moves the reservation from the mail to a later time", { tag: ["@phone", "@no-desktop"] }, async ({ page, issues }) => {
  const { restaurant } = await createBookableRestaurant({ name: "Gasthaus Verschieben" });
  const email = uniqueEmail("verschiebt");
  const booked = await request(`/api/booking/${restaurant.slug}/reserve`, {
    json: { date: DATE, time: "18:00", partySize: 2, firstName: "Mona", lastName: "Muster", email },
  });
  expect(booked.status, booked.body).toBe(201);

  const mail = await waitForMail({ to: email, subject: "Reservierung bestätigt" });
  await page.goto(toTestUrl(mailLink(mail, "/manage?token=")));
  await page.getByRole("button", { name: "Reservierung ändern" }).click();
  await expect(page.getByRole("button", { name: "Änderung speichern" })).toBeDisabled();
  await page.getByRole("button", { name: "19:30", exact: true }).click();
  await page.getByRole("button", { name: "Eine Person mehr" }).click();
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: "Änderung speichern" }).click();

  await expect(page.getByText("Ihre Reservierung ist geändert.")).toBeVisible();
  await expect(page.getByText("19:30 Uhr")).toBeVisible();
  await expect(page.locator("dl")).toContainText(/Personen\s*3/);
  await waitForMail({ to: email, subject: "Reservierung geändert" });
  expect(issues.all()).toEqual([]);
});

test("a guest on a full day waits, is offered a table and takes it", { tag: ["@phone", "@no-desktop"] }, async ({ page, issues }) => {
  const { restaurant, tables, owner } = await createOwnedRestaurant({ name: "Gasthaus Voll", waitlistEnabled: true, maxPartySize: 6 });
  const [stranger] = await db
    .insert(schema.guests)
    .values({ restaurantId: restaurant.id, firstName: "Alle", lastName: "Plätze", email: uniqueEmail("voll"), phone: "" })
    .returning();
  // Every table, the whole of tomorrow.
  const taken = await db
    .insert(schema.reservations)
    .values(tables.map((t) => ({
      restaurantId: restaurant.id, guestId: stranger.id, tableId: t.id, date: DATE, time: "11:00", durationMinutes: 720, partySize: 2, status: "confirmed" as const,
    })))
    .returning();
  const email = uniqueEmail("wartet");

  await page.goto(tenantUrl(restaurant.slug));
  const day = page.getByRole("button", { name: /, ausgebucht$/ }).first();
  if (!(await day.isVisible().catch(() => false)) && DATE.slice(0, 7) !== todayStr().slice(0, 7)) {
    await page.getByRole("button", { name: "Nächster Monat" }).click();
  }
  await page.getByRole("button", { name: /, ausgebucht$/ }).first().click();
  await expect(page.getByText("An diesem Tag ist alles ausgebucht.")).toBeVisible();
  await page.getByRole("button", { name: "Auf die Warteliste" }).click();
  await page.getByLabel("Frühestens").selectOption("18:00");
  await page.getByLabel("Spätestens").selectOption("20:00");
  await page.getByLabel("Vorname").fill("Willi");
  await page.getByLabel("Nachname").fill("Wartet");
  await page.getByLabel("E-Mail", { exact: true }).fill(email);
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: "Eintragen" }).click();
  await expect(page.getByRole("heading", { name: "Sie stehen auf der Warteliste" })).toBeVisible();

  // A table becomes free, and the restaurant offers it.
  await db.update(schema.reservations).set({ status: "cancelled" }).where(eq(schema.reservations.id, taken[0].id));
  const [entry] = await db.select().from(schema.waitlistEntries).where(eq(schema.waitlistEntries.email, email));
  const offered = await request(`/api/admin/waitlist/${entry.id}/offer`, { method: "POST", jar: await login(owner.email, owner.password) });
  expect(offered.status, offered.body).toBe(200);

  const mail = await waitForMail({ to: email, subject: "Ein Tisch ist frei geworden" });
  await page.goto(toTestUrl(mailLink(mail, "/manage/waitlist?token=")));
  // The middle of the window the guest gave.
  await expect(page.getByText("19:00 Uhr")).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: "Tisch nehmen" }).click();
  await expect(page.getByRole("heading", { name: "Ihr Tisch ist reserviert" })).toBeVisible();
  await waitForMail({ to: email, subject: "Reservierung bestätigt" });
  expect(issues.all()).toEqual([]);
});
