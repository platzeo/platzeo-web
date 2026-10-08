/**
 * Connecting a website through OAuth in a real browser, at desktop, tablet
 * and phone width: the consent page, "Erlauben" and "Ablehnen", who is
 * refused, the choice of the restaurant, and the list of connected
 * applications in the admin.
 *
 * The customer's site is a local page of the test (`partnerSite`), on another
 * origin than the app. That is the point of these tests: the site-wide
 * policy `form-action 'self'` made Chromium block the redirect from the
 * consent form to the site, so both buttons did nothing (finding MA-01),
 * while every scripted check passed, because a script does not enforce a
 * Content-Security-Policy.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, schema } from "../helpers/db";
import { createOwnedRestaurant, createRestaurant, createUser, type OwnedRestaurant } from "../helpers/fixtures";
import { request } from "../helpers/http";
import { addMember, createOrganisation } from "../helpers/roles";
import { expect, expectNoHorizontalOverflow, loginAs, test, type Page } from "./fixtures";

const SHOTS = process.env.OAUTH_SHOTS;

async function snap(page: Page, name: string) {
  if (!SHOTS) return;
  await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${name}.png`, fullPage: true });
}

async function ownedHome(name?: string): Promise<OwnedRestaurant> {
  const org = await createOrganisation("Testbetrieb GmbH");
  return createOwnedRestaurant({ orgId: org.id, ...(name ? { name } : {}) });
}

function pkce() {
  const verifier = randomBytes(48).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

/** The plugin's callback on the customer's site, and the request that starts the flow. */
function flow(siteUrl: string, scope = "reservations restaurants") {
  const { verifier, challenge } = pkce();
  const redirectUri = `${siteUrl}wp-admin/admin-post.php?action=platzeo_oauth_callback`;
  const state = `state-${randomBytes(6).toString("hex")}`;
  const start =
    "/api/oauth/authorize?" +
    new URLSearchParams({
      response_type: "code",
      client_id: "wordpress-plugin",
      redirect_uri: redirectUri,
      code_challenge: challenge,
      code_challenge_method: "S256",
      scope,
      state,
    });
  return { verifier, redirectUri, state, start, siteHost: new URL(siteUrl).host };
}

const SITE = "<!doctype html><title>Kundenwebsite</title><h1>Kundenwebsite</h1>";

async function codesOf(userId: string) {
  return db.select().from(schema.oauthAuthorizationCodes).where(eq(schema.oauthAuthorizationCodes.userId, userId));
}

async function grantedEntries(restaurantId: string) {
  return db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.restaurantId, restaurantId), eq(schema.auditLog.action, "oauth.granted")));
}

test("the owner logs in, allows the website and arrives there with a code that works; the connection can be ended in the admin", async ({
  page,
  partnerSite,
  issues,
}) => {
  test.slow();
  const home = await ownedHome();
  const f = flow(await partnerSite(SITE));

  // Signed out: the application's request leads to the login and back.
  await page.goto(f.start);
  await page.waitForURL(/\/login\?/);
  await page.getByLabel("E-Mail").fill(home.owner.email);
  await page.getByLabel("Passwort").fill(home.owner.password);
  await page.getByRole("button", { name: /anmelden/i }).click();

  // The login page sends the browser on by script, through the authorize
  // route to the consent page: wait for the page, not for one navigation.
  await expect(page.getByRole("heading", { level: 1 })).toContainText("WordPress Plugin verbinden");
  await expect(page).toHaveURL(/\/api\/oauth\/consent\?/);
  await expect(page.getByTestId("oauth-site-host")).toHaveText(f.siteHost);
  await expect(page.locator("body")).toContainText(home.restaurant.name);
  // What the page promises is what the API can do: the scope without
  // endpoints is not shown.
  await expect(page.locator("body")).toContainText("Name, Adresse, Öffnungszeiten und freie Zeiten lesen");
  await expect(page.locator("body")).not.toContainText("Reservierungen lesen und erstellen");
  // The owner's design rules: no label in capitals, nothing from a font host.
  const capitals = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>("body *"))
      .filter((el) => getComputedStyle(el).textTransform === "uppercase" && (el.textContent ?? "").trim())
      .map((el) => (el.textContent ?? "").trim().slice(0, 40)),
  );
  expect(capitals).toEqual([]);
  const loaded = await page.evaluate(async () => {
    await document.fonts.ready;
    return Array.from(document.fonts)
      .filter((face) => face.status === "loaded")
      .map((face) => face.family.replace(/['"]/g, ""));
  });
  expect(loaded).toContain("Inter");
  expect(loaded).toContain("Manrope");
  await expectNoHorizontalOverflow(page);
  await snap(page, "consent");

  await page.getByRole("button", { name: "Erlauben" }).click();
  await page.waitForURL((url) => url.host === f.siteHost);
  const arrived = new URL(page.url());
  expect(arrived.pathname).toBe("/wp-admin/admin-post.php");
  expect(arrived.searchParams.get("action")).toBe("platzeo_oauth_callback");
  expect(arrived.searchParams.get("state")).toBe(f.state);
  const code = arrived.searchParams.get("code");
  expect(code).toBeTruthy();
  await expect(page.getByRole("heading", { name: "Kundenwebsite" })).toBeVisible();

  // One click, one code. The activity log says "verbunden" once the
  // website has exchanged the code, not at the click (V2M-O2).
  expect(await codesOf(home.owner.user.id)).toHaveLength(1);
  expect(await grantedEntries(home.restaurant.id)).toHaveLength(0);
  expect(issues.blockedRequests).toEqual([]);
  expect(issues.all()).toEqual([]);

  const exchanged = await request("/api/oauth/token", {
    method: "POST",
    json: {
      grant_type: "authorization_code",
      client_id: "wordpress-plugin",
      code,
      code_verifier: f.verifier,
      redirect_uri: f.redirectUri,
    },
  });
  expect(exchanged.status).toBe(200);
  expect(exchanged.headers["cache-control"]).toContain("no-store");
  const tokens = exchanged.json<{ access_token: string; scope: string }>();
  expect(tokens.scope).toBe("restaurants");
  expect((await request("/api/v1/restaurants", { bearer: tokens.access_token })).status).toBe(200);
  const granted = await grantedEntries(home.restaurant.id);
  expect(granted).toHaveLength(1);
  expect(granted[0].actorUserId).toBe(home.owner.user.id);

  // The connection is listed in the admin and can be ended there.
  await page.goto("/admin/settings/connected-apps");
  const list = page.getByRole("list", { name: "Verbundene Anwendungen" });
  const row = list.getByRole("listitem").filter({ hasText: f.siteHost });
  await expect(row).toContainText("WordPress Plugin");
  await expect(row).toContainText("Name, Adresse, Öffnungszeiten und freie Zeiten lesen");
  await expect(row).toContainText("Verbunden am");
  await expectNoHorizontalOverflow(page);
  await snap(page, "connected-apps");

  await row.getByRole("button", { name: /trennen$/i }).click();
  await snap(page, "connected-apps-confirm");
  await page.getByRole("button", { name: "Verbindung trennen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "wurde getrennt" })).toBeVisible();
  await expect(page.locator("main")).toContainText("ist zurzeit keine Anwendung verbunden");
  expect((await request("/api/v1/restaurants", { bearer: tokens.access_token })).status).toBe(401);
  expect(issues.all()).toEqual([]);
});

test("\"Ablehnen\" takes the browser to the website with access_denied and writes no code", async ({
  page,
  context,
  partnerSite,
  issues,
}) => {
  const home = await ownedHome();
  const f = flow(await partnerSite(SITE));
  await loginAs(context, home.owner.email, home.owner.password);

  await page.goto(f.start);
  await page.waitForURL(/\/api\/oauth\/consent\?/);
  await page.getByRole("button", { name: "Ablehnen" }).click();
  await page.waitForURL((url) => url.host === f.siteHost);

  const arrived = new URL(page.url());
  expect(arrived.searchParams.get("error")).toBe("access_denied");
  expect(arrived.searchParams.get("state")).toBe(f.state);
  expect(arrived.searchParams.get("code")).toBeNull();
  expect(await codesOf(home.owner.user.id)).toEqual([]);
  expect(await grantedEntries(home.restaurant.id)).toEqual([]);
  expect(issues.all()).toEqual([]);
});

test("a person who may not connect applications is told who can, and the website hears access_denied", async ({
  page,
  context,
  partnerSite,
  issues,
}) => {
  const home = await ownedHome("Gasthaus Zur Linde");
  const service = await createUser({ role: "service", restaurantId: home.restaurant.id, firstName: "Samira" });
  const f = flow(await partnerSite(SITE));
  await loginAs(context, service.email, service.password);

  const response = await page.goto(f.start);
  expect(response?.status()).toBe(403);
  expect(response?.headers()["content-type"]).toContain("text/html");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Mit diesem Konto ist keine Verbindung möglich");
  await expect(page.locator("main")).toContainText("Gasthaus Zur Linde");
  await expect(page.locator("main")).toContainText("Inhaberinnen, Inhaber und die Restaurantleitung");
  await expect(page.locator("main")).toContainText(service.email);
  await expect(page.getByRole("button", { name: "Erlauben" })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await snap(page, "refused");

  await page.getByRole("link", { name: `Zurück zu ${f.siteHost}` }).click();
  await page.waitForURL((url) => url.host === f.siteHost);
  const arrived = new URL(page.url());
  expect(arrived.searchParams.get("error")).toBe("access_denied");
  expect(arrived.searchParams.get("state")).toBe(f.state);
  expect(await codesOf(service.user.id)).toEqual([]);
  // The 403 of the page itself is the only thing the console reports.
  expect(issues.pageErrors).toEqual([]);
  expect(issues.blockedRequests).toEqual([]);
});

test("a host cannot connect an application any more", async ({ page, context, partnerSite }) => {
  const home = await ownedHome();
  const host = await createUser({ role: "host", restaurantId: home.restaurant.id });
  const f = flow(await partnerSite(SITE));
  await loginAs(context, host.email, host.password);

  const response = await page.goto(f.start);
  expect(response?.status()).toBe(403);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Mit diesem Konto ist keine Verbindung möglich");
});

test("with several restaurants the person chooses which one the website is connected to", async ({
  page,
  context,
  partnerSite,
  issues,
}) => {
  const home = await ownedHome("Haus Eins");
  const second = await createRestaurant({ orgId: home.restaurant.orgId, name: "Haus Zwei" });
  await addMember(home.owner.user.id, second.id, "restaurant_owner");
  const f = flow(await partnerSite(SITE));
  await loginAs(context, home.owner.email, home.owner.password);

  await page.goto(f.start);
  await page.waitForURL(/\/api\/oauth\/consent\?/);
  const choice = page.getByRole("group", { name: "Für welches Restaurant?" });
  // The restaurant that is active in the admin is preselected.
  await expect(choice.getByRole("radio", { name: "Haus Eins" })).toBeChecked();
  await choice.getByRole("radio", { name: "Haus Zwei" }).check();
  await expectNoHorizontalOverflow(page);
  await snap(page, "consent-choice");
  await page.getByRole("button", { name: "Erlauben" }).click();
  await page.waitForURL((url) => url.host === f.siteHost);

  const [code] = await codesOf(home.owner.user.id);
  expect(code.restaurantId).toBe(second.id);
  // The log entry is written at the exchange (V2M-O2), in the chosen restaurant.
  expect(await grantedEntries(second.id)).toEqual([]);
  const exchanged = await request("/api/oauth/token", {
    method: "POST",
    json: {
      grant_type: "authorization_code",
      client_id: "wordpress-plugin",
      code: new URL(page.url()).searchParams.get("code"),
      code_verifier: f.verifier,
      redirect_uri: f.redirectUri,
    },
  });
  expect(exchanged.status, exchanged.body).toBe(200);
  expect(await grantedEntries(second.id)).toHaveLength(1);
  expect(await grantedEntries(home.restaurant.id)).toEqual([]);
  expect(issues.all()).toEqual([]);
});

test("a broken request of the application is a German page, with the way back when its address is valid", async ({
  page,
  context,
  partnerSite,
}) => {
  const home = await ownedHome();
  const f = flow(await partnerSite(SITE), "everything");
  await loginAs(context, home.owner.email, home.owner.password);

  const response = await page.goto(f.start);
  expect(response?.status()).toBe(400);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Die Verbindung kann nicht hergestellt werden");
  await expect(page.locator("main")).toContainText("invalid_scope");
  await page.getByRole("link", { name: `Zurück zu ${f.siteHost}` }).click();
  await page.waitForURL((url) => url.host === f.siteHost);
  expect(new URL(page.url()).searchParams.get("error")).toBe("invalid_scope");

  // An address the application may not use: a page, and never a way there.
  const bad = await page.goto(
    f.start.replace(encodeURIComponent("action=platzeo_oauth_callback"), encodeURIComponent("action=other")),
  );
  expect(bad?.status()).toBe(400);
  await expect(page.locator("main")).toContainText("nicht zugelassen");
  await expect(page.getByRole("link", { name: /Zurück zu/ })).toHaveCount(0);
});
