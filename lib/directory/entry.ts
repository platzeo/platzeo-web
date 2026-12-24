/** What the directory shows of a restaurant, listed or not. Pure: the settings page previews its draft with it. */
import type { restaurants } from "@/lib/db/schema";
import { directoryPictures } from "@/lib/directory/cuisines";
import { postalAddress, townOf } from "@/lib/directory/towns";

type Row = Pick<
  typeof restaurants.$inferSelect,
  | "id"
  | "slug"
  | "name"
  | "description"
  | "address"
  | "city"
  | "country"
  | "federalState"
  | "phone"
  | "heroImageUrl"
  | "cuisines"
  | "directoryText"
  | "directoryImages"
  | "menuUrl"
  | "confirmationMode"
  | "requestModeAbovePartySize"
>;

export function directoryEntry(row: Row) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    ...postalAddress(row),
    town: townOf(row) ?? { name: "", slug: "" },
    country: (row.country ?? "DE").toUpperCase(),
    /** What `loadOpening` (lib/closures.ts) needs besides the id. */
    place: { address: row.address, city: row.city, country: row.country, federalState: row.federalState },
    phone: (row.phone ?? "").trim() || null,
    cuisines: row.cuisines,
    text: (row.directoryText ?? "").trim() || (row.description ?? "").trim() || null,
    pictures: directoryPictures(row),
    menuUrl: (row.menuUrl ?? "").trim() || null,
    confirmationMode: row.confirmationMode,
    requestModeAbovePartySize: row.requestModeAbovePartySize,
  };
}

export type DirectoryEntry = ReturnType<typeof directoryEntry>;
