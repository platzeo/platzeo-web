// Pictures of events and activities, uploaded by staff.
//
// The forms used to take the address of a picture anywhere on the internet,
// and every guest's browser then fetched it from that server (finding
// V2G-604). A picture is now a file of this app:
// public/uploads/<restaurant id>/<folder>/<random>.webp, served
// by app/uploads/[...path]. The route answers with the address; the form
// saves it with the event or the activity.
//
// Server only (sharp, the file system): used by the two upload routes.

import { randomUUID } from "crypto";
import { mkdir, writeFile } from "fs/promises";
import path from "path";
import sharp from "sharp";
import { apiError } from "@/lib/api-errors";

// No SVG: it is XML and can carry script. What comes in is re-encoded as
// WebP, which also drops the metadata of a photo (place, camera).
const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_SIZE = 5 * 1024 * 1024;
/** Large enough for the card on a wide screen at twice the density. */
const MAX_WIDTH = 1200;
const MAX_HEIGHT = 900;

export type PictureFolder = "events" | "activities" | "directory";

/**
 * JPEG, PNG or WebP by the first bytes of the file. Everything else (SVG,
 * GIF, TIFF, HEIC, a text file) is refused before anything parses it.
 */
export function isRasterPicture(bytes: Uint8Array): boolean {
  const starts = (sig: number[], at = 0) => sig.every((b, i) => bytes[at + i] === b);
  if (starts([0xff, 0xd8, 0xff])) return true; // JPEG
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return true; // PNG
  // "RIFF" <size> "WEBP"
  return starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8);
}

/** Every refusal is a 400 with a German sentence the form shows as it is. */
const refuse = (error: string) => apiError("UPLOAD_REFUSED", { error });

/**
 * Reads the `file` of a multipart request, stores it and answers
 * `{ url }`. The caller has checked the permission.
 */
export async function storePicture(request: Request, restaurantId: string, folder: PictureFolder): Promise<Response> {
  const formData = await request.formData().catch(() => null);
  const file = formData?.get("file");
  if (!(file instanceof File)) return refuse("Bitte wählen Sie eine Bilddatei aus.");
  if (!ALLOWED_TYPES.includes(file.type)) return refuse("Nur JPEG, PNG und WebP sind erlaubt.");
  if (file.size > MAX_SIZE) return refuse("Die Datei ist zu groß (höchstens 5 MB).");

  // What the file is, not what the browser says it is: an SVG sent as
  // image/png used to reach the image library, which reads SVG (S2CD-2).
  const bytes = Buffer.from(await file.arrayBuffer());
  if (!isRasterPicture(bytes)) {
    // Markup (SVG, HTML) is named as the wrong kind of file, anything else
    // as a file that is no picture.
    return refuse(
      /^(?:\uFEFF)?\s*</.test(bytes.subarray(0, 64).toString("utf8"))
        ? "Nur JPEG, PNG und WebP sind erlaubt."
        : "Diese Datei lässt sich nicht als Bild lesen. Bitte laden Sie ein JPEG, PNG oder WebP hoch.",
    );
  }

  let webp: Buffer;
  try {
    webp = await sharp(bytes)
      .rotate()
      .resize(MAX_WIDTH, MAX_HEIGHT, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
  } catch {
    return refuse("Diese Datei lässt sich nicht als Bild lesen. Bitte laden Sie ein JPEG, PNG oder WebP hoch.");
  }

  // A new name for every upload: the address of a replaced picture changes,
  // so no browser keeps showing the old one.
  const name = `${randomUUID()}.webp`;
  const dir = path.join(process.cwd(), "public", "uploads", restaurantId, folder);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, name), webp);
  return Response.json({ url: `/uploads/${restaurantId}/${folder}/${name}` }, { status: 201 });
}
