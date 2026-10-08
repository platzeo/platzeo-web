import { requireGuestAuth } from "@/lib/guest-auth";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { todayStr } from "@/lib/dates";
import { exportAccount } from "../../_lib/account-data";

/**
 * GET /api/my/account/export
 *
 * The signed-in guest's own data as a JSON file: the account and, per
 * restaurant, reservations, loyalty cards with their history, event sign-ups
 * and activity bookings (see app/api/my/_lib/account-data.ts for what is and
 * is not in it).
 */
export async function GET() {
  const [user, err] = await requireGuestAuth();
  if (err) return err;

  // The file is built from many queries; ten an hour is plenty for a person.
  const rl = await rateLimitDb(`my:export:${user.id}`, 10, 60 * 60_000);
  if (!rl.ok) {
    return Response.json(
      { error: "too_many_requests" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfter) } },
    );
  }

  const data = await exportAccount(user.id);
  if (!data) return Response.json({ error: "not_found" }, { status: 404 });

  return new Response(JSON.stringify(data, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="platzeo-meine-daten-${todayStr()}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
