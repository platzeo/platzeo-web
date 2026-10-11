import { z } from "zod";
import { requireGuestAuth } from "@/lib/guest-auth";
import { refuseForeignOrigin } from "@/lib/guest-origin";
import { claimGuestRecords } from "../_lib/link-records";
import { withdrawNewsletter } from "../_lib/newsletter";

const schema = z.object({ restaurantId: z.uuid() });

/**
 * DELETE /api/my/newsletter { restaurantId }: the signed-in guest withdraws
 * the newsletter consent given to one restaurant (S3DB-02). It takes effect
 * at once. 404 `not_subscribed` when the account holds no consent there.
 */
export async function DELETE(req: Request) {
  const foreign = refuseForeignOrigin(req);
  if (foreign) return foreign;

  const [user, err] = await requireGuestAuth();
  if (err) return err;

  const body: unknown = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "validation" }, { status: 400 });

  // A guest row that appeared since the page was loaded belongs to the account too.
  await claimGuestRecords(user.id);
  const withdrawn = await withdrawNewsletter(user.id, parsed.data.restaurantId);
  if (!withdrawn) return Response.json({ error: "not_subscribed" }, { status: 404 });
  return Response.json({ ok: true });
}
