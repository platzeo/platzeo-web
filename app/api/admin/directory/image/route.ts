import { type NextRequest } from "next/server";
import { authorize } from "@/lib/permissions/authorize";
import { storePicture } from "@/lib/picture-upload";

/**
 * POST /api/admin/directory/image (multipart, field `file`)
 *
 * A picture for the restaurant's entry in the directory. Answers 201
 * `{ url }`; the settings save that address (`directoryImages`).
 */
export async function POST(request: NextRequest) {
  const ctx = await authorize("settings.booking_page");
  if (ctx instanceof Response) return ctx;
  return storePicture(request, ctx.restaurantId, "directory");
}
