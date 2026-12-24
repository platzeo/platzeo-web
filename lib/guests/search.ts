/**
 * Finding a guest while somebody types: by name, address or number, in any
 * spelling (lib/search.ts). The names that begin with what was typed come
 * first, then who was here most.
 */
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { guests } from "@/lib/db/schema";
import { splitGuestText } from "@/lib/guest-text";
import { DELETED_GUEST_EMAIL, WALKIN_GUEST_EMAIL, displayEmail, isSharedGuestEmail } from "@/lib/guest-placeholder";
import { historiesOf } from "@/lib/guests/shown";
import { matchesSearch, parseSearch } from "@/lib/search";

const LIMIT = 8;
/** So many matches are looked at closely: a single letter matches thousands. */
const CANDIDATES = 200;

export async function searchGuests(restaurantId: string, text: string) {
  const { name, phone } = splitGuestText(text.slice(0, 100));
  const byName = parseSearch(name);
  const byPhone = parseSearch(phone);
  if (byName.empty && byPhone.empty) return [];

  const everybody = await db
    .select({ id: guests.id, firstName: guests.firstName, lastName: guests.lastName, email: guests.email, phone: guests.phone })
    .from(guests)
    .where(and(eq(guests.restaurantId, restaurantId), notInArray(guests.email, [WALKIN_GUEST_EMAIL, DELETED_GUEST_EMAIL])));
  const begins = (g: { firstName: string; lastName: string }) =>
    !byName.empty &&
    byName.tokens.every((t) =>
      `${g.firstName} ${g.lastName}`.split(/[\s-]+/).some((word) => {
        const [folded] = parseSearch(word).tokens;
        return !!folded && (folded.plain.startsWith(t.plain) || folded.german.startsWith(t.german));
      }),
    );
  const matches = everybody
    .filter((g) => !isSharedGuestEmail(g.email))
    .filter((g) => matchesSearch(byName, [g.firstName, g.lastName, displayEmail(g.email)]) && matchesSearch(byPhone, [], g.phone))
    .map((g) => ({ id: g.id, begins: begins(g) }))
    .sort((a, b) => Number(b.begins) - Number(a.begins))
    .slice(0, CANDIDATES);
  if (matches.length === 0) return [];

  const histories = await historiesOf(restaurantId, matches.map((g) => g.id));
  const visits = (id: string) => histories.get(id)?.visits ?? 0;
  const best = matches
    .sort((a, b) => Number(b.begins) - Number(a.begins) || visits(b.id) - visits(a.id))
    .slice(0, LIMIT)
    .map((g) => g.id);
  const rows = await db
    .select({
      id: guests.id,
      firstName: guests.firstName,
      lastName: guests.lastName,
      email: guests.email,
      phone: guests.phone,
      noShowCount: guests.noShowCount,
      vip: guests.vip,
      allergies: guests.allergies,
      notes: guests.notes,
    })
    .from(guests)
    .where(inArray(guests.id, best))
    .orderBy(sql`array_position(${sql.param(best)}::uuid[], ${guests.id})`);
  return rows.map((g) => ({
    ...g,
    email: displayEmail(g.email),
    visits: visits(g.id),
    lastVisit: histories.get(g.id)?.lastVisit ?? null,
  }));
}

export type FoundGuest = Awaited<ReturnType<typeof searchGuests>>[number];
