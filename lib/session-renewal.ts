/**
 * When a browser gets its login cookie anew.
 *
 * Auth.js puts the cookie into every answer it has a hand in: each page, each
 * API call of the admin, each query for the session. An answer that was under
 * way while the person changed their password or second step carried the old
 * cookie, or the order to delete it, arrived after the new one, and signed
 * them out.
 *
 * So a cookie that is still fresh is left alone. It is renewed once the
 * account data in it is due to be read again (JWT_FRESHNESS_MS), which also
 * keeps a tablet signed in that stays open for weeks. Whether a session is
 * still valid is checked on the server with every request and does not depend
 * on the cookie being deleted.
 */
import { getToken } from "next-auth/jwt";
import { JWT_FRESHNESS_MS, SESSION_COOKIE } from "@/lib/auth";

const isSessionCookie = (cookie: string) =>
  cookie.startsWith(`${SESSION_COOKIE}=`) || cookie.startsWith(`${SESSION_COOKIE}.`);

export async function withoutEarlyRenewal<R extends Response>(request: Request, response: R): Promise<R> {
  const cookies = response.headers.getSetCookie();
  const others = cookies.filter((cookie) => !isSessionCookie(cookie));
  if (others.length === cookies.length) return response;

  const token = await getToken({
    req: request,
    secret: process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET,
    cookieName: SESSION_COOKIE,
    salt: SESSION_COOKIE,
  }).catch(() => null);
  // No id yet: it gets one now (the jwt callback in lib/auth.ts).
  if (!token?.iat || !token.sid || Date.now() - token.iat * 1000 >= JWT_FRESHNESS_MS) return response;

  response.headers.delete("set-cookie");
  for (const cookie of others) response.headers.append("set-cookie", cookie);
  return response;
}
