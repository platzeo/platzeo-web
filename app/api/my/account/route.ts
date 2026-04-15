import { requireGuestAuth } from "@/lib/guest-auth";
import { db } from "@/lib/db";
import { guestAccounts } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

export async function PATCH(req: Request) {
  const [user, err] = await requireGuestAuth();
  if (err) return err;

  const body = await req.json().catch(() => ({}));
  const firstName = String(body.firstName ?? "").trim();
  const lastName = String(body.lastName ?? "").trim();
  const phone = String(body.phone ?? "").trim();

  if (!firstName || !lastName) {
    return Response.json({ error: "validation" }, { status: 400 });
  }

  await db
    .update(guestAccounts)
    .set({ firstName, lastName, phone, updatedAt: new Date() })
    .where(eq(guestAccounts.id, user.id));

  return Response.json({ ok: true });
}
