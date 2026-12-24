/**
 * GET /my/reservations/<id>: from the guest account to the page where the
 * reservation is changed or cancelled. That page asks for a personal link,
 * so one is made here, for a reservation of this account only.
 */
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { guests, reservations, restaurants } from "@/lib/db/schema";
import { isUuid } from "@/lib/api-errors";
import { getGuestSession } from "@/lib/guest-auth";
import { accountManageToken } from "@/lib/guest-change/token";
import { ownOriginOf } from "@/lib/custom-domain/active";
import { manageUrl } from "@/lib/manage-links";
import { myLang } from "../../_lib/lang";

const to = (location: string) =>
  new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getGuestSession();
  if (!user) return to("/my/login?next=/my");
  const { id } = await params;
  const [found] = isUuid(id)
    ? await db
        .select({ id: reservations.id, slug: restaurants.slug })
        .from(reservations)
        .innerJoin(guests, eq(guests.id, reservations.guestId))
        .innerJoin(restaurants, eq(restaurants.id, reservations.restaurantId))
        .where(and(eq(reservations.id, id), eq(guests.accountId, user.id)))
        .limit(1)
    : [];
  if (!found) return to("/my");
  const token = await accountManageToken(found.id, user.id);
  return to(`${manageUrl(found.slug, "reservation", token, await ownOriginOf(found.slug))}&lang=${await myLang(user.id)}`);
}
