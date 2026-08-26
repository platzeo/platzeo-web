import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { requirePlatformScope } from "@/lib/api-auth";
import { setPasswordApiSchema, zodFieldErrors } from "@/lib/validations";
import { burnUserTokens, loadManagedUser } from "@/lib/account";

/**
 * PUT /api/platform/users/[id]/password
 *
 * Admin sets a user's password directly (no current-password check, no
 * email round-trip). Any outstanding reset/invite tokens are burned so a
 * stale link cannot override the freshly set password.
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const [scope, errorRes] = await requirePlatformScope();
  if (errorRes) return errorRes;

  const { id } = await params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage" }, { status: 400 });
  }
  const parsed = setPasswordApiSchema.safeParse(body);
  if (!parsed.success) {
    const errors = zodFieldErrors(parsed.error);
    return Response.json(
      { error: errors.newPassword ?? "Passwort ist erforderlich", errors },
      { status: 400 }
    );
  }

  const [target, targetErr] = await loadManagedUser(scope, id);
  if (targetErr) return targetErr;

  const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);

  await db
    .update(users)
    .set({ passwordHash, updatedAt: new Date() })
    .where(eq(users.id, target.id));

  await burnUserTokens(target.id);

  return Response.json({ success: true });
}
