import { type NextRequest } from "next/server";
import { authorize } from "@/lib/permissions/authorize";
import { storePicture } from "@/lib/picture-upload";

/**
 * POST /api/admin/events/image (multipart, field `file`)
 *
 * The picture of an event. Answers 201 `{ url }`; the event form saves that
 * address with the event (`imageUrl`).
 */
export async function POST(request: NextRequest) {
  const ctx = await authorize("events.manage");
  if (ctx instanceof Response) return ctx;
  return storePicture(request, ctx.restaurantId, "events");
}
