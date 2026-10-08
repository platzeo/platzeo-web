/**
 * Search in the card list. A role without `loyalty.export` gets cards whose
 * e-mail address and phone number are null, so nothing here may assume a
 * field is a string.
 */
export interface SearchableCard {
  cardNumber: string;
  firstName: string | null;
  lastName: string | null;
  email?: string | null;
  phone?: string | null;
  adminNotes?: string | null;
}

/** Every word of the query has to appear somewhere in what the row shows. */
export function matchesCard(card: SearchableCard, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = [card.cardNumber, card.firstName, card.lastName, card.email, card.phone, card.adminNotes]
    .map((v) => (v ?? "").toLowerCase())
    .join("\n");
  // A card number is also found when it is typed without its dashes.
  const compact = card.cardNumber.replace(/-/g, "").toLowerCase();
  return words.every((w) => {
    if (haystack.includes(w)) return true;
    const bare = w.replace(/-/g, "");
    return bare.length > 0 && compact.includes(bare);
  });
}
