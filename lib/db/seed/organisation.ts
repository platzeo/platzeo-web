import type { Ctx } from "./context";
import { orgId } from "./world";

/**
 * Who owns which organisation (decision B18). Runs after the world and the
 * billing seed, on their rows, so the two do not have to know the rule.
 *
 * Whoever signs up owns the organisation: account role `org_owner`,
 * `users.org_id` set, and owner of the restaurants by membership. The seed's
 * customers were written as restaurant owners, so the same rule as migration
 * 0054 is applied here, and one step further: a person who owns every
 * restaurant of an organisation that has no owner is the one who signed up,
 * also when there are two restaurants.
 *
 * Left as they are, on purpose:
 *  - organisations that have an organisation owner already (kette, pro,
 *    other): their restaurant owners stay restaurant owners;
 *  - "limit" (Zwei Stuben): two restaurants and no organisation owner, the
 *    shape migration 0054 leaves for the platform admin. The platform's
 *    organisation page lists it as "Kein Organisationsinhaber";
 *  - accounts with a platform role, and zum-loewen, which has no
 *    organisation at all.
 */
const LEFT_WITHOUT_OWNER = new Set([orgId("limit")]);

export function seedOrganisationOwners(ctx: Ctx) {
  const { rows, manifest } = ctx;

  const restaurantsOf = new Map<string, string[]>();
  for (const r of rows.restaurants) {
    if (!r.orgId || !r.id) continue;
    restaurantsOf.set(r.orgId, [...(restaurantsOf.get(r.orgId) ?? []), r.id]);
  }
  const owned = new Set(rows.users.filter((u) => u.role === "org_owner" && u.orgId).map((u) => u.orgId!));

  const raised: string[] = [];
  for (const org of rows.organisations) {
    const id = org.id!;
    const restaurantIds = restaurantsOf.get(id) ?? [];
    if (restaurantIds.length === 0 || owned.has(id) || LEFT_WITHOUT_OWNER.has(id)) continue;

    // People who own every restaurant of the organisation by membership.
    const ownerOf = new Map<string, Set<string>>();
    for (const m of rows.userRestaurants) {
      if (m.role !== "restaurant_owner" || m.customRoleId || !restaurantIds.includes(m.restaurantId)) continue;
      ownerOf.set(m.userId, (ownerOf.get(m.userId) ?? new Set()).add(m.restaurantId));
    }
    for (const [userId, theirs] of ownerOf) {
      if (theirs.size !== restaurantIds.length) continue;
      const user = rows.users.find((u) => u.id === userId);
      if (!user || user.role === "platform_admin" || user.role === "platform_support" || user.role === "org_owner") continue;
      user.role = "org_owner";
      user.orgId = id;
      const listed = manifest.users.find((u) => u.id === userId);
      if (listed) {
        listed.role = "org_owner";
        listed.note = `${listed.note} Signed up, so owns the organisation (account role org_owner) and its ${
          restaurantIds.length === 1 ? "restaurant" : `${restaurantIds.length} restaurants`
        } by membership${restaurantIds.length === 1 ? ": lands in the restaurant after login, sees no organisation entry" : ""}.`;
        raised.push(listed.email);
      }
    }
  }

  const without = rows.organisations
    .filter((o) => (restaurantsOf.get(o.id!) ?? []).length > 0)
    .filter((o) => !rows.users.some((u) => u.orgId === o.id && u.role === "org_owner"))
    .map((o) => o.name);

  manifest.facts.push(
    {
      group: "Organisation owners",
      text: `Owners who signed up are organisation owners (decision B18): ${raised.join(", ")}. With one restaurant they land in its admin and see "Restaurant hinzufügen" in the sidebar; with several they land on /platform/overview.`,
    },
    {
      group: "Organisation owners",
      text: `Organisations with restaurants and no organisation owner (listed as "Kein Organisationsinhaber" on /platform/organisations, a platform admin can assign one): ${without.join(", ") || "none"}.`,
    },
  );
}
