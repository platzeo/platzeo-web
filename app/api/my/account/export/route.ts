import { requireGuestAuth } from "@/lib/guest-auth";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { exportAccount } from "../../_lib/account-data";
import { claimGuestRecords } from "../../_lib/link-records";

/**
 * GET /api/my/account/export
 *
 * The signed-in guest's own data as a JSON file: the account and, per
 * restaurant, reservations, loyalty cards with their history, event sign-ups,
 * activity bookings, places on the waitlist and payments (see app/api/my/_lib/account-export.ts for what is
 * and is not in it). Keys and file name are German, or English for an
 * account whose language is English.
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

  // The file covers every restaurant that holds a guest row under the
  // account's proven address, however and whenever the guest signed in.
  await claimGuestRecords(user.id);
  const file = await exportAccount(user.id);
  if (!file) return Response.json({ error: "not_found" }, { status: 404 });

  return new Response(JSON.stringify(file.data, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file.fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}
