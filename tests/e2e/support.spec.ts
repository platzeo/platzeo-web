/**
 * Support in the admin, the way a restaurant uses it: the sidebar link, the
 * empty page, a new request with a screenshot, the team's answer, a reply,
 * and "Hat sich erledigt". The helpdesk is the fake one
 * (tests/helpers/fake-zammad.ts); the team's answer is written to it over
 * HTTP the way an agent's answer reaches Zammad.
 *
 * The fake listens on a fixed port, so this runs in one worker only (the
 * desktop project) and goes through the flow at desktop and at phone size
 * there, each with its own account.
 *
 * Screenshots for reading by a person: ACCESS_SHOTS=<folder>.
 */
import { devices, type Browser } from "@playwright/test";
import { createOwnedRestaurant } from "../helpers/fixtures";
import { FAKE_ZAMMAD_PORT, FAKE_ZAMMAD_TOKEN } from "../helpers/env";
import { startFakeZammad, type FakeZammad } from "../helpers/fake-zammad";
import { expect, expectNoHorizontalOverflow, loginAs, test } from "./fixtures";
import { snap } from "./access-snap";

const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000001000000010806000000" +
    "1f15c4890000000d49444154789c6360f8ffff3f0005fe02fea7d6a4c400000000" +
    "49454e44ae426082",
  "hex",
);

const SIZES = [
  { name: "desktop", options: { viewport: { width: 1440, height: 900 } } },
  { name: "phone", options: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } } },
] as const;

async function teamAnswers(ticketId: number, html: string) {
  const res = await fetch(`http://127.0.0.1:${FAKE_ZAMMAD_PORT}/api/v1/ticket_articles`, {
    method: "POST",
    headers: { Authorization: `Token token=${FAKE_ZAMMAD_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ticket_id: ticketId, body: html, type: "email", internal: false, content_type: "text/html" }),
  });
  expect(res.status).toBe(201);
}

async function flow(browser: Browser, baseURL: string, size: (typeof SIZES)[number]) {
  const context = await browser.newContext({ ...size.options, baseURL, locale: "de-DE" });
  const page = await context.newPage();
  const phone = size.name === "phone";
  const { owner } = await createOwnedRestaurant({ name: "Trattoria am Markt" });
  await loginAs(context, owner.email, owner.password);

  await page.goto("/admin/dashboard");
  if (phone) await page.getByRole("button", { name: "Menü öffnen" }).click();
  await page.getByRole("link", { name: "Support", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/support\?from=%2Fadmin%2Fdashboard/);
  await expect(page.getByRole("heading", { name: "Wie können wir helfen?" })).toBeVisible();
  await expect(page.getByRole("link", { name: "+49 5121 9570705" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await snap(page, `support-empty-${size.name}`);

  await page.getByRole("button", { name: "Anfrage schreiben" }).click();
  await expect(page).toHaveURL(/\/admin\/support\/new\?from=/);
  await page.getByRole("radio", { name: /^Reservierungen/ }).check();
  await page.getByLabel("Betreff").fill("Gäste bekommen keine Bestätigung");
  await page.getByLabel("Ihre Nachricht").fill("Seit gestern kommt bei Gästen keine Mail mehr an.");
  await page.locator('input[type="file"]').setInputFiles({ name: "bildschirm.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByText("bildschirm.png")).toBeVisible();
  await expect(page.getByText(/schicken wir mit: das Restaurant „Trattoria am Markt“/)).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await snap(page, `support-new-${size.name}`, { full: true });

  await page.getByRole("button", { name: "Anfrage senden" }).click();
  await expect(page).toHaveURL(/\/admin\/support\/\d+\?neu=1/);
  const ticketId = Number(/\/admin\/support\/(\d+)/.exec(page.url())![1]);
  await expect(page.getByText("Ihre Anfrage ist bei uns.", { exact: false })).toBeVisible();
  await expect(page.getByText("Seit gestern kommt bei Gästen keine Mail mehr an.")).toBeVisible();
  await expect(page.getByRole("link", { name: /bildschirm\.png/ })).toBeVisible();

  await teamAnswers(ticketId, "<p>Hallo,</p><p>bitte prüfen Sie die Absenderadresse unter https://www.platzeo.de/admin/settings.</p>");
  await page.reload();
  await expect(page.getByText(/bitte prüfen Sie die Absenderadresse/)).toBeVisible();
  await expect(page.getByText(/Neue Antwort vom Support/).first()).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await snap(page, `support-answered-${size.name}`, { full: true });

  await page.getByLabel("Antworten").fill("Danke, jetzt klappt es.");
  await page.getByRole("button", { name: "Antwort senden" }).click();
  await expect(page.getByText("Danke, jetzt klappt es.")).toBeVisible();
  await expect(page.getByLabel("Antworten")).toHaveValue("");

  await page.getByRole("button", { name: "Hat sich erledigt" }).click();
  await expect(page.getByText(/· Erledigt/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Hat sich erledigt" })).toHaveCount(0);

  await page.getByRole("link", { name: "Alle Anfragen" }).click();
  await expect(page.getByRole("heading", { name: "Erledigt" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Gäste bekommen keine Bestätigung/ })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await snap(page, `support-list-${size.name}`);
  await context.close();
}

test("a restaurant asks for help and gets an answer", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "runs once, at both sizes, in the desktop project");
  test.setTimeout(120_000);
  let fake: FakeZammad | null = null;
  try {
    fake = await startFakeZammad();
  } catch (err) {
    // Left over from another run in this process; it answers the same way.
    if ((err as NodeJS.ErrnoException).code !== "EADDRINUSE") throw err;
  }
  try {
    for (const size of SIZES) await flow(browser, baseURL!, size);
  } finally {
    await fake?.close();
  }
});
