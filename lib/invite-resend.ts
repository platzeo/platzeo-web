/**
 * A fresh activation link for an account that was never activated
 * ("Einladung erneut senden"). The mail says that it is a new link and, where
 * that is certain, which restaurant the account belongs to (S2AC-3). It does
 * not say who created the account: on a re-send nobody knows any more
 * whether it was an invitation or a sign-up.
 */
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurants, userRestaurants } from "@/lib/db/schema";
import { issueUserToken } from "@/lib/account";
import { sendUserInviteEmail } from "@/lib/email";

/**
 * The restaurant to name: the one given (the team the re-send comes from),
 * otherwise the account's only restaurant. With several, none is named.
 */
async function restaurantNameFor(userId: string, restaurantId?: string | null): Promise<string | null> {
  if (restaurantId) {
    const [row] = await db
      .select({ name: restaurants.name })
      .from(restaurants)
      .where(eq(restaurants.id, restaurantId))
      .limit(1);
    return row?.name ?? null;
  }
  const rows = await db
    .select({ name: restaurants.name })
    .from(userRestaurants)
    .innerJoin(restaurants, eq(restaurants.id, userRestaurants.restaurantId))
    .where(eq(userRestaurants.userId, userId))
    .limit(2);
  return rows.length === 1 ? rows[0].name : null;
}

/** Issues a new invite token (older ones stop working) and mails it. Resolves to whether the mail went out. */
export async function resendInviteToUser(
  user: { id: string; email: string; firstName: string },
  opts: { restaurantId?: string | null } = {},
): Promise<boolean> {
  const { url } = await issueUserToken(user.id, "invite");
  try {
    return await sendUserInviteEmail({
      email: user.email,
      firstName: user.firstName,
      inviteUrl: url,
      restaurantName: await restaurantNameFor(user.id, opts.restaurantId),
      occasion: "resend",
    });
  } catch (err) {
    console.error("[account] invite mail failed:", err);
    return false;
  }
}
