import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { requireRestaurantAuth, requireRole, STAFF_ADMIN_ROLES } from "@/lib/api-auth";
import { mkdir, unlink } from "fs/promises";
import path from "path";
import sharp from "sharp";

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

function isImageType(t: string | null): t is ImageType {
  return t === "logo" || t === "hero" || t === "og";
}

export async function POST(request: NextRequest) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_ADMIN_ROLES);
  if (forbidden) return forbidden;

  const formData = await request.formData();
  const file = formData.get("file") as File | null;
  const type = formData.get("type") as string | null;

  if (!file || !type) {
    return Response.json(
      { error: "File and type are required" },
      { status: 400 }
    );
  }

  if (!isImageType(type)) {
    return Response.json(
      { error: 'Type must be "logo", "hero" or "og"' },
      { status: 400 }
    );
  }

  if (!ALLOWED_TYPES.includes(file.type)) {
    return Response.json(
      { error: "Only JPEG, PNG, and WebP files are allowed" },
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

  // Raster images: resize and convert to webp
  const config = IMAGE_CONFIG[type];
  await sharp(buffer)
    .resize(config.width, config.height, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 85 })
    .toFile(filePath);

  const url = `/uploads/${restaurantId}/${filename}`;

  const field = FIELD_BY_TYPE[type];
  const [updated] = await db
    .update(restaurants)
    .set({ [field]: url, updatedAt: new Date() })
    .where(eq(restaurants.id, restaurantId))
    .returning();

  return Response.json({ url, restaurant: updated });
}

export async function DELETE(request: NextRequest) {
  const [user, restaurantId, errorRes] = await requireRestaurantAuth();
  if (errorRes) return errorRes;
  const forbidden = requireRole(user, STAFF_ADMIN_ROLES);
  if (forbidden) return forbidden;

  const { type } = await request.json();

  if (!isImageType(type)) {
    return Response.json(
      { error: 'Type must be "logo", "hero" or "og"' },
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

  const field = FIELD_BY_TYPE[type];
  const [updated] = await db
    .update(restaurants)
    .set({ [field]: null, updatedAt: new Date() })
    .where(eq(restaurants.id, restaurantId))
    .returning();

  return Response.json({ restaurant: updated });
}
