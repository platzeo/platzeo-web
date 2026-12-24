import { addDaysStr, todayStr } from "@/lib/dates";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { createOrganisation } from "../helpers/roles";
import { expect, loginAs, test, type Page } from "./fixtures";

// Number fields that keep what was typed (AC-119), the day in the address of
// the reservation list (V2A-303), "Neue Reservierung" on the day on screen
// (V2A-403), a dialog with unsaved input against reload and Back (AC-219)
// and the phone menu as a dialog (AO-32).

const today = todayStr();
const tomorrow = addDaysStr(today, 1);

async function createHome(): Promise<OwnedRestaurant> {
  const org = await createOrganisation("Wirtshaus Probe GmbH");
  return createOwnedRestaurant({ orgId: org.id });
}

const dialog = (page: Page) => page.getByRole("dialog", { name: "Neue Reservierung anlegen" });

async function openNewReservation(page: Page) {
  await page.getByRole("button", { name: "Neue Reservierung" }).first().click();
  await expect(dialog(page)).toBeVisible();
}

test("the party size field keeps what was typed and says why it is refused", async ({ page, context }) => {
  const home = await createHome();
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/reservations");
  await openNewReservation(page);

  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/api/admin/reservations")) posts.push(r.url());
  });

  const party = page.locator("#new-reservation-party");
  const message = page.locator("#new-reservation-party-error");
  for (const [text, sentence] of [
    ["abc", "Bitte eine ganze Zahl nur aus Ziffern eingeben."],
    ["0", "Bitte eine Zahl von 1 bis 200 eingeben."],
    ["500", "Bitte eine Zahl von 1 bis 200 eingeben."],
    ["2,5", "Bitte eine ganze Zahl eingeben, ohne Komma."],
    ["", "Bitte eine Zahl eingeben."],
  ] as const) {
    await party.fill(text);
    await party.blur();
    await expect(party).toHaveValue(text);
    await expect(message).toHaveText(sentence);
    await expect(party).toHaveAttribute("aria-invalid", "true");
    await dialog(page).getByRole("button", { name: "Reservierung anlegen" }).click();
    await expect(party).toHaveValue(text);
  }
  expect(posts).toEqual([]);

  await party.fill("12");
  await expect(message).toHaveCount(0);
  await dialog(page).getByRole("button", { name: "Eine Person mehr" }).click();
  await expect(party).toHaveValue("13");
});

test("the reservation list keeps its day in the address, and a new reservation starts on it", async ({ page, context }) => {
  const home = await createHome();
  await loginAs(context, home.owner.email, home.owner.password);

  await page.goto(`/admin/reservations?date=${tomorrow}&reservation=11111111-2222-4333-8444-555555555555`);
  // The day stays, the reservation of the mail link does not.
  await expect(page).toHaveURL(new RegExp(`/admin/reservations\\?date=${tomorrow}$`));
  await page.reload();
  await expect(page).toHaveURL(new RegExp(`/admin/reservations\\?date=${tomorrow}$`));

  await openNewReservation(page);
  await expect(page.locator("#new-reservation-date")).toHaveValue(tomorrow);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);

  // A day that is over: the dialog starts today.
  await page.goto(`/admin/reservations?date=${addDaysStr(today, -1)}`);
  await openNewReservation(page);
  await expect(page.locator("#new-reservation-date")).toHaveValue(today);
});

test("a dialog with unsaved input asks on Back and warns on reload", { tag: "@phone" }, async ({ page, context }) => {
  const home = await createHome();
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/dashboard");
  await page.goto("/admin/reservations");
  await openNewReservation(page);
  const guest = dialog(page).getByLabel("Gast", { exact: true });
  await guest.fill("Berta");
  // From here on the dialog has its own entry in the history (components/ui/use-dialog.ts).
  await expect.poll(() => page.evaluate(() => "__platzeoDialog" in (window.history.state ?? {}))).toBe(true);

  // Reload: the browser's own question. Staying keeps the dialog.
  // (The reload itself never finishes once the question is answered with
  // "stay", so it is not awaited.)
  const asked = new Promise<string>((resolve) => {
    page.once("dialog", async (d) => {
      const type = d.type();
      await d.dismiss();
      resolve(type);
    });
  });
  void page.reload().catch(() => {});
  expect(await asked).toBe("beforeunload");
  await expect(guest).toHaveValue("Berta");

  // Back: the page stays and the dialog asks.
  const back = () => page.evaluate(() => window.history.back());
  await back();
  await expect(page).toHaveURL(/\/admin\/reservations$/);
  await expect(page.getByRole("alertdialog", { name: "Ungespeicherte Eingaben" })).toBeVisible();
  await expect(guest).toHaveValue("Berta");
  await page.getByRole("button", { name: "Weiter bearbeiten" }).click();
  await expect(dialog(page)).toBeVisible();

  await back();
  await page.getByRole("button", { name: "Verwerfen" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/admin\/reservations$/);

  // With the dialog gone, Back leaves the page as usual.
  await back();
  await expect(page).toHaveURL(/\/admin\/dashboard$/);
});

test("the open phone menu is a dialog with a name that keeps Tab inside", { tag: ["@phone", "@no-desktop"] }, async ({ page, context }) => {
  const home = await createHome();
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/dashboard");

  const menu = page.locator("aside").first();
  await expect(menu).not.toHaveAttribute("role", "dialog");
  await page.getByRole("button", { name: "Menü öffnen" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Menü" })).toBeVisible();
  await expect(menu).toHaveAttribute("aria-modal", "true");

  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest("aside")), `Tab ${i + 1}`).toBe(true);
  }
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press("Shift+Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest("aside")), `Shift+Tab ${i + 1}`).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Menü öffnen" })).toBeFocused();
  await expect(menu).not.toHaveAttribute("role", "dialog");
});
