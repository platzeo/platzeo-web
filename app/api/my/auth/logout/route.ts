import { cookies } from "next/headers";
import {
  GUEST_SESSION_COOKIE,
  destroyGuestSession,
  guestCookieOptions,
} from "@/lib/guest-auth";
import { refuseForeignOrigin } from "@/lib/guest-origin";

export async function POST(request: Request) {
  const foreign = refuseForeignOrigin(request);
  if (foreign) return foreign;

  const cookieStore = await cookies();
  const token = cookieStore.get(GUEST_SESSION_COOKIE)?.value;
  if (token) {
    await destroyGuestSession(token);
  }
  cookieStore.set(GUEST_SESSION_COOKIE, "", guestCookieOptions(0));
  return Response.json({ ok: true });
}
