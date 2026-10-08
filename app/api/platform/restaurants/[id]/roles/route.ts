import { type NextRequest } from "next/server";
import { restaurantInScope } from "@/lib/account";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { BUILT_IN_ROLES, MEMBERSHIP_ROLES } from "@/lib/permissions/roles";
import { listCustomRoles } from "@/lib/permissions/team";

/**
 * GET /api/platform/restaurants/[id]/roles
 * The roles a membership in this restaurant can carry: every built-in
 * restaurant role with its German name, and the restaurant's own custom
 * roles. The platform's user page offers exactly these when it attaches
 * somebody to the restaurant or changes their role there.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize(["platform.users.read", "org.users.read"]);
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  // A restaurant of another organisation is "not there", like an unknown id.
  if (!(await restaurantInScope(ctx, id))) return notFound("Restaurant nicht gefunden");

  const custom = await listCustomRoles(id);
  return Response.json({
    roles: MEMBERSHIP_ROLES.map((key) => ({
      key,
      label: BUILT_IN_ROLES[key].label,
      description: BUILT_IN_ROLES[key].description,
    })),
    customRoles: custom.map((c) => ({ id: c.id, name: c.name, description: c.description })),
  });
}
