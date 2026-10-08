import type { Ctx } from "./context";
import { applyCredentialDefaults, seedApiKeys, seedGuestAccounts, seedOAuth, seedStaffApp } from "./accounts";
import {
  finishGuests,
  seedAlteMuehleScenarios,
  seedBulkReservations,
  seedGuests,
  seedHafenkuecheScenarios,
  seedLightReservations,
  seedQuotaMonth,
  seedTodayBasics,
} from "./bookings";
import {
  seedAllEvents,
  seedAllResources,
  seedBookingEvents,
  seedLoyalty,
  seedStripeEvents,
  seedSubscriptionExtras,
  seedWebhooks,
} from "./extras";
import { createVenue, occupySeatedTables, seedAlteMuehleFloor, seedHafenkuecheFloor, seedSmallFloors, type Venue } from "./floor";
import { seedOrganisations, seedRestaurants, seedUsers } from "./world";

/**
 * Fills ctx.rows with the whole test world. Pure: no database access, so
 * the same function can back the seed, LOGINS.md and helper scripts.
 */
export function buildWorld(ctx: Ctx) {
  seedOrganisations(ctx);
  const defs = seedRestaurants(ctx);
  seedUsers(ctx);

  const venues = new Map<string, Venue>();
  for (const def of defs) venues.set(def.key, createVenue(def));
  const venue = (key: string) => venues.get(key)!;

  // Floors
  seedAlteMuehleFloor(ctx, venue("alte-muehle"));
  seedHafenkuecheFloor(ctx, venue("hafenkueche"));
  seedSmallFloors(ctx, venues);

  // Guests (zum-loewen is in setup and stays empty)
  seedGuests(ctx, venue("alte-muehle"), 44);
  seedGuests(ctx, venue("hafenkueche"), 36);
  seedGuests(ctx, venue("weinstube-rebstock"), 20);
  seedGuests(ctx, venue("biergarten-am-see"), 14);
  seedGuests(ctx, venue("green-fork"), 20);
  seedGuests(ctx, venue("cafe-morgenrot"), 18);
  seedGuests(ctx, venue("eiscafe-venezia"), 18);
  seedGuests(ctx, venue("grillhaus-feuerstelle"), 10);
  seedGuests(ctx, venue("bistro-morgenstund"), 8);
  seedGuests(ctx, venue("pizzeria-vesuvio"), 10);

  // Reservations. Scenarios go first so they get the tables they name.
  seedAlteMuehleScenarios(ctx, venue("alte-muehle"));
  seedBulkReservations(ctx, venue("alte-muehle"), { pastDays: 150, pastCount: 640, futureDays: 45, futureCount: 110 });

  seedHafenkuecheScenarios(ctx, venue("hafenkueche"));
  seedBulkReservations(ctx, venue("hafenkueche"), {
    pastDays: 150,
    pastCount: 480,
    futureDays: 40,
    futureCount: 80,
    occasions: ["Geburtstag", "Date", "Feierabend"],
  });

  for (const key of ["weinstube-rebstock", "biergarten-am-see", "green-fork"]) seedTodayBasics(ctx, venue(key));
  seedBulkReservations(ctx, venue("weinstube-rebstock"), { pastDays: 90, pastCount: 140, futureDays: 30, futureCount: 30 });
  seedBulkReservations(ctx, venue("biergarten-am-see"), { pastDays: 120, pastCount: 90, futureDays: 10, futureCount: 6 });
  seedBulkReservations(ctx, venue("green-fork"), {
    pastDays: 120,
    pastCount: 180,
    futureDays: 30,
    futureCount: 40,
    occasions: ["Birthday", "Anniversary", "Business dinner"],
    notes: ["Window table if possible.", "One guest is gluten-free.", "We might be ten minutes late.", "Bringing a small dog."],
  });

  seedQuotaMonth(ctx, venue("cafe-morgenrot"), 50);
  seedQuotaMonth(ctx, venue("eiscafe-venezia"), 62);

  for (const key of ["grillhaus-feuerstelle", "bistro-morgenstund", "pizzeria-vesuvio"]) seedTodayBasics(ctx, venue(key));
  seedLightReservations(ctx, venue("grillhaus-feuerstelle"), { past: 40, future: 8 });
  seedLightReservations(ctx, venue("bistro-morgenstund"), { past: 14, future: 6 });
  seedLightReservations(ctx, venue("pizzeria-vesuvio"), { past: 22, future: 8 });

  finishGuests(ctx);

  // Accounts link to guest rows, loyalty cards link to accounts and visits.
  seedGuestAccounts(ctx, venues);
  seedLoyalty(ctx, venues);
  seedAllEvents(ctx, venues);
  seedAllResources(ctx, venues);

  seedApiKeys(ctx);
  seedOAuth(ctx);
  seedStaffApp(ctx);
  applyCredentialDefaults(ctx);
  seedWebhooks(ctx);

  seedBookingEvents(ctx, venue("alte-muehle"), 260);
  seedBookingEvents(ctx, venue("hafenkueche"), 160);
  seedBookingEvents(ctx, venue("green-fork"), 60);

  seedStripeEvents(ctx);
  seedSubscriptionExtras(ctx);

  // Every reservation exists now: a table with a seated party is occupied.
  occupySeatedTables(ctx);

  listStableIds(ctx, venues);

  return { venues };
}

/** Ids that tests are likely to need, for the "Stable ids" part of LOGINS.md. */
function listStableIds(ctx: Ctx, venues: Map<string, Venue>) {
  const { manifest, rows } = ctx;
  const reservationById = new Map(rows.reservations.map((r) => [r.id, r]));

  for (const key of ["alte-muehle", "hafenkueche"]) {
    const venue = venues.get(key)!;
    for (const [scenario, id] of venue.reservationIds) {
      // Bulk rows (past-12, future-3 …) are not individually interesting.
      if (/^(past|future)-\d+$/.test(scenario)) continue;
      const r = reservationById.get(id);
      if (!r) continue;
      const table = venue.tables.find((t) => t.id === r.tableId)?.name ?? "no table";
      manifest.ids.push({
        group: `Scenario reservations · ${key}`,
        label: scenario,
        id,
        note: `${r.date} ${r.time}, ${r.partySize} guests, ${r.status}, ${r.source}, ${table}`,
      });
    }
    for (const t of venue.tables) {
      manifest.ids.push({
        group: `Tables · ${key}`,
        label: t.name,
        id: t.id,
        note: `${t.min}–${t.max} seats${t.online ? "" : ", not bookable online"}${t.usable ? "" : ", maintenance"}`,
      });
    }
    for (const person of ["anna.schmidt", "max.mustermann", "bjoern.grosskreutz", "markup.probe"]) {
      const guest = venue.guestByKey.get(person);
      if (guest) manifest.ids.push({ group: "Guests", label: `${key} · ${guest.email}`, id: guest.id });
    }
  }
}
