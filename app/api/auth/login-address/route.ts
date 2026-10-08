import { eq } from "drizzle-orm";
import { z } from "zod";
import { isLoginAddressKnown, rateLimitDb, rememberLoginAddress } from "@/lib/api-rate-limit";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { recordEvent } from "@/lib/events";
import { personName } from "@/lib/events/actor";
import { STAFF_LOGIN_SCOPE, readLoginAddressToken } from "@/lib/login-address";
import { clientIp } from "@/lib/security";

/**
 * The link of a login that was held up because the account's login ceiling
 * was reached (page: app/invite/login; the rule: `loginAttemptLimit` in
 * lib/api-rate-limit.ts). It was mailed to the account after a login with
 * the right password from a client address the account had not used.
 *
 * Opening the link (GET) changes nothing: mail scanners follow links. Only
 * the POST the page sends after a click makes the address known for the
 * account, for 90 days. Nobody is signed in by it; the person signs in again
 * from that address. The link stops working after 30 minutes or when the
 * password changes.
 *
 *   GET  ?token=…   { state: "pending" | "confirmed", address } or a closed state
 *   POST { token }  { state: "confirmed", address }
 */

const MESSAGES = {
  missing: "Dieser Link ist unvollständig.",
  invalid: "Dieser Link ist ungültig.",
  expired: "Dieser Link ist abgelaufen.",
} as const;

function refused(state: keyof typeof MESSAGES, status: number): Response {
  return Response.json(
    { state, error: MESSAGES[state], code: `LOGIN_ADDRESS_${state.toUpperCase()}` },
    { status },
  );
}

/** The account and address a link is about, or the state that closes it. */
async function resolve(token: string) {
  const claim = readLoginAddressToken(token);
  if (claim === null) return "invalid" as const;
  if (claim === "expired") return "expired" as const;
  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      firstName: users.firstName,
      lastName: users.lastName,
      orgId: users.orgId,
      sessionVersion: users.sessionVersion,
    })
    .from(users)
    .where(eq(users.id, claim.userId))
    .limit(1);
  // A new password since then: whoever signed in knew the old one.
  if (!user || user.sessionVersion !== claim.sessionVersion) return "expired" as const;
  return { user, address: claim.address, account: user.email.trim().toLowerCase() };
}

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token");
  if (!token) return refused("missing", 200);
  const link = await resolve(token);
  if (typeof link === "string") return refused(link, 200);
  const known = await isLoginAddressKnown(STAFF_LOGIN_SCOPE, link.account, link.address);
  // The holder of the link has the account's mailbox, and the mail named
  // the address already.
  return Response.json({ state: known ? "confirmed" : "pending", address: link.address });
}

const bodySchema = z.object({ token: z.string().min(16).max(1024) });

export async function POST(request: Request) {
  const limit = await rateLimitDb(`login-address:ip:${clientIp(request)}`, 30, 15 * 60 * 1000);
  if (!limit.ok) {
    return Response.json(
      { error: "Zu viele Versuche. Bitte versuchen Sie es später erneut.", code: "RATE_LIMITED" },
      { status: 429 },
    );
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return refused("invalid", 400);

  const link = await resolve(parsed.data.token);
  if (link === "invalid") return refused("invalid", 404);
  if (link === "expired") return refused("expired", 410);

  // Pressed twice, or the person got in from there meanwhile: nothing to do.
  if (await isLoginAddressKnown(STAFF_LOGIN_SCOPE, link.account, link.address)) {
    return Response.json({ state: "confirmed", address: link.address });
  }
  if (!(await rememberLoginAddress(STAFF_LOGIN_SCOPE, link.account, link.address))) {
    return Response.json(
      { error: "Das hat nicht geklappt. Bitte versuchen Sie es erneut.", code: "INTERNAL" },
      { status: 500 },
    );
  }
  await recordEvent(
    { user: link.user, via: "email_link" },
    {
      action: "auth.login_address_confirmed",
      restaurantId: null,
      organisationId: link.user.orgId,
      entity: { type: "user", id: link.user.id, label: personName(link.user) },
    },
  );
  return Response.json({ state: "confirmed", address: link.address });
}
