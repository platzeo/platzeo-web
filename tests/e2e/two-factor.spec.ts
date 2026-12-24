/**
 * The two-factor login in the browser: the second step with the keyboard
 * alone and with a pasted code, the setup in the account, and on a phone the
 * setup a platform admin has to finish first. Who gets in and who does not
 * is tested in tests/api/two-factor.api.test.ts.
 */
import { createPlatformAdmin, createUser, type TestUser } from "../helpers/fixtures";
import { addMember, createFullRestaurant, createOrganisation } from "../helpers/roles";
import { freshCode } from "../helpers/two-factor";
import { fromBase32, totpCode, totpStep } from "@/lib/two-factor/totp";
import { expect, expectNoHorizontalOverflow, loginAs, loginThroughForm, test, type Page } from "./fixtures";

async function owner(twoFactor: boolean): Promise<TestUser> {
  const org = await createOrganisation("Haus am Markt GmbH");
  const house = await createFullRestaurant(org.id, "markt");
  const person = await createUser({ role: "org_owner", orgId: org.id, firstName: "Ida", lastName: "Wirt", twoFactor });
  await addMember(person.user.id, house.restaurant.id, "restaurant_owner");
  return person;
}

/** Press Tab until the element with this accessible name has the focus. */
async function tabTo(page: Page, name: RegExp) {
  for (let i = 0; i < 40; i++) {
    const text = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      const label = el instanceof HTMLInputElement ? el.labels?.[0]?.textContent : el?.textContent;
      return el?.getAttribute("aria-label") ?? label ?? "";
    });
    if (name.test(text)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`Tab does not reach ${name}`);
}

/** The code of the key the setup shows. */
async function codeOfShownKey(page: Page): Promise<string> {
  return totpCode(fromBase32((await page.getByTestId("two-factor-key").textContent())!), totpStep());
}

test("the second step: keyboard alone, a wrong code, then a pasted one", async ({ page, issues }) => {
  const person = await owner(true);
  await page.goto("/login?callbackUrl=%2Fadmin%2Ftables");
  await tabTo(page, /^E-Mail/);
  await page.keyboard.type(person.email);
  await page.keyboard.press("Tab");
  await page.keyboard.type(person.password);
  await page.keyboard.press("Enter");

  const field = page.getByLabel("Code aus Ihrer Authenticator-App");
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("autocomplete", "one-time-code");
  await expect(field).toHaveAttribute("inputmode", "numeric");

  const right = await freshCode(person.email);
  await page.keyboard.type(right === "000000" ? "999999" : "000000");
  await expect(page.getByText("Der Code stimmt nicht.")).toBeVisible();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("");
  // What a paste does: the whole text arrives at once, here with a space.
  const code = await freshCode(person.email);
  await page.evaluate((text) => document.execCommand("insertText", false, text), `${code.slice(0, 3)} ${code.slice(3)}`);
  await expect(page).toHaveURL(/\/admin\/tables$/);
  expect(issues.pageErrors).toEqual([]);
});

test("the code step survives a reload and leads back to the form", { tag: ["@phone", "@no-desktop"] }, async ({ page }) => {
  const person = await owner(true);
  await page.goto("/login?callbackUrl=%2Fadmin%2Ftables");
  const code = page.getByLabel("Code aus Ihrer Authenticator-App");
  const signIn = async () => {
    await page.getByLabel("E-Mail").fill(person.email);
    await page.getByLabel("Passwort").fill(person.password);
    await page.getByRole("button", { name: "Anmelden", exact: true }).click();
    await expect(code).toBeVisible();
  };
  await signIn();
  await page.goBack();
  await expect(page.getByLabel("Passwort")).toBeVisible();
  await signIn();
  await page.getByRole("button", { name: "Neu anmelden" }).click();
  await signIn();
  // What a phone does with a tab it dropped while the app was open.
  await page.reload();
  await code.fill(await freshCode(person.email));
  await expect(page).toHaveURL(/\/admin\/tables$/);
});

test("the account sets it up, signs in with a backup code and switches it off", async ({ page, context, issues }) => {
  const person = await owner(false);
  await loginAs(context, person.email, person.password);
  await page.goto("/admin/settings?tab=account");
  const section = page.getByTestId("two-factor-section");
  await section.getByRole("button", { name: "Einrichten" }).focus();
  await page.keyboard.press("Enter");
  await expect(section.getByLabel("Ihr Passwort")).toBeFocused();
  await page.keyboard.type(person.password);
  await page.keyboard.press("Enter");
  await expect(section.getByAltText("QR-Code für die Authenticator-App")).toBeVisible();
  await tabTo(page, /^Sechsstelliger Code/);
  await page.keyboard.type(await codeOfShownKey(page));
  await page.keyboard.press("Enter");

  await expect(section.getByRole("heading", { name: "Ihre Ersatzcodes" })).toBeFocused();
  const codes = await section.getByTestId("backup-codes").getByRole("listitem").allTextContents();
  expect(codes).toHaveLength(10);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    section.getByRole("button", { name: "Herunterladen" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("platzeo-ersatzcodes.txt");
  // The page renews its session then. Cookies cleared before the answer is
  // here would come back with it.
  const renewed = page.waitForResponse((r) => r.url().endsWith("/api/auth/session"));
  await section.getByRole("button", { name: "Ich habe die Codes gespeichert" }).click();
  await expect(section).toContainText("Noch 10 von 10 Ersatzcodes.");
  expect(issues.all()).toEqual([]);

  await renewed;
  await page.goto("about:blank");
  await context.clearCookies();
  await page.goto("/login");
  await page.getByLabel("E-Mail").fill(person.email);
  await page.getByLabel("Passwort").fill(person.password);
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
  await page.getByRole("button", { name: /Ersatzcode verwenden/ }).click();
  await expect(page.getByLabel("Ersatzcode")).toBeFocused();
  await page.keyboard.type(codes[3]);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/admin\/dashboard$/);

  await page.goto("/admin/settings?tab=account");
  await expect(section).toContainText("Noch 9 von 10 Ersatzcodes.");
  await section.getByRole("button", { name: "Ausschalten" }).click();
  await expect(section.getByLabel("Passwort")).toBeFocused();
  await page.keyboard.type(person.password);
  await section.getByLabel("Code aus der App").fill(await freshCode(person.email));
  await section.getByRole("button", { name: "Ausschalten" }).click();
  await expect(section.getByRole("button", { name: "Einrichten" })).toBeVisible();
});

test("a platform admin finishes the setup before anything else opens", { tag: ["@phone", "@no-desktop"] }, async ({ page }) => {
  const admin = await createPlatformAdmin({ twoFactor: false });
  await loginThroughForm(page, admin.email, admin.password);
  await expect(page).toHaveURL(/\/login\/two-factor/);
  await expect(page.getByRole("heading", { name: "Zwei-Faktor-Anmeldung einrichten" })).toBeVisible();
  await page.goto("/platform/users");
  await expect(page).toHaveURL(/\/login\/two-factor/);
  await page.getByLabel("Ihr Passwort").fill(admin.password);
  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByTestId("two-factor-key").waitFor();
  // The phone that shows the page cannot scan it.
  await expect(page.getByRole("link", { name: "In der App auf diesem Gerät öffnen" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.getByLabel("Sechsstelliger Code aus der App").fill(await codeOfShownKey(page));
  await page.keyboard.press("Enter");
  await page.getByTestId("backup-codes").waitFor();
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: "Ich habe die Codes gespeichert" }).click();
  await expect(page).toHaveURL(/\/platform\/users$/);
});
