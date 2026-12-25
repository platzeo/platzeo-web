/**
 * Every change in the admin, the platform and billing leaves an entry in the
 * activity log. This finds a new route that forgot it by reading the source,
 * so it says so in the quick checks. What the entries contain is tested in
 * tests/api/events-audit.api.test.ts.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { ROUTE_MANIFEST } from "@/lib/permissions/route-manifest";
import { WEB_DIR } from "../../scripts/test-env.mjs";

it("every write route of the admin, the platform and billing is hooked or listed as deliberately not logged", () => {
  // Writes that change nothing worth an entry.
  const NOT_LOGGED = new Set([
    "POST /api/admin/loyalty/cards/[id]/resend-email", // sends a mail, changes nothing
    "POST /api/admin/loyalty/scan", // looks a card up
    "POST /api/admin/import", // a file waits, nothing is imported yet
    "DELETE /api/admin/import/[id]", // throws that file away
    "POST /api/admin/import/[id]/check", // says what the import would do
    "POST /api/admin/import/[id]/start", // the job records it with its numbers (lib/import/job.ts)
    "POST /api/admin/guests/[id]/merge", // recorded in lib/guests/merge.ts
    "POST /api/admin/reservations/[id]/change-request", // recorded in lib/guest-change
    "DELETE /api/admin/waitlist/[id]", // these three are recorded in lib/waitlist
    "POST /api/admin/waitlist/[id]/offer",
    "DELETE /api/admin/waitlist/[id]/offer",
    "POST /api/admin/custom-domain/check", // looks at the DNS entry; a change it finds is recorded in lib/custom-domain
    "POST /api/admin/settings/guest-texts/preview", // shows the mail, or sends it to the person who asks
    "POST /api/admin/events/check-in", // recorded in lib/tickets/arrival.ts
    "POST /api/admin/events/[id]/cancel", // recorded in lib/tickets/call-off.ts
    "POST /api/admin/vouchers", // recorded in lib/vouchers/sell.ts
    "POST /api/admin/vouchers/search", // both only read; a POST keeps codes out of the log of the web server
    "POST /api/admin/vouchers/lookup",
    "POST /api/admin/reservation-series", // every date is recorded in lib/reservation-create.ts
    "POST /api/admin/me/restaurant", // switches the caller's own active restaurant
    "POST /api/admin/webhooks/[id]/test", // sends a test request, changes nothing
    "POST /api/admin/events/image", // stores a picture; the event that takes it is logged when it is saved
    "POST /api/admin/resources/image",
    "POST /api/admin/directory/image",
    "POST /api/admin/support/tickets", // a ticket lives in the helpdesk, which keeps its own history
    "POST /api/admin/support/tickets/[id]",
    "PATCH /api/admin/support/tickets/[id]",
    "PUT /api/admin/staff-app/push/token", // device plumbing
    "DELETE /api/admin/staff-app/push/token",
    "PATCH /api/admin/staff-app/push/preferences", // a device's own notification settings
    "POST /api/billing/plan/preview", // a preview
    "POST /api/billing/sync", // the state change it causes is recorded where it is applied
    "POST /api/billing/webhook", // recorded where the state changes (lib/billing)
    "POST /api/platform/documentation/articles", // help content of the platform, no tenant data
    "PUT /api/platform/documentation/articles/[id]",
    "DELETE /api/platform/documentation/articles/[id]",
    "POST /api/platform/documentation/categories",
    "PUT /api/platform/documentation/categories/[id]",
    "DELETE /api/platform/documentation/categories/[id]",
  ]);

  const missing: string[] = [];
  const files = new Map<string, string>();
  for (const entry of ROUTE_MANIFEST) {
    if (entry.method === "GET") continue;
    const key = `${entry.method} ${entry.path}`;
    if (NOT_LOGGED.has(key)) continue;
    const file = join(WEB_DIR, "app", ...entry.path.split("/").filter(Boolean), "route.ts");
    if (!files.has(file)) files.set(file, readFileSync(file, "utf8"));
    const source = files.get(file)!;
    // The route records itself, or hands over to a helper that does.
    // (`by: ctx` hands the actor to a lib function that records, e.g. issueCard.)
    if (!/record(Event|Events|Reservation\w+|AccessEvent|\w*Audit\w*)\(|@\/lib\/events|@\/lib\/api-v1-(reservations|webhooks)|@\/lib\/custom-domain"|\bby: ctx\b/.test(source)) missing.push(key);
  }
  expect(missing, "these write methods neither record an event nor are listed as not logged").toEqual([]);
});
