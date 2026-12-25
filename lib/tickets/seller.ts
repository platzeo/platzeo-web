/** Who the guest buys from: the business of the Impressum, else the restaurant. Pure. */
import type { restaurants } from "@/lib/db/schema";
import { formatRestaurantAddress } from "@/lib/restaurant-address";

export type Seller = Pick<typeof restaurants.$inferSelect, "name" | "address" | "city" | "phone" | "email" | "impressum">;

export const sellerName = ({ name, impressum }: Pick<Seller, "name" | "impressum">): string => impressum?.legalName || name;

/** Name, address and how to reach them, in one line. */
export function sellerLine(r: Seller): string {
  const i = r.impressum;
  const address = i?.legalName
    ? [i.street, [i.postalCode, i.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")
    : formatRestaurantAddress(r.address, r.city);
  const contact = i?.phone || i?.email || r.phone || r.email;
  const name = sellerName(r);
  return [name, name === r.name ? null : r.name, address, contact].filter(Boolean).join(", ");
}
