/**
 * One line for a restaurant's address in mails and on guest pages.
 *
 * The profile has a free "Adresse" field next to the city. Many owners type
 * the whole address there ("Kirchgasse 3, 65185 Wiesbaden"), and appending
 * the city again gave "…, 65185 Wiesbaden, Wiesbaden". The city is only added
 * when the address does not already name it.
 */
export function formatRestaurantAddress(
  address: string | null | undefined,
  city: string | null | undefined,
): string {
  const a = (address ?? "").trim().replace(/,\s*$/, "");
  const c = (city ?? "").trim();
  if (!a) return c;
  if (!c) return a;
  return a.toLocaleLowerCase("de-DE").includes(c.toLocaleLowerCase("de-DE")) ? a : `${a}, ${c}`;
}
