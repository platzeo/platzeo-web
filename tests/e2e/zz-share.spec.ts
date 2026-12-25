import { mkdirSync } from "node:fs";
import { test } from "./fixtures";

const OUT = "tests/.output/shots";

test("the share image and the changed pages", async ({ page }) => {
  test.setTimeout(120_000);
  mkdirSync(OUT, { recursive: true });
  await page.setViewportSize({ width: 1200, height: 630 });
  await page.goto("/ueber-uns");
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => {
    const family = getComputedStyle(document.querySelector("h1")!).fontFamily;
    const cover = document.createElement("div");
    cover.innerHTML = `
      <div style="position:fixed;inset:0;z-index:9999;background:#fff;overflow:hidden;font-family:${family.replace(/"/g, "'")}">
        <img src="/logos/platzeo-header.svg" alt="" style="position:absolute;left:64px;top:60px;height:44px;width:auto">
        <p style="position:absolute;left:64px;bottom:60px;width:480px;margin:0;font-size:52px;line-height:1.05;font-weight:800;letter-spacing:-0.03em;color:#14422b">Online-<br>Reservierung<br>für Ihr Restaurant</p>
        <img src="/photos/admin-desktop.webp" alt="" style="position:absolute;left:560px;top:60px;width:1000px;height:auto;border:1px solid #dfe3e1;border-radius:10px 0 0 0">
      </div>`;
    document.documentElement.append(cover);
  });
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  await page.screenshot({ path: `${OUT}/share.jpg`, type: "jpeg", quality: 92 });

  for (const [name, width] of [["desktop", 1440], ["phone", 390]] as const) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ["features", "integrationen", "preise", "wechseln", "api-referenz"]) {
      await page.goto(`/${path}`);
      await page.waitForLoadState("networkidle");
      if (path === "api-referenz") await page.locator("#fehler").screenshot({ path: `${OUT}/${name}-${path}.png` });
      else await page.screenshot({ path: `${OUT}/${name}-${path}.png`, fullPage: true });
    }
  }
});
