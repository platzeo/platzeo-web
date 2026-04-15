import { type NextRequest } from "next/server";
import { cookies } from "next/headers";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { guestAccounts } from "@/lib/db/schema";
import {
  GUEST_SESSION_COOKIE,
  createGuestSession,
  guestCookieOptions,
} from "@/lib/guest-auth";
import { clientIp, rateLimit } from "@/lib/security";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function POST(request: NextRequest) {
  const ip = clientIp(request);
  const rlIp = rateLimit(`my:login:ip:${ip}`, 20, 60_000);
  if (!rlIp.ok) {
    return Response.json(
      { error: "too_many_requests" },
      { status: 429, headers: { "Retry-After": String(rlIp.retryAfter) } }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "invalid_credentials" }, { status: 401 });
  }

  const email = parsed.data.email.trim().toLowerCase();
  const rlEmail = rateLimit(`my:login:email:${email}`, 10, 15 * 60_000);
  if (!rlEmail.ok) {
    return Response.json(
      { error: "too_many_requests" },
      { status: 429, headers: { "Retry-After": String(rlEmail.retryAfter) } }
    );
  }

  const [account] = await db
    .select({
      id: guestAccounts.id,
      passwordHash: guestAccounts.passwordHash,
    })
    .from(guestAccounts)
    .where(eq(guestAccounts.email, email))
    .limit(1);

  if (!account || !account.passwordHash) {
    return Response.json({ error: "invalid_credentials" }, { status: 401 });
  }

  const ok = await bcrypt.compare(parsed.data.password, account.passwordHash);
  if (!ok) {
    return Response.json({ error: "invalid_credentials" }, { status: 401 });
  }

  const userAgent = request.headers.get("user-agent") ?? undefined;
  const sessionToken = await createGuestSession(account.id, userAgent);

  const cookieStore = await cookies();
  cookieStore.set(
    GUEST_SESSION_COOKIE,
    sessionToken,
    guestCookieOptions(30 * 24 * 60 * 60),
  );

  return Response.json({ ok: true });
}
