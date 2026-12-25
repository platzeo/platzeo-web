/** Who the guest buys from: the business of the Impressum, else the restaurant. Pure. */
import type { restaurants } from "@/lib/db/schema";
import { formatRestaurantAddress } from "@/lib/restaurant-address";

export type Seller = Pick<typeof restaurants.$inferSelect, "name" | "address" | "city" | "phone" | "email" | "impressum">;

export const sellerName = ({ name, impressum }: Pick<Seller, "name" | "impressum">): string => impressum?.legalName || name;

export type SellerParts = { name: string; address: string; phone: string; email: string };

/** What is not known is empty. */
export function sellerParts(r: Seller): SellerParts {
  const i = r.impressum;
  return {
    name: sellerName(r),
    address: i?.legalName
      ? [i.street, [i.postalCode, i.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")
      : (formatRestaurantAddress(r.address, r.city) ?? ""),
    phone: i?.phone || r.phone || "",
    email: i?.email || r.email || "",
  };
}

/** Name, address and how to reach them, in one line. */
export function sellerLine(r: Seller): string {
  const { name, address } = sellerParts(r);
  const contact = r.impressum?.phone || r.impressum?.email || r.phone || r.email;
  return [name, name === r.name ? null : r.name, address, contact].filter(Boolean).join(", ");
}
