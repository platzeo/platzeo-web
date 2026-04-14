import { type NextRequest } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { guestAccounts } from "@/lib/db/schema";
import { issueMagicLinkToken } from "@/lib/guest-auth";
import { sendGuestMagicLinkEmail } from "@/lib/email";

const schema = z.object({
  email: z.string().email(),
});

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    // Always return ok=true - don't leak whether email parsing failed.
    return Response.json({ ok: true });
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ ok: true });
  }

  const email = parsed.data.email.trim().toLowerCase();

  const [account] = await db
    .select({
      id: guestAccounts.id,
      firstName: guestAccounts.firstName,
      email: guestAccounts.email,
    })
    .from(guestAccounts)
    .where(eq(guestAccounts.email, email))
    .limit(1);

  if (account) {
    try {
      const token = await issueMagicLinkToken(account.id, "magic");
      const baseUrl = process.env.AUTH_URL || "http://localhost:3000";
      const loginUrl = `${baseUrl}/my/magic/${token}`;
      await sendGuestMagicLinkEmail({
        email: account.email,
        firstName: account.firstName,
        loginUrl,
      });
    } catch (err) {
      console.error("[guest magic-link] failed:", err);
    }
  }

  return Response.json({ ok: true });
}
