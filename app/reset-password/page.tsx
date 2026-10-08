import Link from "next/link";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { passwordResetTokens } from "@/lib/db/schema";
import { hashToken } from "@/lib/security";
import { AuthMessage, AuthShell, authLinkClass } from "@/components/marketing/auth";
import { ResetPasswordForm } from "./reset-form";

/**
 * Whether the link can still set a password: issued for a reset, not used
 * and not expired. The same conditions as POST /api/auth/reset-password,
 * which checks again when the form is sent.
 */
async function linkIsAlive(token: string): Promise<boolean> {
  // The route accepts 16 to 256 characters; anything else was never a link of ours.
  if (token.length < 16 || token.length > 256 || token.includes("\u0000")) return false;
  const [row] = await db
    .select({ id: passwordResetTokens.id })
    .from(passwordResetTokens)
    .where(
      and(
        eq(passwordResetTokens.token, hashToken(token)),
        eq(passwordResetTokens.purpose, "reset"),
        gt(passwordResetTokens.expiresAt, new Date()),
        isNull(passwordResetTokens.usedAt),
      ),
    )
    .limit(1);
  return !!row;
}

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const { token: raw } = await searchParams;
  const token = typeof raw === "string" ? raw : "";

  // A dead link says so at once, instead of showing the form and refusing
  // the new password only after it was typed twice (M-039).
  if (!token || !(await linkIsAlive(token))) {
    return (
      <AuthShell title="Dieser Link ist ungültig">
        <div className="space-y-4">
          <AuthMessage>
            {token
              ? "Dieser Link ist ungültig oder abgelaufen. Bitte fordern Sie einen neuen an."
              : "Ungültiger Link. Bitte fordern Sie einen neuen Link an."}
          </AuthMessage>
          <Link href="/forgot-password" className={authLinkClass}>
            Neuen Link anfordern
          </Link>
        </div>
      </AuthShell>
    );
  }

  return <ResetPasswordForm token={token} />;
}
