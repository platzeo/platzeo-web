import { type NextRequest } from "next/server";
import { requirePlatformScope } from "@/lib/api-auth";
import { loadManagedUser, sendInviteToUser } from "@/lib/account";

/**
 * POST /api/platform/users/[id]/resend-invite
 *
 * Re-issues the 72h activation link for a user who has not (or cannot)
 * set a password yet. Older invite links are burned. Unlike the reset
 * flow this keeps the "activate your account" wording in the mail.
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const [scope, errorRes] = await requirePlatformScope();
  if (errorRes) return errorRes;

  const { id } = await params;
  const [target, targetErr] = await loadManagedUser(scope, id);
  if (targetErr) return targetErr;

  const sent = await sendInviteToUser(target);
  if (!sent) {
    return Response.json(
      { error: "Einladung konnte nicht gesendet werden (E-Mail-Versand fehlgeschlagen)" },
      { status: 502 }
    );
  }

  return Response.json({ success: true, email: target.email });
}
