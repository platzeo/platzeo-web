/**
 * LG-05: mails show an uploaded logo as PNG. The copy is made from the WebP
 * the first time it is needed and again whenever the WebP is newer.
 */
import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, describe, expect, it } from "vitest";
import { ensureMailPng, webpForMailPng } from "@/lib/mail-logo-png";

const dir = mkdtempSync(join(tmpdir(), "mail-logo-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function webpOf(color: string): Promise<Buffer> {
  return sharp({ create: { width: 40, height: 20, channels: 4, background: color } }).webp({ lossless: true }).toBuffer();
}

describe("the PNG copy of a logo", () => {
  it("is only made for the logo", () => {
    expect(webpForMailPng("logo.mail.png")).toBe("logo.webp");
    expect(webpForMailPng("hero.mail.png")).toBeNull();
    expect(webpForMailPng("logo.png")).toBeNull();
  });

  it("is written from the WebP, as a PNG of the same size", async () => {
    const webp = join(dir, "logo.webp");
    const png = join(dir, "logo.mail.png");
    writeFileSync(webp, await webpOf("#ff0000"));
    expect(await ensureMailPng(webp, png)).toBe(true);
    const meta = await sharp(png).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["png", 40, 20]);
  });

  it("is made again when the logo was replaced, and left alone otherwise", async () => {
    const webp = join(dir, "logo.webp");
    const png = join(dir, "logo.mail.png");
    const before = statSync(png).mtimeMs;
    expect(await ensureMailPng(webp, png)).toBe(true);
    expect(statSync(png).mtimeMs).toBe(before);

    writeFileSync(webp, await webpOf("#0000ff"));
    const later = new Date(Date.now() + 5_000);
    utimesSync(webp, later, later);
    expect(await ensureMailPng(webp, png)).toBe(true);
    const { data } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    expect([data[0], data[1], data[2]]).toEqual([0, 0, 255]);
  });

  it("is not made without a WebP", async () => {
    expect(await ensureMailPng(join(dir, "none.webp"), join(dir, "none.mail.png"))).toBe(false);
  });
});
