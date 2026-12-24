/**
 * Which guest a row belongs to, and what it adds to them. By e-mail address,
 * then by phone number. A phone number alone is not enough: a couple and an
 * office share one, so the names may not contradict each other, and a guest
 * who already has another address stays somebody else. A row that fits two
 * guests equally well belongs to neither. What is left as two guests shows
 * up as a possible duplicate in the profile.
 *
 * Nothing that is stored is changed. Empty fields are filled, notes are
 * added below the ones there are.
 */
import { isPlaceholderEmail, isSharedGuestEmail, nameKey, phoneOnlyGuestEmail, PLACEHOLDER_EMAIL_DOMAIN } from "@/lib/guest-placeholder";
import type { GoodRow, RowGuest } from "./rows";
import { MAX_NOTES } from "./rows";
import { foldName, namesAgree, phoneKey } from "./values";

export type KnownGuest = {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  notes: string | null;
};
export type GuestPatch = Partial<Pick<KnownGuest, "firstName" | "lastName" | "email" | "phone" | "notes">>;

/** The guests of one restaurant, found by address and by phone number. */
export class GuestIndex {
  private byId = new Map<string, KnownGuest>();
  private byEmail = new Map<string, string>();
  private byPhone = new Map<string, Set<string>>();

  constructor(guests: Iterable<KnownGuest> = []) {
    for (const guest of guests) this.put(guest);
  }

  put(guest: KnownGuest): void {
    this.drop(guest.id);
    // All walk-ins and all deleted guests share a row: that is nobody.
    if (isSharedGuestEmail(guest.email)) return;
    this.byId.set(guest.id, guest);
    this.byEmail.set(guest.email.toLowerCase(), guest.id);
    const phone = phoneKey(guest.phone);
    if (phone) this.byPhone.set(phone, (this.byPhone.get(phone) ?? new Set()).add(guest.id));
  }

  drop(id: string): void {
    const old = this.byId.get(id);
    if (!old) return;
    this.byId.delete(id);
    this.byEmail.delete(old.email.toLowerCase());
    this.byPhone.get(phoneKey(old.phone))?.delete(id);
  }

  find(row: GoodRow): KnownGuest | null {
    const fits = this.candidates(row);
    return fits.length === 1 ? fits[0] : null;
  }

  /** The row fits several guests: it becomes a new one, perhaps a duplicate. */
  isAmbiguous(row: GoodRow): boolean {
    return this.candidates(row).length > 1;
  }

  private candidates({ guest, reservation, line }: GoodRow): KnownGuest[] {
    const known = this.byEmail.get(guest.email ?? standInEmail({ guest, reservation, line }));
    if (known) return [this.byId.get(known)!];
    const same = [...(this.byPhone.get(phoneKey(guest.phone)) ?? [])]
      .map((id) => this.byId.get(id)!)
      .filter((g) => namesAgree(g, guest) && (!guest.email || isPlaceholderEmail(g.email)));
    // "Anna Schmidt" is Anna Schmidt also when there is an "A. Schmidt".
    const name = foldName(guest.firstName + guest.lastName);
    const exact = same.filter((g) => foldName(g.firstName + g.lastName) === name);
    return exact.length > 0 ? exact : same;
  }
}

/**
 * The stored address of a guest without one: by phone number like a caller
 * (lib/guest-placeholder.ts), and for a reservation that came with a name
 * only by that name and the visit, so the same file finds it again.
 */
export function standInEmail(row: GoodRow): string {
  const { firstName, lastName, phone } = row.guest;
  const byPhone = phoneOnlyGuestEmail(phone, firstName, lastName);
  if (byPhone) return byPhone;
  const visit = `${row.reservation?.date ?? ""}-${row.reservation?.time ?? ""}`.replace(":", "");
  return `import-${visit}-${nameKey(firstName, lastName)}@${PLACEHOLDER_EMAIL_DOMAIN}`;
}

const squash = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/** What the row adds to a guest we know; empty when it adds nothing. */
export function additions(known: KnownGuest, guest: RowGuest): GuestPatch {
  const patch: GuestPatch = {};
  if (!known.firstName.trim()) patch.firstName = guest.firstName;
  // "Schmidt" as the only name may be the last name of the other.
  if (!known.lastName.trim() && guest.lastName && foldName(known.firstName) === foldName(guest.firstName)) {
    patch.lastName = guest.lastName;
  }
  if (guest.email && isPlaceholderEmail(known.email)) patch.email = guest.email;
  if (!known.phone?.trim() && guest.phone) patch.phone = guest.phone;
  if (guest.notes && !squash(known.notes ?? "").includes(squash(guest.notes))) {
    const notes = known.notes?.trim() ? `${known.notes}\n${guest.notes}` : guest.notes;
    if (notes.length <= MAX_NOTES) patch.notes = notes;
  }
  return patch;
}
