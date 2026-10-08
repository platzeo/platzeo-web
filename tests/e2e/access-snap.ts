/**
 * Screenshots of the access screens for reading by a person. Off by default;
 * set ACCESS_SHOTS to a folder to get one PNG per call and width:
 *
 *   ACCESS_SHOTS=../shots npx playwright test access
 */
import path from "node:path";
import { test, type Page } from "./fixtures";

export async function snap(page: Page, name: string, options: { full?: boolean } = {}): Promise<void> {
  const dir = process.env.ACCESS_SHOTS;
  if (!dir) return;
  const file = path.resolve(dir, `${name}-${test.info().project.name}.png`);
  if (!options.full) {
    await page.screenshot({ path: file });
    return;
  }
  // The admin scrolls inside a column. Let it grow for the picture, so a
  // full-page screenshot shows the whole screen, then put it back.
  const style = await page.addStyleTag({
    content: ".h-screen{height:auto!important;min-height:100vh} .overflow-y-auto{overflow:visible!important}",
  });
  await page.screenshot({ path: file, fullPage: true });
  await style.evaluate((el) => (el as Element).remove());
}
