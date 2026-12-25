/**
 * What staff type into the one field "Gast" while the phone is at their ear:
 * a name, a number, or both ("Anna Schmidt 0611 12345"). No imports, the
 * form and the search share it.
 */
export function splitGuestText(text: string): { name: string; phone: string } {
  const value = text.trim().replace(/\s+/g, " ");
  // A run of digits with what people write between them. Three digits are
  // enough to look for a number; an address keeps its digits.
  const match = /(?:^|\s)((?:\+|\(?0|\d)[\d\s()/.-]*)(?=\s|$)/.exec(value);
  if (!match || match[1].replace(/\D/g, "").length < 3) return { name: value, phone: "" };
  const name = `${value.slice(0, match.index)} ${value.slice(match.index + match[0].length)}`;
  return { name: name.trim().replace(/\s+/g, " ").replace(/,$/, ""), phone: match[1].trim() };
}
