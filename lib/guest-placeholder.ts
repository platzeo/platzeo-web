/**
 * Guests without an e-mail address.
 *
 * `guests.email` is required and unique per restaurant, so a guest who gave
 * no address still needs a value there. These helpers produce and recognise
 * that value. It lives under the reserved top-level domain `.invalid`
 * (RFC 2606), which can never receive mail and belongs to nobody.
 *
 *  - Walk-ins are anonymous: every walk-in of a restaurant points at one
 *    shared guest row instead of creating a new one each time.
 *  - A caller who leaves only a name and a phone number gets a row keyed by
 *    that phone number, so the next call finds the same guest again.
 *
 * Nothing may send mail to such an address (`lib/email/transport.ts` refuses)
 * and the admin never shows it.
 *
 * No imports, so client components can use it.
 */

export const PLACEHOLDER_EMAIL_DOMAIN = "platzeo.invalid";

/** Addresses the walk-in dialogs made up before this module existed. */
const LEGACY_WALKIN_DOMAIN = "walkin.platzeo.de";

export const WALKIN_GUEST_EMAIL = `walk-in@${PLACEHOLDER_EMAIL_DOMAIN}`;
export const WALKIN_GUEST_FIRST_NAME = "Walk-in";
export const WALKIN_GUEST_LAST_NAME = "";

/**
 * Deleting a guest keeps the reservations for the statistics and takes the
 * person out of them: they then point at this one row per restaurant
 * (DELETE /api/admin/guests/[id]). It is nobody, so the guest list hides it.
 */
export const DELETED_GUEST_EMAIL = `geloeschter-gast@${PLACEHOLDER_EMAIL_DOMAIN}`;
export const DELETED_GUEST_FIRST_NAME = "Gelöschter Gast";
export const DELETED_GUEST_LAST_NAME = "";

/** True for an address that stands for "no address". */
export function isPlaceholderEmail(email: string | null | undefined): boolean {
  if (!email) return true;
  const domain = email.trim().toLowerCase().split("@").pop() ?? "";
  return (
    domain === PLACEHOLDER_EMAIL_DOMAIN ||
    domain.endsWith(".invalid") ||
    domain === LEGACY_WALKIN_DOMAIN
  );
}

/** True for the made-up address of an anonymous walk-in (old or new form). */
export function isWalkInEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const value = email.trim().toLowerCase();
  return value === WALKIN_GUEST_EMAIL || value.endsWith(`@${LEGACY_WALKIN_DOMAIN}`);
}

/** True for the row that stands in for deleted guests. */
export function isDeletedGuestEmail(email: string | null | undefined): boolean {
  return !!email && email.trim().toLowerCase() === DELETED_GUEST_EMAIL;
}

/**
 * True for a guest row that several people share (all walk-ins, all deleted
 * guests). Such a row is not a person: it has no profile to edit, export or
 * delete.
 */
export function isSharedGuestEmail(email: string | null | undefined): boolean {
  return isWalkInEmail(email) || isDeletedGuestEmail(email);
}

/** The address to show: empty for a placeholder. */
export function displayEmail(email: string | null | undefined): string {
  return isPlaceholderEmail(email) ? "" : (email ?? "");
}

/**
 * The stored address of a guest known by name and phone number only. Number
 * and name together make it stable: the same caller is found again, and two
 * people who share a number (an office line) stay two guests.
 */
export function phoneOnlyGuestEmail(
  phone: string,
  firstName: string,
  lastName: string,
): string | null {
  const trimmed = phone.trim();
  let digits = trimmed.replace(/\D/g, "");
  if (trimmed.startsWith("+")) digits = `00${digits}`;
  if (digits.startsWith("0049")) digits = `0${digits.slice(4)}`;
  if (digits.length < 5) return null;
  return `tel-${digits.slice(0, 20)}-${nameKey(firstName, lastName)}@${PLACEHOLDER_EMAIL_DOMAIN}`;
}

/**
 * A name as part of such an address: "meier-anna". A name in another script
 * (Иван Петров) has nothing left in Latin letters and gets a short hash, so
 * two different names never become one guest.
 */
export function nameKey(firstName: string, lastName: string): string {
  const full = `${lastName} ${firstName}`.toLowerCase();
  const latin = full
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  const otherScript = /[^\P{L}\p{Script=Latin}]/u.test(full);
  return [latin, otherScript ? shortHash(full.normalize("NFC").replace(/\s+/g, " ").trim()) : ""].filter(Boolean).join("-") || "gast";
}

/** FNV-1a twice with different starts: enough to tell names apart, no secret. */
function shortHash(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ text.charCodeAt(i), 0x01000193);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}
