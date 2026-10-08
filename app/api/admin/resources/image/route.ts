import { type NextRequest } from "next/server";
import { authorize } from "@/lib/permissions/authorize";
import { storePicture } from "@/lib/picture-upload";

/**
 * POST /api/admin/resources/image (multipart, field `file`)
 *
 * The picture of an activity. Answers 201 `{ url }`; the activity form saves
 * that address with the activity (`imageUrl`).
 */
export async function POST(request: NextRequest) {
  const ctx = await authorize("resources.manage");
  if (ctx instanceof Response) return ctx;
  return storePicture(request, ctx.restaurantId, "activities");
}
