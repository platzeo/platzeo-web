import { sendVerifyEmail } from "@/lib/email";
import { appBaseUrl } from "@/lib/security";
import { issueVerifyToken } from "@/lib/sign-in-links";

/**
 * Mails the link that confirms the account's address (page: /invite/verify).
 * Earlier links stop working. Resolves to whether the mail went out.
 */
export async function sendVerificationMail(
  user: { id: string; email: string; firstName: string },
  restaurantName?: string | null,
): Promise<boolean> {
  const token = await issueVerifyToken(user.id);
  try {
    return await sendVerifyEmail({
      email: user.email,
      firstName: user.firstName,
      verifyUrl: `${appBaseUrl()}/invite/verify?token=${encodeURIComponent(token)}`,
      restaurantName,
    });
  } catch (err) {
    console.error("[verify-email] could not send the mail:", err);
    return false;
  }
}
