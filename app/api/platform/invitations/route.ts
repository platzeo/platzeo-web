import { type NextRequest } from "next/server";
import { authorize } from "@/lib/permissions/authorize";
import { listPlatformInvitations } from "@/lib/platform/invitations";

/**
 * GET /api/platform/invitations[?restaurantId=…]
 * Team invitations that are open, expired or declined, across the
 * restaurants in the caller's reach: every restaurant for platform staff,
 * the own organisation's for an organisation owner. An invited person has
 * no account until they accept, so the user list alone would not show them.
 */
export async function GET(request: NextRequest) {
  const scope = await authorize(["platform.users.read", "org.users.read"]);
  if (scope instanceof Response) return scope;

  const restaurantId = request.nextUrl.searchParams.get("restaurantId");
  const invitations = await listPlatformInvitations(scope, restaurantId);
  const mayManage = scope.can("platform.users.manage") || scope.can("org.users.manage");
  return Response.json(
    invitations.map((i) => ({ ...i, manageable: mayManage })),
    { headers: { "Cache-Control": "no-store" } },
  );
}
