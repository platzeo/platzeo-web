import { cookies } from "next/headers";
import {
  GUEST_SESSION_COOKIE,
  destroyGuestSession,
  guestCookieOptions,
} from "@/lib/guest-auth";

export async function POST() {
  const cookieStore = await cookies();
  const token = cookieStore.get(GUEST_SESSION_COOKIE)?.value;
  if (token) {
    await destroyGuestSession(token);
  }
  cookieStore.set(GUEST_SESSION_COOKIE, "", guestCookieOptions(0));
  return Response.json({ ok: true });
}
