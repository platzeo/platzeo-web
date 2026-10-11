/**
 * The first question of a restaurant in setup: do the steps here, or let an
 * AI assistant do them over the MCP server. What the guide shows before and
 * after the assistant is connected, and the same instructions in Settings,
 * "Anwendungen". Every test runs at 1440, 820 and 390 px.
 *
 * The OAuth flow and the tools are checked in tests/api/mcp.api.test.ts.
 * Here the connection is written to the database the way that flow leaves it.
 */
import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, schema } from "../helpers/db";
import { billingWorld, type BillingWorld } from "./billing-world";
import { expect, expectNoHorizontalOverflow, loginAs, test, type Page } from "./fixtures";

const guide = (page: Page) => page.getByTestId("setup-guide");

/** An owner whose restaurant was just created: no hours, no tables, offline. */
async function freshRestaurant(): Promise<BillingWorld> {
  const world = await billingWorld({ plan: "pro" });
  const id = world.restaurants[0].restaurant.id;
  await db.delete(schema.reservations).where(eq(schema.reservations.restaurantId, id));
  await db.delete(schema.shifts).where(eq(schema.shifts.restaurantId, id));
  await db.delete(schema.tables).where(eq(schema.tables.restaurantId, id));
  await db.update(schema.restaurants).set({ status: "setup", bookingPageActive: false, setupMethod: null }).where(eq(schema.restaurants.id, id));
  return world;
}

/** The connection the OAuth flow leaves behind for an assistant. */
async function connectAssistant(world: BillingWorld, mcpUrl: string): Promise<void> {
  const clientId = `plz_mcp_${randomBytes(9).toString("base64url")}`;
  await db.insert(schema.oauthClients).values({
    clientId,
    name: "Claude",
    redirectUris: ["https://claude.ai/api/mcp/auth_callback"],
    dynamic: true,
  });
  const restaurantId = world.restaurants[0].restaurant.id;
  const [grant] = await db
    .insert(schema.oauthGrants)
    .values({
      clientId,
      userId: world.owner.user.id,
      restaurantId,
      scope: "setup bookings",
      siteOrigin: "https://claude.ai",
      redirectUri: "https://claude.ai/api/mcp/auth_callback",
      resource: mcpUrl,
    })
    .returning();
  await db.insert(schema.oauthTokens).values({
    clientId,
    userId: world.owner.user.id,
    accessToken: createHash("sha256").update(randomBytes(16)).digest("hex"),
    refreshToken: createHash("sha256").update(randomBytes(16)).digest("hex"),
    scope: "setup bookings",
    restaurantId,
    grantId: grant.id,
    resource: mcpUrl,
    expiresAt: new Date(Date.now() + 3_600_000),
  });
}

test("a new restaurant is asked how to set up and waits for the assistant", async ({ page, context, issues }) => {
  const world = await freshRestaurant();
  const restaurantId = world.restaurants[0].restaurant.id;
  await loginAs(context, world.owner.email, world.owner.password);
  await page.goto("/admin/dashboard");

  const choice = guide(page).getByTestId("setup-choice");
  await expect(choice).toContainText("KI-Assistenten das im Gespräch eintragen");
  await expectNoHorizontalOverflow(page);
  await choice.getByRole("button", { name: "Mit KI-Assistent einrichten" }).click();

  const panel = guide(page).getByTestId("setup-assistant");
  await expect(panel).toHaveAttribute("data-connected", "false");
  const url = (await panel.getByTestId("mcp-url").textContent())!.trim();
  expect(url).toMatch(/\/api\/mcp$/);
  await expect(panel).toContainText("Noch nicht verbunden");
  await expectNoHorizontalOverflow(page);
  await expect
    .poll(async () => (await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, restaurantId)))[0].setupMethod)
    .toBe("assistant");

  // The assistant connects and enters the opening hours in the other window.
  await connectAssistant(world, url);
  await db.insert(schema.shifts).values({ restaurantId, dayOfWeek: 2, name: "", startTime: "17:00", endTime: "22:00" });
  await expect(panel).toHaveAttribute("data-connected", "true", { timeout: 15_000 });
  await expect(panel).toContainText("Claude ist mit Platzeo verbunden");
  await expect(guide(page).locator('[data-step="hours"]')).toHaveAttribute("data-done", "true");
  // The guide moves on to the next step by itself.
  await expect(guide(page).getByRole("link", { name: "Mindestens einen Tisch anlegen" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect(issues.all()).toEqual([]);
});

test("the assistant is a quiet offer under the open step, and going back to the steps hides it", async ({ page, context, issues }) => {
  const world = await freshRestaurant();
  await loginAs(context, world.owner.email, world.owner.password);
  await page.goto("/admin/dashboard");

  // The open step comes first, and its button is the one filled button.
  const button = guide(page).locator(".gradient-primary");
  const offer = guide(page).getByTestId("setup-choice");
  await expect(offer).toBeVisible();
  await expect(button).toHaveCount(1);
  await expect(button).toHaveText("Öffnungszeiten eintragen");
  const buttonBox = (await button.boundingBox())!;
  expect((await offer.boundingBox())!.y).toBeGreaterThanOrEqual(buttonBox.y + buttonBox.height);
  // Only where an assistant can help: not on the switch of the booking page.
  await guide(page).getByRole("button", { name: "Buchungsseite", exact: true }).click();
  await expect(offer).toHaveCount(0);
  await guide(page).getByRole("button", { name: "Öffnungszeiten", exact: true }).click();

  await offer.getByRole("button", { name: "Mit KI-Assistent einrichten" }).click();
  await guide(page).getByRole("button", { name: "Doch selbst einrichten" }).click();
  await expect(guide(page).getByTestId("setup-choice")).toHaveCount(0);
  await expect(guide(page).getByRole("link", { name: "Öffnungszeiten eintragen" })).toBeVisible();
  // Asked once: a reload does not ask again.
  await page.reload();
  await expect(guide(page).getByRole("link", { name: "Öffnungszeiten eintragen" })).toBeVisible();
  await expect(guide(page).getByTestId("setup-choice")).toHaveCount(0);
  expect(issues.all()).toEqual([]);
});

test("Settings, Anwendungen explains how to connect an assistant and lists it", async ({ page, context, issues }) => {
  const world = await freshRestaurant();
  await loginAs(context, world.owner.email, world.owner.password);
  await page.goto("/admin/settings/connected-apps");

  const section = page.getByTestId("assistant-section");
  await expect(section.getByRole("heading", { name: "KI-Assistent verbinden" })).toBeVisible();
  const url = (await section.getByTestId("mcp-url").textContent())!.trim();
  await expectNoHorizontalOverflow(page);

  await connectAssistant(world, url);
  await page.reload();
  await expect(page.getByRole("list", { name: "Verbundene Anwendungen" })).toContainText("KI-Assistent über claude.ai");
  await expect(page.getByRole("list", { name: "Verbundene Anwendungen" })).toContainText("Schließtage");
  expect(issues.all()).toEqual([]);
});
