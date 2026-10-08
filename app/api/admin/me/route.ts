import { loadAccessOverview } from "@/lib/permissions/overview";
import { unauthenticated } from "@/lib/permissions/authorize";

/**
 * GET /api/admin/me
 * Who is signed in, which restaurant is active and which permissions apply
 * there. The admin shell and the staff app build their navigation from this.
 * Open to every signed-in person and every paired device; it only ever
 * describes the caller.
 */
export async function GET() {
  const overview = await loadAccessOverview();
  if (!overview) return unauthenticated();
  return Response.json(overview, { headers: { "Cache-Control": "no-store" } });
}
