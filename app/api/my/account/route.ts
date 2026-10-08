import { requireGuestAuth } from "@/lib/guest-auth";
import { db } from "@/lib/db";
import { guestAccounts } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { refuseForeignOrigin } from "@/lib/guest-origin";

const schema = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  phone: z.string().trim().max(50).optional().default(""),
  /** Language of the account pages and of the mails about the account. */
  locale: z.enum(["de", "en"]).optional(),
});

/**
 * PATCH /api/my/account: name, phone number and language of the signed-in
 * guest. `error` is a code the settings form translates ("name_required",
 * "validation").
 */
export async function PATCH(req: Request) {
  const foreign = refuseForeignOrigin(req);
  if (foreign) return foreign;

  const [user, err] = await requireGuestAuth();
  if (err) return err;

  const body: unknown = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const nameMissing = parsed.error.issues.some(
      (i) => (i.path[0] === "firstName" || i.path[0] === "lastName") && i.code === "too_small",
    );
    return Response.json({ error: nameMissing ? "name_required" : "validation" }, { status: 400 });
  }

  // Postgres refuses a NUL byte in text; answer it like any other bad value.
  if (Object.values(parsed.data).some((v) => typeof v === "string" && v.includes("\u0000"))) {
    return Response.json({ error: "validation" }, { status: 400 });
  }

  await db
    .update(guestAccounts)
    .set({
      firstName: parsed.data.firstName,
      lastName: parsed.data.lastName,
      phone: parsed.data.phone,
      ...(parsed.data.locale ? { locale: parsed.data.locale } : {}),
      updatedAt: new Date(),
    })
    .where(eq(guestAccounts.id, user.id));

  return Response.json({ ok: true });
}
