// Whether a mail can reach the guest of a reservation, for the admin.
//
// A role without `guests.read` gets the guest's name and nothing else, so
// the page could not know that confirming or cancelling sends a mail and
// asked "Reservierung stornieren?" without saying so (LT-002). The answer
// now says whether there is an address, not which.

import { isPlaceholderEmail } from "@/lib/guest-placeholder";

/** The guest as the caller may see it, plus `hasEmail`. */
export function withMailFlag<S extends object>(
  shown: S | null,
  stored: { email: string | null } | null,
): (S & { hasEmail: boolean }) | null {
  if (!shown) return null;
  return { ...shown, hasEmail: !!stored && !isPlaceholderEmail(stored.email) };
}
