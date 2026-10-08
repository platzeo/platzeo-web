// Pictures of events and activities, uploaded by staff.
//
// The forms used to take the address of a picture anywhere on the internet,
// and every guest's browser then fetched it from that server (finding
// V2G-604). A picture is now a file of this app:
// public/uploads/<restaurant id>/<events|activities>/<random>.webp, served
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

export type PictureFolder = "events" | "activities";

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

  let webp: Buffer;
  try {
    webp = await sharp(Buffer.from(await file.arrayBuffer()))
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
