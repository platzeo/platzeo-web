import { hashToken } from "../../security";
import { WALKIN_GUEST_EMAIL, WALKIN_GUEST_FIRST_NAME, WALKIN_GUEST_LAST_NAME } from "../../guest-placeholder";
import type { BookingSource, Ctx, ReservationStatus } from "./context";
import type { GuestRef, Venue, VenueTable } from "./floor";
import { APP_URL } from "./world";
import { addDaysStr, fixedToken, pick, pickWeighted, rng, schemaWeekday, toMinutes, toTime, uid } from "./util";

/**
 * Guests and table reservations. Past and future bulk data is generated
 * from a seeded PRNG; everything a test needs by id is an explicit scenario.
 */

// ─── Guests ─────────────────────────────────────────────────────────

interface Person {
  key: string;
  firstName: string;
  lastName: string;
  phone?: string;
  notes?: string;
  consent?: boolean;
  weight?: number;
  noShowProne?: boolean;
}

/** E-mail = `${key}@example.com`. The first two also have /my accounts. */
export const PEOPLE: Person[] = [
  { key: "anna.schmidt", firstName: "Anna", lastName: "Schmidt", phone: "+49 151 20000001", weight: 9, consent: true, notes: "Stammgast, sitzt gern am Fenster." },
  { key: "max.mustermann", firstName: "Max", lastName: "Mustermann", phone: "+49 151 20000002", weight: 8, consent: true },
  { key: "sophie.mueller", firstName: "Sophie", lastName: "Müller", phone: "+49 160 20000003", weight: 7, notes: "Laktoseintoleranz." },
  { key: "thomas.schaefer", firstName: "Thomas", lastName: "Schäfer", phone: "+49 170 20000004", weight: 6 },
  { key: "juergen.weissmueller", firstName: "Jürgen", lastName: "Weißmüller", phone: "+49 171 20000005", weight: 5, consent: true },
  {
    key: "bjoern.grosskreutz",
    firstName: "Björn",
    lastName: "Großkreutz",
    phone: "+49 172 20000006",
    weight: 3,
    noShowProne: true,
    notes: "Mehrfach nicht erschienen. Nur noch mit telefonischer Rückbestätigung reservieren.",
  },
  { key: "cagla.oeztuerk", firstName: "Çağla", lastName: "Öztürk", phone: "+49 173 20000007", weight: 4 },
  { key: "zoe.oconnor", firstName: "Zoë", lastName: "O'Connor", phone: "+353 85 2000008", weight: 3 },
  { key: "anne-sophie.mueller-luedenscheidt", firstName: "Anne-Sophie", lastName: "Müller-Lüdenscheidt", phone: "+49 174 20000009", weight: 3, consent: true },
  { key: "jose.garcia", firstName: "José", lastName: "García Fernández", phone: "+34 600 200010", weight: 2 },
  { key: "lukasz.wisniewski", firstName: "Łukasz", lastName: "Wiśniewski", phone: "+48 600 200011", weight: 2 },
  {
    key: "maximilian.hohenlohe",
    firstName: "Maximilian-Alexander Ferdinand",
    lastName: "von und zu Hohenlohe-Schillingsfürst-Waldenburg",
    phone: "+49 175 20000012",
    weight: 3,
    notes:
      "Plant eine Geburtstagsüberraschungsfeier für die Schwiegermutter – bitte am Telefon nichts verraten! Wünscht die Donaudampfschifffahrtsgesellschaftskapitänsmütze als Tischdeko.",
  },
  {
    // Markup must show up as text. If it renders bold, output is not escaped.
    key: "markup.probe",
    firstName: "<b>Fett</b>",
    lastName: '& "Söhne" <i>GmbH</i>',
    phone: "+49 176 20000013",
    weight: 2,
    notes: 'Notiz mit <u>HTML</u>, "Anführungszeichen", Apostroph\' und Zeilenumbruch:\nzweite Zeile.',
  },
  { key: "li.wu", firstName: "Li", lastName: "Wu", weight: 2 },
  {
    key: "karl-theodor.lang",
    firstName: "Dr. Karl-Theodor",
    lastName: "Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz",
    phone: "+49 177 20000015",
    weight: 2,
    notes: "Sehr langer Nachname ohne Leerzeichen, zum Testen von Umbrüchen.",
  },
  { key: "marie.koehler", firstName: "Marie", lastName: "Köhler", phone: "+49 151 20000016", weight: 4, consent: true },
  { key: "lukas.weber", firstName: "Lukas", lastName: "Weber", phone: "+49 151 20000017", weight: 4 },
  { key: "emma.fischer", firstName: "Emma", lastName: "Fischer", phone: "+49 151 20000018", weight: 4 },
  { key: "paul.wagner", firstName: "Paul", lastName: "Wagner", phone: "+49 151 20000019", weight: 3 },
  { key: "mia.becker", firstName: "Mia", lastName: "Becker", phone: "+49 151 20000020", weight: 3, consent: true },
  { key: "felix.hoffmann", firstName: "Felix", lastName: "Hoffmann", phone: "+49 151 20000021", weight: 3 },
  { key: "lena.schulz", firstName: "Lena", lastName: "Schulz", phone: "+49 151 20000022", weight: 3 },
  { key: "jonas.koch", firstName: "Jonas", lastName: "Koch", phone: "+49 151 20000023", weight: 2 },
  { key: "laura.richter", firstName: "Laura", lastName: "Richter", phone: "+49 151 20000024", weight: 2, notes: "Vegetarierin." },
  { key: "tim.klein", firstName: "Tim", lastName: "Klein", phone: "+49 151 20000025", weight: 2 },
  { key: "sarah.wolf", firstName: "Sarah", lastName: "Wolf", phone: "+49 151 20000026", weight: 2, consent: true },
  { key: "david.schroeder", firstName: "David", lastName: "Schröder", phone: "+49 151 20000027", weight: 2 },
  { key: "julia.neumann", firstName: "Julia", lastName: "Neumann", phone: "+49 151 20000028", weight: 2 },
  { key: "niklas.schwarz", firstName: "Niklas", lastName: "Schwarz", phone: "+49 151 20000029", weight: 2 },
  { key: "hannah.zimmermann", firstName: "Hannah", lastName: "Zimmermann", phone: "+49 151 20000030", weight: 2 },
  { key: "leon.braun", firstName: "Leon", lastName: "Braun", phone: "+49 151 20000031", weight: 1 },
  { key: "clara.krueger", firstName: "Clara", lastName: "Krüger", phone: "+49 151 20000032", weight: 1, notes: "Nussallergie (Haselnuss, Walnuss)." },
  { key: "elias.hofmann", firstName: "Elias", lastName: "Hofmann", phone: "+49 151 20000033", weight: 1 },
  { key: "lea.hartmann", firstName: "Lea", lastName: "Hartmann", phone: "+49 151 20000034", weight: 1 },
  { key: "noah.lange", firstName: "Noah", lastName: "Lange", phone: "+49 151 20000035", weight: 1 },
  { key: "emilia.schmitt", firstName: "Emilia", lastName: "Schmitt", phone: "+49 151 20000036", weight: 1, consent: true },
  { key: "ben.werner", firstName: "Ben", lastName: "Werner", phone: "+49 151 20000037", weight: 1 },
  { key: "johanna.krause", firstName: "Johanna", lastName: "Krause", phone: "+49 151 20000038", weight: 1 },
  { key: "finn.meier", firstName: "Finn", lastName: "Meier", phone: "+49 151 20000039", weight: 1 },
  { key: "charlotte.lehmann", firstName: "Charlotte", lastName: "Lehmann", phone: "+49 151 20000040", weight: 1 },
  { key: "oskar.schmid", firstName: "Oskar", lastName: "Schmid", phone: "+49 151 20000041", weight: 1 },
  { key: "ewa.kowalska", firstName: "Ewa", lastName: "Kowalska", weight: 1 },
  { key: "giovanni.distefano", firstName: "Giovanni", lastName: "Di Stefano", phone: "+39 333 2000043", weight: 1 },
  { key: "amelie.vogel", firstName: "Amelie", lastName: "Vogel", phone: "+49 151 20000044", weight: 1 },
];

export function guestEmail(personKey: string): string {
  return `${personKey}@example.com`;
}

/** Adds the first `count` people as guests of the venue. */
export function seedGuests(ctx: Ctx, venue: Venue, count: number) {
  const rand = rng(`guests:${venue.key}`);
  PEOPLE.slice(0, count).forEach((p) => {
    const id = uid("guest", venue.key, p.key);
    const createdAt = ctx.clock.at(-Math.min(venue.def.ageDays, 30 + Math.floor(rand() * 300)), "12:00");
    ctx.rows.guests.push({
      id,
      restaurantId: venue.id,
      firstName: p.firstName,
      lastName: p.lastName,
      email: guestEmail(p.key),
      phone: p.phone ?? "",
      notes: p.notes ?? null,
      marketingConsent: p.consent ?? false,
      // Recomputed from the generated reservations in finishGuests().
      noShowCount: 0,
      createdAt,
      updatedAt: createdAt,
    });
    const ref: GuestRef = {
      id,
      key: p.key,
      email: guestEmail(p.key),
      firstName: p.firstName,
      lastName: p.lastName,
      weight: p.weight ?? 1,
      noShowProne: p.noShowProne ?? false,
    };
    venue.guests.push(ref);
    venue.guestByKey.set(p.key, ref);
  });
}

/** Sets guests.no_show_count to the number of seeded no-show reservations. */
export function finishGuests(ctx: Ctx) {
  const counts = new Map<string, number>();
  for (const r of ctx.rows.reservations) {
    if (r.status === "no_show") counts.set(r.guestId, (counts.get(r.guestId) ?? 0) + 1);
  }
  for (const g of ctx.rows.guests) {
    g.noShowCount = counts.get(g.id!) ?? 0;
  }
}

// ─── Reservation engine ─────────────────────────────────────────────

export interface ReservationSpec {
  /** Unique per venue; the reservation id derives from it. */
  key: string;
  date: string;
  time: string;
  party: number;
  status: ReservationStatus;
  source: BookingSource;
  /** Person key, or "walkin" for an anonymous walk-in guest. */
  guest: string;
  /**
   * "auto" = smallest free fitting table, "none" = unassigned,
   * or table names (more than one = combined tables).
   */
  table?: "auto" | "none" | string[];
  duration?: number;
  occasion?: string;
  notes?: string;
  customFields?: { label: string; value: string }[];
  createdAt?: Date;
  reminderSentAt?: Date | null;
  /** Store a manage token with a known plaintext and list the link in LOGINS.md. */
  manageLink?: string;
}

function durationFor(venue: Venue, party: number): number {
  return venue.turnover[String(party)] ?? venue.defaultTurnover;
}

function isFree(venue: Venue, tableId: string, date: string, start: number, end: number): boolean {
  const day = venue.occupancy.get(date);
  if (!day) return true;
  return !day.some((o) => o.tableId === tableId && o.start < end && o.end > start);
}

function hold(venue: Venue, tableIds: string[], date: string, start: number, end: number) {
  let day = venue.occupancy.get(date);
  if (!day) {
    day = [];
    venue.occupancy.set(date, day);
  }
  for (const tableId of tableIds) day.push({ tableId, start, end });
}

function findTable(venue: Venue, spec: ReservationSpec, start: number, end: number): VenueTable | null {
  const onlineOnly = spec.source === "online" || spec.source === "google";
  const candidates = venue.tables
    .filter((t) => t.usable && t.min <= spec.party && t.max >= spec.party && (!onlineOnly || t.online))
    .sort((a, b) => a.max - b.max || a.min - b.min);
  return candidates.find((t) => isFree(venue, t.id, spec.date, start, end)) ?? null;
}

// The shared walk-in row of each restaurant, per world that is being built.
const walkinGuests = new WeakMap<Ctx, Map<string, Ctx["rows"]["guests"][number]>>();

function walkinGuest(ctx: Ctx, venue: Venue, spec: ReservationSpec): string {
  // Like POST /api/admin/reservations: a walk-in is anonymous, so every
  // walk-in of a restaurant points at one shared guest row with an address
  // that can never receive mail (lib/guest-placeholder.ts).
  const instant = ctx.clock.on(spec.date, spec.time);
  let perVenue = walkinGuests.get(ctx);
  if (!perVenue) {
    perVenue = new Map();
    walkinGuests.set(ctx, perVenue);
  }
  const existing = perVenue.get(venue.key);
  if (existing) {
    // Created with the first walk-in, touched by every later one.
    if (existing.createdAt && instant < existing.createdAt) existing.createdAt = instant;
    if (existing.updatedAt && instant > existing.updatedAt) existing.updatedAt = instant;
    return existing.id!;
  }
  const row: Ctx["rows"]["guests"][number] = {
    id: uid("guest", venue.key, "walkin"),
    restaurantId: venue.id,
    firstName: WALKIN_GUEST_FIRST_NAME,
    lastName: WALKIN_GUEST_LAST_NAME,
    email: WALKIN_GUEST_EMAIL,
    phone: "",
    createdAt: instant,
    updatedAt: instant,
  };
  ctx.rows.guests.push(row);
  perVenue.set(venue.key, row);
  return row.id!;
}

export function addReservation(ctx: Ctx, venue: Venue, spec: ReservationSpec): string {
  const { clock, rows, manifest } = ctx;
  const id = uid("reservation", venue.key, spec.key);
  if (venue.reservationIds.has(spec.key)) throw new Error(`${venue.key}: duplicate reservation key ${spec.key}`);
  venue.reservationIds.set(spec.key, id);

  const duration = spec.duration ?? durationFor(venue, Math.min(spec.party, 8));
  const start = toMinutes(spec.time);
  const end = start + duration + venue.buffer;

  let tableId: string | null = null;
  let combined: string[] = [];
  const wanted = spec.table ?? "auto";
  if (wanted === "auto") {
    const table = findTable(venue, spec, start, end);
    if (table) {
      tableId = table.id;
      hold(venue, [table.id], spec.date, start, end);
    }
  } else if (wanted !== "none") {
    const ids = wanted.map((name) => {
      const t = venue.tableByName.get(name);
      if (!t) throw new Error(`${venue.key}: reservation ${spec.key} references unknown table ${name}`);
      return t.id;
    });
    tableId = ids[0];
    // Same convention as POST /api/admin/reservations: the list holds every
    // table of the combination, or nothing for a single table.
    combined = ids.length > 1 ? ids : [];
    hold(venue, ids, spec.date, start, end);
  }

  let guestId: string;
  if (spec.guest === "walkin") {
    guestId = walkinGuest(ctx, venue, spec);
  } else {
    const guest = venue.guestByKey.get(spec.guest);
    if (!guest) throw new Error(`${venue.key}: reservation ${spec.key} references unknown guest ${spec.guest}`);
    guestId = guest.id;
  }

  const instant = clock.on(spec.date, spec.time);
  const createdAt =
    spec.createdAt ?? (spec.source === "walkin" ? instant : new Date(Math.min(instant.getTime(), clock.now.getTime()) - 2 * 86_400_000));
  // Statuses that staff set later carry a later updatedAt.
  const closedAt = new Date(instant.getTime() + duration * 60_000);
  const updatedAt =
    spec.status === "completed" && closedAt < clock.now
      ? closedAt
      : spec.status === "seated" && instant < clock.now
        ? instant
        : createdAt;

  rows.reservations.push({
    id,
    restaurantId: venue.id,
    guestId,
    tableId,
    combinedTableIds: combined,
    date: spec.date,
    time: spec.time,
    partySize: spec.party,
    durationMinutes: duration,
    status: spec.status,
    occasion: spec.occasion ?? null,
    notes: spec.notes ?? null,
    customFields: spec.customFields ?? null,
    source: spec.source,
    reminderSentAt: spec.reminderSentAt ?? null,
    createdAt,
    updatedAt,
  });

  // Online bookings from today on carry a manage token, as POST /reserve
  // would have created one. Only named ones are listed in LOGINS.md.
  const upcoming = spec.date >= clock.today;
  if (spec.manageLink || (spec.source === "online" && upcoming)) {
    const plain = fixedToken(`manage:${venue.key}:${spec.key}`, 32);
    rows.reservationManageTokens.push({
      id: uid("manage-token", venue.key, spec.key),
      reservationId: id,
      token: hashToken(plain),
      createdAt,
    });
    if (spec.manageLink) {
      manifest.secrets.push({
        group: "Guest manage links (reservation_manage_tokens)",
        label: `${venue.key} · ${spec.key}`,
        value: `http://${venue.key}.localhost:3000/manage?token=${plain}`,
        note: `${spec.manageLink} Reservation ${id}. Same token via ${APP_URL}/${venue.key}/manage?token=…`,
      });
    }
  }

  return id;
}

/** Status a reservation on `date` at `time` would plausibly have right now. */
export function liveStatus(ctx: Ctx, venue: Venue, date: string, time: string, party: number): ReservationStatus {
  const { clock } = ctx;
  if (date < clock.today) return "completed";
  if (date > clock.today) return "confirmed";
  const start = toMinutes(time);
  const end = start + durationFor(venue, Math.min(party, 8));
  if (end <= clock.nowMinutes) return "completed";
  if (start <= clock.nowMinutes) return "seated";
  return "confirmed";
}

const PARTY_SIZES = [1, 2, 3, 4, 5, 6, 7, 8] as const;
const PARTY_WEIGHTS = [5, 40, 12, 22, 6, 9, 2, 4] as const;
const SOURCES: readonly BookingSource[] = ["online", "phone", "walkin", "google", "api"];
const SOURCE_WEIGHTS = [50, 20, 14, 11, 5] as const;

const OCCASIONS_DE = ["Geburtstag", "Jubiläum", "Geschäftsessen", "Hochzeitstag"];
const NOTES_DE = [
  "Bitte einen ruhigen Tisch.",
  "Kommen eventuell 10 Minuten später.",
  "Ein Kinderwagen dabei.",
  "Vegane Optionen gewünscht.",
  "Glutenfrei für eine Person.",
  "Hund kommt mit (klein, ruhig).",
  "Bitte Hochstuhl bereitstellen.",
];

interface BulkOptions {
  pastDays: number;
  pastCount: number;
  futureDays: number;
  futureCount: number;
  occasions?: string[];
  notes?: string[];
}

/** Next open date at or after `date`, moving `direction` days at a time. */
function openDate(venue: Venue, date: string, direction: 1 | -1): string {
  let d = date;
  for (let i = 0; i < 7; i++) {
    const dow = schemaWeekday(d);
    if (venue.shifts.some((sh) => sh.active && sh.dow === dow)) return d;
    d = addDaysStr(d, direction);
  }
  return date;
}

function slotIn(venue: Venue, date: string, rand: () => number, duration: number): string {
  const dow = schemaWeekday(date);
  const shifts = venue.shifts.filter((sh) => sh.active && sh.dow === dow);
  if (shifts.length === 0) return "19:00";
  // Dinner shifts are busier than lunch.
  const shift = pickWeighted(rand, shifts, shifts.map((sh) => (sh.start >= 16 * 60 ? 3 : 1)));
  const last = Math.min(shift.end - Math.min(duration, 60), 23 * 60 + 30);
  const steps = Math.max(1, Math.floor((last - shift.start) / venue.interval) + 1);
  return toTime(shift.start + Math.floor(rand() * steps) * venue.interval);
}

/**
 * Bulk history and forecast. The number of rows is fixed (it does not depend
 * on the weekday of the seed day): reservations that land on a day without
 * shifts are moved to the neighbouring open day.
 */
export function seedBulkReservations(ctx: Ctx, venue: Venue, opts: BulkOptions) {
  const { clock } = ctx;
  const rand = rng(`reservations:${venue.key}`);
  const occasions = opts.occasions ?? OCCASIONS_DE;
  const notes = opts.notes ?? NOTES_DE;
  const guests = venue.guests;
  const weights = guests.map((g) => g.weight);
  const noShowGuests = guests.filter((g) => g.noShowProne);

  for (let i = 0; i < opts.pastCount; i++) {
    const offset = 1 + Math.floor(rand() * opts.pastDays);
    const date = openDate(venue, clock.day(-offset), -1);
    const party = pickWeighted(rand, PARTY_SIZES, PARTY_WEIGHTS);
    const source = pickWeighted(rand, SOURCES, SOURCE_WEIGHTS);
    const time = slotIn(venue, date, rand, durationFor(venue, party));
    const roll = rand();
    let status: ReservationStatus = roll < 0.84 ? "completed" : roll < 0.96 ? "cancelled" : "no_show";
    if (source === "walkin") status = "completed";

    let guest = source === "walkin" ? "walkin" : pickWeighted(rand, guests, weights).key;
    // No-shows cluster on the guests flagged for it.
    if (status === "no_show" && noShowGuests.length > 0 && rand() < 0.2) guest = pick(rand, noShowGuests).key;

    const instant = clock.on(date, time);
    const leadHours = source === "walkin" ? 0 : 2 + Math.floor(rand() * rand() * 14 * 24);
    const createdAt = new Date(instant.getTime() - leadHours * 3_600_000);
    const reminderAt = clock.on(addDaysStr(date, -1), "10:00");

    addReservation(ctx, venue, {
      key: `past-${i}`,
      date,
      time,
      party,
      status,
      source,
      guest,
      table: rand() < 0.06 ? "none" : "auto",
      occasion: rand() < 0.12 ? pick(rand, occasions) : undefined,
      notes: rand() < 0.18 ? pick(rand, notes) : undefined,
      createdAt,
      reminderSentAt: source !== "walkin" && status !== "cancelled" && createdAt < reminderAt ? reminderAt : null,
    });
  }

  for (let i = 0; i < opts.futureCount; i++) {
    // Squared so the next days are busier than the far end of the window.
    const offset = 1 + Math.floor(rand() * rand() * opts.futureDays);
    const date = openDate(venue, clock.day(offset), 1);
    const party = pickWeighted(rand, PARTY_SIZES, PARTY_WEIGHTS);
    let source = pickWeighted(rand, SOURCES, SOURCE_WEIGHTS);
    if (source === "walkin") source = "phone";
    const time = slotIn(venue, date, rand, durationFor(venue, party));
    const roll = rand();
    const status: ReservationStatus = roll < 0.8 ? "confirmed" : roll < 0.9 ? "pending" : "cancelled";

    addReservation(ctx, venue, {
      key: `future-${i}`,
      date,
      time,
      party,
      status,
      source,
      guest: pickWeighted(rand, guests, weights).key,
      table: status === "pending" && rand() < 0.5 ? "none" : "auto",
      occasion: rand() < 0.15 ? pick(rand, occasions) : undefined,
      notes: rand() < 0.2 ? pick(rand, notes) : undefined,
      createdAt: new Date(clock.now.getTime() - (1 + Math.floor(rand() * 20 * 24)) * 3_600_000),
    });
  }
}

/** Rounds to the slot grid and keeps the result inside the calendar day. */
function nearNow(ctx: Ctx, offsetMinutes: number): string {
  const raw = ctx.clock.nowMinutes + offsetMinutes;
  const rounded = Math.round(raw / 15) * 15;
  return toTime(Math.max(0, Math.min(23 * 60 + 45, rounded)));
}

// ─── Scenarios: Gasthaus Alte Mühle ─────────────────────────────────

const LONG_NOTE =
  "Geburtstagsüberraschungsfeier für Oma Hildegard (80). Bitte NICHT bei ihr anrufen. Wir bringen eine eigene Torte mit, " +
  "bitte Kühlmöglichkeit und Tortenheber bereithalten. Zwei Gäste im Rollstuhl, ein Kind braucht einen Hochstuhl, " +
  "eine Person hat Zöliakie (strikt glutenfrei) und eine eine Erdnussallergie. Wir würden gern gegen 21 Uhr kurz ein " +
  "Ständchen singen und ein paar Fotos an die Wand projizieren, falls das möglich ist. Parkplatz für einen Kleinbus?";

export function seedAlteMuehleScenarios(ctx: Ctx, venue: Venue) {
  const { clock } = ctx;
  const today = clock.today;
  const live = (time: string, party: number) => liveStatus(ctx, venue, today, time, party);
  const add = (spec: ReservationSpec) => addReservation(ctx, venue, spec);

  // Around the current time, so the dashboard and the staff app always have
  // something happening "now". Seated guests come first so they get a table.
  add({ key: "now-overstaying", date: today, time: nearNow(ctx, -120), party: 2, status: "seated", source: "online", guest: "thomas.schaefer", notes: "Sitzt schon länger als geplant." });
  add({ key: "now-walkin-seated", date: today, time: nearNow(ctx, -45), party: 4, status: "seated", source: "walkin", guest: "walkin" });
  add({ key: "now-late-guest", date: today, time: nearNow(ctx, -15), party: 2, status: "confirmed", source: "phone", guest: "juergen.weissmueller", notes: "Noch nicht eingetroffen." });
  add({ key: "now-arriving", date: today, time: nearNow(ctx, 15), party: 3, status: "confirmed", source: "online", guest: "marie.koehler" });
  add({ key: "now-pending", date: today, time: nearNow(ctx, 30), party: 2, status: "pending", source: "online", guest: "lukas.weber" });
  add({ key: "now-google", date: today, time: nearNow(ctx, 60), party: 6, status: "confirmed", source: "google", guest: "emma.fischer" });

  // Spread over today's two shifts. Statuses follow the clock.
  add({ key: "today-lunch-1", date: today, time: "12:00", party: 2, status: live("12:00", 2), source: "online", guest: "anna.schmidt", manageLink: "Today 12:00, status follows the clock." });
  add({ key: "today-lunch-2", date: today, time: "12:30", party: 4, status: live("12:30", 4), source: "phone", guest: "paul.wagner", notes: "Geschäftsessen, bitte Rechnung auf Firma." , occasion: "Geschäftsessen" });
  add({ key: "today-lunch-3", date: today, time: "13:00", party: 3, status: live("13:00", 3), source: "google", guest: "mia.becker" });
  add({ key: "today-lunch-api", date: today, time: "13:30", party: 2, status: live("13:30", 2), source: "api", guest: "felix.hoffmann" });
  add({ key: "today-lunch-cancelled", date: today, time: "12:00", party: 2, status: "cancelled", source: "online", guest: "lena.schulz", notes: "Vom Gast über den Link storniert." });
  add({
    key: "today-lunch-noshow",
    date: today,
    time: "12:15",
    party: 2,
    status: clock.nowMinutes > toMinutes("12:45") ? "no_show" : "confirmed",
    source: "online",
    guest: "bjoern.grosskreutz",
  });
  add({
    key: "today-dinner-birthday",
    date: today,
    time: "18:00",
    party: 2,
    status: live("18:00", 2),
    source: "online",
    guest: "max.mustermann",
    occasion: "Geburtstag",
    notes: "Bitte eine Kerze auf das Dessert.",
    customFields: [
      { label: "Kinderstuhl benötigt?", value: "Nein" },
      { label: "Allergien oder Unverträglichkeiten", value: "Keine" },
      { label: "Wie haben Sie von uns erfahren?", value: "Empfehlung" },
    ],
  });
  add({ key: "today-dinner-company", date: today, time: "18:30", party: 6, status: live("18:30", 6), source: "phone", guest: "sophie.mueller", occasion: "Geschäftsessen" });
  add({ key: "today-dinner-api", date: today, time: "19:00", party: 4, status: live("19:00", 4), source: "api", guest: "cagla.oeztuerk" });
  add({ key: "today-dinner-google", date: today, time: "19:00", party: 2, status: live("19:00", 2), source: "google", guest: "zoe.oconnor" });
  add({
    key: "today-dinner-large",
    date: today,
    time: "19:30",
    party: 14,
    status: live("19:30", 8),
    source: "phone",
    guest: "maximilian.hohenlohe",
    table: ["N1", "N2"],
    duration: 180,
    occasion: "Geburtstagsüberraschungsfeier",
    notes: LONG_NOTE,
  });
  add({
    key: "today-dinner-request",
    date: today,
    time: "19:30",
    party: 9,
    status: "pending",
    source: "online",
    guest: "anne-sophie.mueller-luedenscheidt",
    table: "none",
    notes: "Anfrage über der Sofortbuchungsgrenze (8 Personen).",
    customFields: [{ label: "Kinderstuhl benötigt?", value: "Ja, zwei" }],
  });
  add({ key: "today-dinner-markup", date: today, time: "20:00", party: 2, status: live("20:00", 2), source: "online", guest: "markup.probe", notes: '<img src=x alt="kaputt"> & <b>fett</b>' });
  add({ key: "today-dinner-unassigned", date: today, time: "20:30", party: 5, status: "confirmed", source: "phone", guest: "karl-theodor.lang", table: "none", notes: "Noch kein Tisch zugewiesen." });
  add({ key: "today-dinner-late", date: today, time: "21:00", party: 2, status: live("21:00", 2), source: "online", guest: "jose.garcia" });
  add({ key: "today-dinner-combined", date: today, time: "20:00", party: 7, status: live("20:00", 7), source: "phone", guest: "lukasz.wisniewski", table: ["W3", "W4"] });

  // Tomorrow: fixed ids for manage-link, reminder and cancel tests.
  const tomorrow = clock.day(1);
  add({ key: "tomorrow-confirmed", date: tomorrow, time: "19:00", party: 2, status: "confirmed", source: "online", guest: "anna.schmidt", manageLink: "Confirmed for tomorrow 19:00; can be cancelled." });
  add({ key: "tomorrow-pending", date: tomorrow, time: "19:30", party: 10, status: "pending", source: "online", guest: "max.mustermann", table: "none", manageLink: "Pending request for 10 guests tomorrow." });
  add({ key: "tomorrow-cancelled", date: tomorrow, time: "18:00", party: 4, status: "cancelled", source: "online", guest: "sophie.mueller", manageLink: "Already cancelled." });
  add({ key: "tomorrow-reminded", date: tomorrow, time: "20:00", party: 2, status: "confirmed", source: "online", guest: "thomas.schaefer", reminderSentAt: clock.minutesAgo(120), notes: "Erinnerung bereits verschickt." });
  add({ key: "tomorrow-phone", date: tomorrow, time: "12:30", party: 3, status: "confirmed", source: "phone", guest: "ewa.kowalska" });

  // Past oddities that a real restaurant accumulates.
  const yesterday = openDate(venue, clock.day(-1), -1);
  add({ key: "past-manage", date: yesterday, time: "19:00", party: 2, status: "completed", source: "online", guest: "anna.schmidt", manageLink: "Completed visit in the past; the page should be read-only." });
  add({ key: "stale-seated", date: yesterday, time: "20:30", party: 4, status: "seated", source: "walkin", guest: "walkin", notes: "Wurde nie abgeschlossen." });
  add({ key: "stale-confirmed", date: openDate(venue, clock.day(-3), -1), time: "18:30", party: 2, status: "confirmed", source: "online", guest: "giovanni.distefano", notes: "Nie eingecheckt und nie als No-Show markiert." });
  add({ key: "stale-pending", date: openDate(venue, clock.day(-5), -1), time: "19:00", party: 9, status: "pending", source: "online", guest: "amelie.vogel", table: "none", notes: "Anfrage wurde nie beantwortet." });
  for (const [i, offset] of [-9, -23, -41].entries()) {
    add({ key: `noshow-${i}`, date: openDate(venue, clock.day(offset), -1), time: "19:00", party: 2, status: "no_show", source: "online", guest: "bjoern.grosskreutz" });
  }

  // Future: the party that exceeds every table.
  add({
    key: "future-huge-party",
    date: openDate(venue, clock.day(10), 1),
    time: "18:00",
    party: 22,
    status: "pending",
    source: "phone",
    guest: "maximilian.hohenlohe",
    table: "none",
    duration: 240,
    occasion: "Geburtstagsüberraschungsfeier",
    notes: "22 Personen, mehr als die maximale Gruppengröße (12). Telefonisch angefragt, braucht das ganze Nebenzimmer plus Wintergarten.",
  });
  add({
    key: "future-custom-fields",
    date: clock.day(2),
    time: "18:30",
    party: 4,
    status: "confirmed",
    source: "online",
    guest: "clara.krueger",
    occasion: "Hochzeitstag",
    notes: "Bitte Fensterplatz.",
    customFields: [
      { label: "Kinderstuhl benötigt?", value: "Ja, einen" },
      { label: "Allergien oder Unverträglichkeiten", value: "Nussallergie (Haselnuss, Walnuss)" },
      { label: "Wie haben Sie von uns erfahren?", value: "Instagram" },
    ],
    manageLink: "Confirmed in two days, with occasion, notes and all three custom fields.",
  });

  ctx.manifest.facts.push({
    group: "alte-muehle",
    text:
      "Today has 22 scenario reservations: six placed relative to the seed time (keys now-*, from two hours ago to one hour ahead, rounded to 15 minutes) and sixteen at fixed times over lunch and dinner. " +
      "Fixed-time ones are completed, seated or confirmed depending on the seed time; today-lunch-cancelled is always cancelled, today-dinner-request and now-pending always pending. " +
      "today-dinner-large is a party of 14 on the combined tables N1+N2, today-dinner-combined a party of 7 on W3+W4, today-dinner-unassigned has no table.",
  });
}

// ─── Scenarios: Hafenküche ──────────────────────────────────────────

export function seedHafenkuecheScenarios(ctx: Ctx, venue: Venue) {
  const { clock, rows, manifest } = ctx;
  const today = clock.today;
  const tomorrow = clock.day(1);
  const live = (time: string, party: number) => liveStatus(ctx, venue, today, time, party);
  const add = (spec: ReservationSpec) => addReservation(ctx, venue, spec);

  add({ key: "now-seated", date: today, time: nearNow(ctx, -60), party: 2, status: "seated", source: "walkin", guest: "walkin" });
  add({ key: "now-arriving", date: today, time: nearNow(ctx, 15), party: 4, status: "confirmed", source: "online", guest: "anna.schmidt" });
  add({ key: "today-1", date: today, time: "17:30", party: 2, status: live("17:30", 2), source: "online", guest: "sophie.mueller", occasion: "Date" });
  add({ key: "today-2", date: today, time: "18:15", party: 4, status: live("18:15", 4), source: "google", guest: "thomas.schaefer" });
  add({ key: "today-3", date: today, time: "19:00", party: 6, status: live("19:00", 6), source: "phone", guest: "juergen.weissmueller", occasion: "Feierabend" });
  add({ key: "today-4", date: today, time: "19:45", party: 2, status: live("19:45", 2), source: "api", guest: "cagla.oeztuerk" });
  add({ key: "today-chefs-table", date: today, time: "19:00", party: 9, status: live("19:00", 8), source: "phone", guest: "maximilian.hohenlohe", table: ["Chef's Table"], duration: 180, notes: "Menü in sieben Gängen, zwei vegetarisch." });
  add({ key: "today-cancelled", date: today, time: "20:00", party: 3, status: "cancelled", source: "online", guest: "zoe.oconnor" });
  add({ key: "today-late-bar", date: today, time: "22:30", party: 2, status: live("22:30", 2), source: "online", guest: "li.wu" });
  add({ key: "tomorrow-confirmed", date: tomorrow, time: "19:00", party: 2, status: "confirmed", source: "online", guest: "anna.schmidt", manageLink: "Confirmed for tomorrow 19:00 (dark theme tenant)." });

  // E-mail verification (requireEmailVerification is on for this tenant).
  const verifications: {
    key: string;
    date: string;
    time: string;
    guest: string;
    status: ReservationStatus;
    expiresAt: Date;
    verifiedAt?: Date;
    note: string;
  }[] = [
    {
      key: "verify-open",
      date: tomorrow,
      time: "18:00",
      guest: "marie.koehler",
      status: "pending",
      // The app gives 30 minutes; a week here so testers can still use it.
      expiresAt: clock.inMinutes(7 * 24 * 60),
      note: "Open verification: the link confirms the booking (valid 7 days from seeding; the app itself issues 30 min).",
    },
    {
      key: "verify-expired",
      date: tomorrow,
      time: "20:30",
      guest: "lukas.weber",
      status: "pending",
      expiresAt: clock.minutesAgo(120),
      note: "Verification expired two hours ago and was never used: the reminder cron should cancel this reservation.",
    },
    {
      key: "verify-done",
      date: clock.day(2),
      time: "19:15",
      guest: "emma.fischer",
      status: "confirmed",
      expiresAt: clock.minutesAgo(23 * 60),
      verifiedAt: clock.minutesAgo(24 * 60 - 5),
      note: "Already verified. Opening the link again must not change anything.",
    },
  ];
  for (const v of verifications) {
    const reservationId = add({
      key: v.key,
      date: v.date,
      time: v.time,
      party: 2,
      status: v.status,
      source: "online",
      guest: v.guest,
      createdAt: clock.minutesAgo(v.verifiedAt ? 24 * 60 : v.key === "verify-expired" ? 150 : 5),
    });
    const plain = fixedToken(`verify:${venue.key}:${v.key}`, 32);
    rows.bookingVerifications.push({
      id: uid("verification", venue.key, v.key),
      reservationId,
      token: hashToken(plain),
      expiresAt: v.expiresAt,
      verifiedAt: v.verifiedAt ?? null,
      createdAt: clock.minutesAgo(v.verifiedAt ? 24 * 60 : v.key === "verify-expired" ? 150 : 5),
    });
    manifest.secrets.push({
      group: "Booking verification links (booking_verifications)",
      label: `${venue.key} · ${v.key}`,
      value: `http://${venue.key}.localhost:3000/verify?token=${plain}`,
      note: `${v.note} Reservation ${reservationId}.`,
    });
  }
}

// ─── Starter tenants measured against the monthly quota ─────────────

/**
 * Exactly `count` reservations in the current Berlin calendar month, whatever
 * the later quota code counts by: every row has its date and its created_at
 * inside the month, is online and is neither cancelled nor a no-show.
 * Older months get some history so the month boundary matters.
 */
export function seedQuotaMonth(ctx: Ctx, venue: Venue, count: number) {
  const { clock } = ctx;
  const times = ["10:00", "11:00", "12:30", "14:00", "15:30", "16:30"];
  const guests = venue.guests;
  const monthStartInstant = clock.on(clock.monthStart, "00:00");

  for (let i = 0; i < count; i++) {
    const dayIndex = Math.floor((i * clock.daysInMonth) / count);
    const date = addDaysStr(clock.monthStart, dayIndex);
    const time = times[i % times.length];
    const party = 1 + (i % 4);
    const instant = clock.on(date, time);
    // Booked somewhere between the 1st and (the visit or now, whichever is earlier).
    const latest = Math.min(instant.getTime(), clock.now.getTime()) - 60_000;
    const span = Math.max(0, latest - monthStartInstant.getTime());
    const createdAt = new Date(monthStartInstant.getTime() + Math.floor((span * (i + 1)) / (count + 1)));

    addReservation(ctx, venue, {
      key: `month-${i}`,
      date,
      time,
      party,
      status: liveStatus(ctx, venue, date, time, party),
      source: "online",
      guest: guests[i % guests.length].key,
      createdAt,
    });
  }

  // History before the 1st of this month (not part of the quota).
  for (let i = 0; i < 24; i++) {
    const date = addDaysStr(clock.monthStart, -(1 + i * 2));
    const time = times[(i * 5) % times.length];
    addReservation(ctx, venue, {
      key: `history-${i}`,
      date,
      time,
      party: 2 + (i % 3),
      status: i % 9 === 0 ? "cancelled" : i % 13 === 0 ? "no_show" : "completed",
      source: i % 4 === 0 ? "phone" : "online",
      guest: guests[(i * 3) % guests.length].key,
      createdAt: new Date(clock.on(date, time).getTime() - 3 * 86_400_000),
    });
  }
}

/** A handful of plausible reservations for the small tenants. */
export function seedLightReservations(ctx: Ctx, venue: Venue, opts: { past: number; future: number }) {
  seedBulkReservations(ctx, venue, { pastDays: 30, pastCount: opts.past, futureDays: 14, futureCount: opts.future });
}

/**
 * Five reservations today for tenants without hand-written scenarios, placed
 * inside today's shifts (or at fixed times when the tenant is closed today,
 * so the row count never depends on the weekday).
 */
export function seedTodayBasics(ctx: Ctx, venue: Venue) {
  const { clock } = ctx;
  const dow = schemaWeekday(clock.today);
  const shifts = venue.shifts.filter((sh) => sh.active && sh.dow === dow);
  const first = shifts[0]?.start ?? 18 * 60;
  const last = (shifts[shifts.length - 1]?.end ?? 22 * 60) - 90;
  const span = Math.max(0, Math.min(last, 22 * 60) - first);
  const step = Math.floor(span / 4 / venue.interval) * venue.interval;
  const sources: BookingSource[] = ["online", "phone", "google", "online", "api"];

  for (let i = 0; i < 5; i++) {
    const time = toTime(first + i * step);
    const party = 2 + (i % 3);
    addReservation(ctx, venue, {
      key: `today-${i}`,
      date: clock.today,
      time,
      party,
      status: i === 3 ? "cancelled" : liveStatus(ctx, venue, clock.today, time, party),
      source: sources[i],
      guest: venue.guests[i % venue.guests.length].key,
    });
  }
}
