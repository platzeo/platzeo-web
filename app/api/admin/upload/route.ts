import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { requireRestaurantAuth } from "@/lib/api-auth";
import { writeFile, mkdir, unlink } from "fs/promises";
import path from "path";
import sharp from "sharp";

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp", "image/svg+xml"];
const MAX_SIZE = 5 * 1024 * 1024; // 5MB

const IMAGE_CONFIG = {
  logo: { width: 400, height: 400 },
  hero: { width: 1600, height: 900 },
} as const;

export async function POST(request: NextRequest) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const formData = await request.formData();
  const file = formData.get("file") as File | null;
  const type = formData.get("type") as string | null;

  if (!file || !type) {
    return Response.json(
      { error: "File and type are required" },
      { status: 400 }
    );
  }

  if (type !== "logo" && type !== "hero") {
    return Response.json(
      { error: 'Type must be "logo" or "hero"' },
      { status: 400 }
    );
  }

  if (!ALLOWED_TYPES.includes(file.type)) {
    return Response.json(
      { error: "Only JPEG, PNG, WebP, and SVG files are allowed" },
      { status: 400 }
    );
  }

  if (file.size > MAX_SIZE) {
    return Response.json(
      { error: "File size must not exceed 5MB" },
      { status: 400 }
    );
  }

  const uploadDir = path.join(process.cwd(), "public", "uploads", restaurantId);
  await mkdir(uploadDir, { recursive: true });

  const buffer = Buffer.from(await file.arrayBuffer());
  const filename = `${type}.webp`;
  const filePath = path.join(uploadDir, filename);

  if (file.type === "image/svg+xml") {
    // SVGs: save as-is with .svg extension
    const svgFilename = `${type}.svg`;
    const svgPath = path.join(uploadDir, svgFilename);
    await writeFile(svgPath, buffer);
    const url = `/uploads/${restaurantId}/${svgFilename}`;

    const field = type === "logo" ? "logoUrl" : "heroImageUrl";
    const [updated] = await db
      .update(restaurants)
      .set({ [field]: url, updatedAt: new Date() })
      .where(eq(restaurants.id, restaurantId))
      .returning();

    return Response.json({ url, restaurant: updated });
  }

  // Raster images: resize and convert to webp
  const config = IMAGE_CONFIG[type];
  await sharp(buffer)
    .resize(config.width, config.height, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 85 })
    .toFile(filePath);

  const url = `/uploads/${restaurantId}/${filename}`;

  const field = type === "logo" ? "logoUrl" : "heroImageUrl";
  const [updated] = await db
    .update(restaurants)
    .set({ [field]: url, updatedAt: new Date() })
    .where(eq(restaurants.id, restaurantId))
    .returning();

  return Response.json({ url, restaurant: updated });
}

export async function DELETE(request: NextRequest) {
  const [, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;

  const { type } = await request.json();

  if (type !== "logo" && type !== "hero") {
    return Response.json(
      { error: 'Type must be "logo" or "hero"' },
      { status: 400 }
    );
  }

  // Try to delete both possible file extensions
  const uploadDir = path.join(process.cwd(), "public", "uploads", restaurantId);
  for (const ext of ["webp", "svg"]) {
    try {
      await unlink(path.join(uploadDir, `${type}.${ext}`));
    } catch {
      // File may not exist, that's fine
    }
  }

  const field = type === "logo" ? "logoUrl" : "heroImageUrl";
  const [updated] = await db
    .update(restaurants)
    .set({ [field]: null, updatedAt: new Date() })
    .where(eq(restaurants.id, restaurantId))
    .returning();

  return Response.json({ restaurant: updated });
}
