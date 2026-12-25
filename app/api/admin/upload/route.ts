import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { apiError, validationError } from "@/lib/api-errors";
import { isPdf, storeMenu } from "@/lib/menu-file";
import { isRasterPicture } from "@/lib/picture-upload";
import { recordEvent } from "@/lib/events";
import { mkdir, unlink, writeFile } from "fs/promises";
import path from "path";
import sharp from "sharp";
import { MAIL_PNG_SUFFIX, writeMailPng } from "@/lib/mail-logo-png";

// SVG intentionally excluded: SVGs are XML and can carry <script>/<foreignObject>
// payloads that would execute under our origin when served from /uploads.
// Raster formats are normalised to WebP by sharp, which strips any metadata.
const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_SIZE = 5 * 1024 * 1024; // 5MB

const IMAGE_CONFIG = {
  logo: { width: 400, height: 400 },
  hero: { width: 1600, height: 900 },
  og: { width: 1200, height: 630 },
} as const;

type ImageType = keyof typeof IMAGE_CONFIG;

const FIELD_BY_TYPE: Record<ImageType, "logoUrl" | "heroImageUrl" | "ogImageUrl"> = {
  logo: "logoUrl",
  hero: "heroImageUrl",
  og: "ogImageUrl",
};

// How the audit log names the image: the words the booking-page editor uses.
const IMAGE_LABEL: Record<ImageType, string> = {
  logo: "Logo",
  hero: "Titelbild",
  og: "Vorschaubild",
};

function isImageType(t: string | null): t is ImageType {
  return t === "logo" || t === "hero" || t === "og";
}

export async function POST(request: NextRequest) {
  const ctx = await authorize("settings.booking_page");
  if (ctx instanceof Response) return ctx;

  // Every refusal is a 400 with a German sentence: the upload field shows
  // `error` as it is.
  const refuse = (error: string) => apiError("UPLOAD_REFUSED", { error });

  const formData = await request.formData().catch(() => null);
  const file = formData?.get("file");
  const type = formData?.get("type");

  if (!(file instanceof File) || typeof type !== "string") {
    return refuse("Bitte wählen Sie eine Bilddatei aus.");
  }

  if (type === "menu") {
    if (file.size > MAX_SIZE) return refuse("Die Datei ist zu groß (höchstens 5 MB).");
    const content = Buffer.from(await file.arrayBuffer());
    if (!isPdf(content)) return refuse("Bitte wählen Sie eine PDF-Datei.");
    const url = await storeMenu(ctx.restaurantId, content);
    const [updated] = await db
      .update(restaurants)
      .set({ menuUrl: url, updatedAt: new Date() })
      .where(eq(restaurants.id, ctx.restaurantId))
      .returning();
    if (updated) {
      await recordEvent(ctx, {
        action: "settings.menu.uploaded",
        entity: { type: "restaurant", id: ctx.restaurantId, label: "Speisekarte" },
      });
    }
    return Response.json({ url, restaurant: updated });
  }

  if (!isImageType(type)) {
    return refuse("Unbekannte Bildart.");
  }

  if (!ALLOWED_TYPES.includes(file.type)) {
    return refuse("Nur JPEG, PNG und WebP sind erlaubt.");
  }

  if (file.size > MAX_SIZE) {
    return refuse("Die Datei ist zu groß (höchstens 5 MB).");
  }

  const uploadDir = path.join(process.cwd(), "public", "uploads", ctx.restaurantId);
  await mkdir(uploadDir, { recursive: true });

  const buffer = Buffer.from(await file.arrayBuffer());
  // What the file is, not what the browser says it is: an SVG sent as
  // image/png reached the image library, which reads SVG (S2LP-2).
  if (!isRasterPicture(buffer)) {
    return refuse(
      /^(?:\uFEFF)?\s*</.test(buffer.subarray(0, 64).toString("utf8"))
        ? "Nur JPEG, PNG und WebP sind erlaubt."
        : "Diese Datei lässt sich nicht als Bild lesen. Bitte laden Sie ein JPEG, PNG oder WebP hoch.",
    );
  }
  const filename = `${type}.webp`;
  const filePath = path.join(uploadDir, filename);

  // Raster images: resize and convert to webp. A file that only claims to be
  // an image (wrong content behind a .png name, a truncated download) makes
  // sharp throw; that used to surface as "Internal Server Error".
  const config = IMAGE_CONFIG[type];
  let webp: Buffer;
  try {
    webp = await sharp(buffer)
      .resize(config.width, config.height, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 85 })
      .toBuffer();
  } catch {
    return refuse(
      "Diese Datei lässt sich nicht als Bild lesen. Bitte laden Sie ein JPEG, PNG oder WebP hoch.",
    );
  }
  // Written only once the conversion worked, so a broken upload never
  // replaces the image that is there.
  await writeFile(filePath, webp);
  // Mails show the logo as PNG: the classic Outlook shows no WebP (LG-05).
  // Overwritten in place, like the WebP, so the address stays the same.
  if (type === "logo") {
    try {
      await writeMailPng(webp, path.join(uploadDir, `${type}${MAIL_PNG_SUFFIX}`));
    } catch {
      // The uploads route makes it on first use.
    }
  }

  // The file name is always the same, so the stored address carries a
  // version. A replaced image then has a new address, which gets it past
  // every copy a browser, a crawler or a wallet kept of the old one. The
  // route that serves the file ignores the query string.
  const url = `/uploads/${ctx.restaurantId}/${filename}?v=${Date.now().toString(36)}`;

  const field = FIELD_BY_TYPE[type];
  const [updated] = await db
    .update(restaurants)
    .set({ [field]: url, updatedAt: new Date() })
    .where(eq(restaurants.id, ctx.restaurantId))
    .returning();

  if (updated) {
    await recordEvent(ctx, {
      action: "settings.image.uploaded",
      entity: { type: "restaurant", id: ctx.restaurantId, label: IMAGE_LABEL[type] },
      meta: { image: type },
    });
  }

  return Response.json({
    url,
    restaurant: updated,
  });
}

export async function DELETE(request: NextRequest) {
  const ctx = await authorize("settings.booking_page");
  if (ctx instanceof Response) return ctx;

  const body: unknown = await request.json().catch(() => null);
  const type =
    body && typeof body === "object" ? (body as { type?: unknown }).type : null;

  if (typeof type !== "string" || !isImageType(type)) {
    return validationError({ type: "Diese Bildart gibt es nicht." });
  }

  // Try to delete both possible file extensions
  const uploadDir = path.join(process.cwd(), "public", "uploads", ctx.restaurantId);
  for (const ext of ["webp", "svg", MAIL_PNG_SUFFIX.slice(1)]) {
    try {
      await unlink(path.join(uploadDir, `${type}.${ext}`));
    } catch {
      // File may not exist, that's fine
    }
  }

  const field = FIELD_BY_TYPE[type];
  const [updated] = await db
    .update(restaurants)
    .set({ [field]: null, updatedAt: new Date() })
    .where(eq(restaurants.id, ctx.restaurantId))
    .returning();

  if (updated) {
    await recordEvent(ctx, {
      action: "settings.image.removed",
      entity: { type: "restaurant", id: ctx.restaurantId, label: IMAGE_LABEL[type] },
      meta: { image: type },
    });
  }

  return Response.json({
    restaurant: updated,
  });
}
