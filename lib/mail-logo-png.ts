/**
 * A PNG copy of an uploaded logo, for mails (LG-05). Logos are stored as
 * WebP, which the classic Outlook for Windows does not show. Mails load
 * `logo.mail.png` beside `logo.webp` instead (lib/email/brand.ts). The copy
 * is written on upload, and for a logo uploaded before this existed, by the
 * uploads route the first time somebody asks for it. Both files live in
 * public/uploads/<restaurant>/, which the deploy leaves alone.
 */
import { readFile, rename, stat, writeFile } from "fs/promises";
import sharp from "sharp";

export const MAIL_PNG_SUFFIX = ".mail.png";

/** `logo.mail.png` -> `logo.webp`, for the logo only; null for any other name. */
export function webpForMailPng(fileName: string): string | null {
  return fileName === `logo${MAIL_PNG_SUFFIX}` ? "logo.webp" : null;
}

/**
 * Writes the PNG copy of a WebP image. Through a temporary file, so that a
 * request at the same moment never reads half a picture.
 */
export async function writeMailPng(webp: Buffer, pngPath: string): Promise<void> {
  const png = await sharp(webp).png({ compressionLevel: 9 }).toBuffer();
  const tmp = `${pngPath}.${process.pid}.${Date.now().toString(36)}.tmp`;
  await writeFile(tmp, png);
  await rename(tmp, pngPath);
}

/**
 * The PNG copy at `pngPath`, written from `webpPath` when it is missing or
 * older than the WebP. False when there is no WebP to make it from.
 */
export async function ensureMailPng(webpPath: string, pngPath: string): Promise<boolean> {
  let webpTime: number;
  try {
    const webp = await stat(webpPath);
    if (!webp.isFile()) return false;
    webpTime = webp.mtimeMs;
  } catch {
    return false;
  }
  try {
    const png = await stat(pngPath);
    if (png.isFile() && png.mtimeMs >= webpTime) return true;
  } catch {
    // not there yet
  }
  // Read here, not by sharp from the path: sharp keeps what it read from a
  // path in its cache and would hand out the old logo after a new upload.
  await writeMailPng(await readFile(webpPath), pngPath);
  return true;
}
