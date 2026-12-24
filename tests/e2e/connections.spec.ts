/** Settings, "Verbindungen": every connection in one place, set up in place. */
import { createOwnedRestaurant } from "../helpers/fixtures";
import { createOrganisation } from "../helpers/roles";
import { snap } from "./access-snap";
import { expect, expectNoHorizontalOverflow, loginAs, test } from "./fixtures";

test("the owner sets up a calendar and a Slack channel and sees their state @phone", async ({ page, context, issues }) => {
  // Inside an organisation: one without is asked for its billing state on every page.
  const org = await createOrganisation("Verbindungen GmbH");
  const home = await createOwnedRestaurant({ orgId: org.id });
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/settings/connections");
  await expect(page.getByRole("heading", { name: "Kalender", exact: true })).toBeVisible();
  // Our bot has no token here, so Telegram is not offered.
  await expect(page.getByTestId("connection-telegram")).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await snap(page, "connections-empty", { full: true });

  const calendar = page.getByTestId("connection-calendar");
  await calendar.getByRole("button", { name: "Kalender-Abo: Einrichten" }).click();
  await calendar.getByLabel("Zusätzlich der Name des Gastes").check();
  await calendar.getByRole("button", { name: "Adresse erstellen" }).click();
  await expect(calendar.getByTestId("calendar-url")).toContainText("/api/calendar/");
  await expect(calendar).toContainText("Eingerichtet, noch nicht abgerufen");
  await snap(page, "connections-calendar", { full: true });
  await calendar.getByRole("button", { name: "Kalender-Abo: Schließen" }).click();

  const slack = page.getByTestId("connection-slack");
  await slack.getByRole("button", { name: "Slack: Einrichten" }).click();
  await slack.getByLabel("Adresse").fill("https://example.com/hook");
  await slack.getByRole("button", { name: "Verbinden" }).click();
  await expect(slack.getByText("Das ist keine Webhook-Adresse von Slack.")).toBeVisible();
  await snap(page, "connections-slack-form", { full: true });
  await slack.getByLabel("Adresse").fill("https://hooks.slack.com/services/T0/B0/x");
  await slack.getByRole("button", { name: "Verbinden" }).click();
  await expect(slack).toContainText("Verbunden seit");
  await expect(slack.getByRole("button", { name: "Test an Slack senden" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await snap(page, "connections-connected", { full: true });

  // The pages it replaces in the menu are opened from here and lead back.
  await page.getByRole("link", { name: "Webhooks: Verwalten" }).click();
  await page.getByRole("main").getByRole("link", { name: "Verbindungen" }).click();
  await expect(page).toHaveURL(/\/admin\/settings\/connections$/);
  expect(issues.all()).toEqual([]);
});
