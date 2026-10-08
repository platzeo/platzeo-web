import type { FloorPlanElement, TablePreset } from "../schema";
import type { Ctx } from "./context";
import { restaurantId, type RestaurantDef } from "./world";
import { toMinutes, uid } from "./util";

/**
 * Areas, tags, tables (with floor-plan geometry) and shifts per restaurant,
 * plus the in-memory "venue" the booking generators work with.
 */

export interface VenueTable {
  id: string;
  name: string;
  min: number;
  max: number;
  /** Table and its area are both bookable online. */
  online: boolean;
  /** false for tables in maintenance. */
  usable: boolean;
}

export interface VenueShift {
  dow: number;
  name: string;
  start: number;
  /** Minutes, unwrapped: may exceed 1440 for shifts that run past midnight. */
  end: number;
  active: boolean;
}

export interface GuestRef {
  id: string;
  key: string;
  email: string;
  firstName: string;
  lastName: string;
  /** Relative likelihood of being picked by the reservation generator. */
  weight: number;
  noShowProne: boolean;
}

export interface Venue {
  key: string;
  id: string;
  def: RestaurantDef;
  interval: number;
  buffer: number;
  defaultTurnover: number;
  turnover: Record<string, number>;
  maxParty: number;
  /** Schema weekday (0 = Monday) without shifts, or null when open daily. */
  closedWeekday: number | null;
  tables: VenueTable[];
  tableByName: Map<string, VenueTable>;
  areaIds: Record<string, string>;
  tagIds: Record<string, string>;
  shifts: VenueShift[];
  guests: GuestRef[];
  guestByKey: Map<string, GuestRef>;
  /** date -> intervals a table is held, incl. buffer. Used to avoid double bookings. */
  occupancy: Map<string, { tableId: string; start: number; end: number }[]>;
  /** Stable reservation ids by scenario key. */
  reservationIds: Map<string, string>;
}

export function createVenue(def: RestaurantDef): Venue {
  const st = def.settings;
  return {
    key: def.key,
    id: restaurantId(def.key),
    def,
    interval: st.slotIntervalMinutes ?? 30,
    buffer: st.bufferMinutes ?? 15,
    defaultTurnover: st.defaultTurnoverMinutes ?? 90,
    turnover: (st.turnoverByPartySize as Record<string, number> | undefined) ?? {},
    maxParty: st.maxPartySize ?? 8,
    closedWeekday: null,
    tables: [],
    tableByName: new Map(),
    areaIds: {},
    tagIds: {},
    shifts: [],
    guests: [],
    guestByKey: new Map(),
    occupancy: new Map(),
    reservationIds: new Map(),
  };
}

interface AreaDef {
  name: string;
  color?: string;
  active?: boolean;
  online?: boolean;
}

interface TableDef {
  name: string;
  /** Area name, or null for a table without an area. */
  area: string | null;
  min: number;
  max: number;
  /** Top-left corner on the floor plan; omitted = not placed. */
  pos?: [number, number];
  shape?: "rect" | "round";
  size?: "sm" | "md" | "lg";
  dim?: [number, number];
  rot?: number;
  /** [top, bottom, left, right] */
  seats?: [number, number, number, number];
  online?: boolean;
  /** Names of tables this one can be pushed together with. */
  combine?: string[];
  /** Seats lost per partner table when combined. */
  lost?: Record<string, number>;
  tags?: string[];
  status?: "free" | "reserved" | "occupied" | "maintenance";
}

interface ShiftDef {
  /** Schema weekdays (0 = Monday … 6 = Sunday). */
  days: number[];
  name: string;
  start: string;
  /** May be "25:00" for 01:00 on the next day. */
  end: string;
  capacity: number;
  active?: boolean;
}

interface FloorDef {
  areas: AreaDef[];
  tags?: string[];
  tables: TableDef[];
  shifts: ShiftDef[];
  closedWeekday?: number | null;
  elements?: (areaIds: Record<string, string>) => FloorPlanElement[];
  presets?: TablePreset[];
}

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

function seedFloor(ctx: Ctx, venue: Venue, floor: FloorDef) {
  const { rows } = ctx;
  const createdAt = ctx.clock.at(-venue.def.ageDays, "11:00");
  venue.closedWeekday = floor.closedWeekday ?? null;

  const areaMeta = new Map<string, AreaDef>();
  floor.areas.forEach((a, i) => {
    const id = uid("area", venue.key, a.name);
    venue.areaIds[a.name] = id;
    areaMeta.set(a.name, a);
    rows.areas.push({
      id,
      restaurantId: venue.id,
      name: a.name,
      sortOrder: i,
      isActive: a.active ?? true,
      isOnlineBookable: a.online ?? true,
      color: a.color ?? null,
      createdAt,
    });
  });

  (floor.tags ?? []).forEach((name, i) => {
    const id = uid("tag", venue.key, name);
    venue.tagIds[name] = id;
    rows.tags.push({ id, restaurantId: venue.id, name, sortOrder: i, createdAt });
  });

  const tableId = (name: string) => uid("table", venue.key, name);

  floor.tables.forEach((t, i) => {
    const id = tableId(t.name);
    const area = t.area ? areaMeta.get(t.area) : undefined;
    if (t.area && !area) throw new Error(`${venue.key}: table ${t.name} references unknown area ${t.area}`);
    const partners = t.combine ?? [];
    const online = t.online ?? true;

    rows.tables.push({
      id,
      restaurantId: venue.id,
      areaId: t.area ? venue.areaIds[t.area] : null,
      name: t.name,
      minCapacity: t.min,
      maxCapacity: t.max,
      isOnlineBookable: online,
      isCombinable: partners.length > 0,
      status: t.status ?? "free",
      tags: (t.tags ?? []).map((name) => {
        const tagId = venue.tagIds[name];
        if (!tagId) throw new Error(`${venue.key}: table ${t.name} references unknown tag ${name}`);
        return tagId;
      }),
      sortOrder: i,
      posX: t.pos ? t.pos[0] : null,
      posY: t.pos ? t.pos[1] : null,
      rotation: t.rot ?? 0,
      shape: t.shape ?? "rect",
      size: t.size ?? "md",
      floorWidth: t.dim ? t.dim[0] : null,
      floorHeight: t.dim ? t.dim[1] : null,
      seatLayout: t.seats ? { top: t.seats[0], bottom: t.seats[1], left: t.seats[2], right: t.seats[3] } : null,
      combinableWith: partners.map(tableId),
      combiSeatsLost: Object.fromEntries(Object.entries(t.lost ?? {}).map(([name, n]) => [tableId(name), n])),
      createdAt,
    });

    const vt: VenueTable = {
      id,
      name: t.name,
      min: t.min,
      max: t.max,
      online: online && (area ? (area.online ?? true) && (area.active ?? true) : true),
      usable: (t.status ?? "free") !== "maintenance",
    };
    venue.tables.push(vt);
    venue.tableByName.set(t.name, vt);
  });

  for (const sh of floor.shifts) {
    for (const dow of sh.days) {
      if (dow === venue.closedWeekday) continue;
      rows.shifts.push({
        id: uid("shift", venue.key, sh.name, String(dow)),
        restaurantId: venue.id,
        dayOfWeek: dow,
        name: sh.name,
        startTime: sh.start,
        endTime: sh.end,
        capacity: sh.capacity,
        isActive: sh.active ?? true,
        createdAt,
      });
      venue.shifts.push({
        dow,
        name: sh.name,
        start: toMinutes(sh.start),
        end: toMinutes(sh.end),
        active: sh.active ?? true,
      });
    }
  }

  const row = rows.restaurants.find((r) => r.id === venue.id);
  if (!row) throw new Error(`restaurant row for ${venue.key} missing`);
  if (floor.elements) row.floorPlanElements = floor.elements(venue.areaIds);
  if (floor.presets) row.tablePresets = floor.presets;
}

/** Lays tables out on a simple grid so every seeded table is on the plan. */
function grid(index: number, originX: number, originY: number, perRow = 4): [number, number] {
  return [originX + (index % perRow) * 14, originY + Math.floor(index / perRow) * 14];
}

function box(x1: number, y1: number, x2: number, y2: number) {
  return [
    { x: x1, y: y1 },
    { x: x2, y: y1 },
    { x: x2, y: y2 },
    { x: x1, y: y2 },
    { x: x1, y: y1 },
  ];
}

// ─── Full setup A: Gasthaus Alte Mühle ──────────────────────────────

export function seedAlteMuehleFloor(ctx: Ctx, venue: Venue) {
  const closed = ctx.clock.weekday(4);
  const weekdays = ALL_DAYS.filter((d) => d !== 6);

  seedFloor(ctx, venue, {
    closedWeekday: closed,
    areas: [
      { name: "Gaststube", color: "#8b5e3c" },
      { name: "Wintergarten", color: "#3c7a5e" },
      { name: "Mainterrasse", color: "#c98a2b" },
      { name: "Mühlenstube (Nebenzimmer)", color: "#5b4a8a", online: false },
      { name: "Biergarten (nur Sommer)", color: "#2f6b3a", active: false },
    ],
    tags: [
      "Fensterplatz",
      "Rollstuhlgerecht",
      "Hochstuhl möglich",
      "Ruhige Ecke",
      "Hunde erlaubt",
      "Barrierefreier Zugang über den Seiteneingang",
    ],
    tables: [
      { name: "T1", area: "Gaststube", min: 1, max: 2, pos: [8, 10], size: "sm", seats: [1, 1, 0, 0], tags: ["Fensterplatz"] },
      { name: "T2", area: "Gaststube", min: 1, max: 2, pos: [19, 10], size: "sm", seats: [1, 1, 0, 0], tags: ["Fensterplatz"] },
      { name: "T3", area: "Gaststube", min: 2, max: 4, pos: [31, 10], seats: [2, 2, 0, 0], combine: ["T4"], lost: { T4: 0 } },
      { name: "T4", area: "Gaststube", min: 2, max: 4, pos: [31, 22], seats: [2, 2, 0, 0], combine: ["T3"], lost: { T3: 0 } },
      {
        name: "T5",
        area: "Gaststube",
        min: 4,
        max: 6,
        pos: [8, 28],
        size: "lg",
        dim: [14, 7],
        seats: [3, 3, 0, 0],
        tags: ["Rollstuhlgerecht", "Barrierefreier Zugang über den Seiteneingang"],
      },
      { name: "T6", area: "Gaststube", min: 4, max: 6, pos: [8, 42], size: "lg", dim: [14, 7], seats: [3, 3, 0, 0], status: "maintenance" },
      {
        name: "Stammtisch",
        area: "Gaststube",
        min: 6,
        max: 8,
        pos: [31, 40],
        shape: "round",
        size: "lg",
        online: false,
        tags: ["Ruhige Ecke"],
      },
      { name: "W1", area: "Wintergarten", min: 1, max: 2, pos: [58, 10], shape: "round", size: "sm", tags: ["Fensterplatz"] },
      { name: "W2", area: "Wintergarten", min: 1, max: 2, pos: [70, 10], shape: "round", size: "sm", tags: ["Fensterplatz"] },
      { name: "W3", area: "Wintergarten", min: 2, max: 4, pos: [58, 25], seats: [2, 2, 0, 0], combine: ["W4"], lost: { W4: 1 }, tags: ["Hochstuhl möglich"] },
      { name: "W4", area: "Wintergarten", min: 2, max: 4, pos: [72, 25], rot: 90, seats: [0, 0, 2, 2], combine: ["W3"], lost: { W3: 1 } },
      { name: "A1", area: "Mainterrasse", min: 2, max: 4, pos: [58, 56], seats: [2, 2, 0, 0], tags: ["Hunde erlaubt"] },
      { name: "A2", area: "Mainterrasse", min: 2, max: 4, pos: [72, 56], seats: [2, 2, 0, 0], tags: ["Hunde erlaubt"] },
      { name: "A3", area: "Mainterrasse", min: 2, max: 4, pos: [58, 72], seats: [1, 1, 1, 1] },
      { name: "A4", area: "Mainterrasse", min: 4, max: 8, pos: [72, 74], size: "lg", dim: [18, 8], seats: [4, 4, 0, 0], tags: ["Hunde erlaubt", "Rollstuhlgerecht"] },
      { name: "N1", area: "Mühlenstube (Nebenzimmer)", min: 6, max: 8, pos: [8, 68], size: "lg", dim: [16, 8], seats: [4, 4, 0, 0], combine: ["N2"], lost: { N2: 2 }, tags: ["Ruhige Ecke"] },
      { name: "N2", area: "Mühlenstube (Nebenzimmer)", min: 6, max: 8, pos: [26, 68], size: "lg", dim: [16, 8], seats: [4, 4, 0, 0], combine: ["N1"], lost: { N1: 2 }, tags: ["Ruhige Ecke"] },
      // No area and not on the plan: the editor's "unplaced" list.
      { name: "Theke 1", area: null, min: 1, max: 2, shape: "round", size: "sm", online: false },
    ],
    shifts: [
      { days: weekdays, name: "Mittagstisch", start: "11:30", end: "14:30", capacity: 40 },
      { days: weekdays, name: "Abend", start: "17:30", end: "22:30", capacity: 60 },
      { days: [6], name: "Sonntagsbrunch", start: "10:00", end: "14:30", capacity: 50 },
      { days: [6], name: "Abend", start: "17:00", end: "21:30", capacity: 50 },
      { days: [5], name: "Nachmittagskaffee (pausiert)", start: "14:30", end: "17:00", capacity: 20, active: false },
    ],
    elements: (areaIds) => [
      { id: uid("fp", "muehle", "wall-gaststube"), type: "wall", points: box(4, 4, 48, 54), thickness: 2 },
      { id: uid("fp", "muehle", "wall-wintergarten"), type: "wall", points: box(54, 4, 96, 40), thickness: 1 },
      { id: uid("fp", "muehle", "wall-nebenzimmer"), type: "wall", points: box(4, 62, 48, 92), thickness: 2 },
      { id: uid("fp", "muehle", "divider-terrasse"), type: "divider", points: [{ x: 54, y: 50 }, { x: 96, y: 50 }, { x: 96, y: 92 }] },
      { id: uid("fp", "muehle", "door-eingang"), type: "door", x: 26, y: 54, width: 6, angle: 0, wallId: uid("fp", "muehle", "wall-gaststube") },
      { id: uid("fp", "muehle", "door-wintergarten"), type: "door", x: 48, y: 20, width: 5, angle: 90 },
      // Labels carry no fontSize: the size is in plan units (a table is 7 to
      // 18 wide), so the 12 and 10 they once had drew the words across the
      // Stammtisch, T6 and the terrace. Without one they get the size of a
      // label made in the editor. "Theke" stands in the free strip between
      // T4 and the Stammtisch, "Mainufer" below the terrace.
      { id: uid("fp", "muehle", "label-theke"), type: "label", x: 40, y: 34, text: "Theke" },
      { id: uid("fp", "muehle", "label-main"), type: "label", x: 75, y: 96, text: "Mainufer →", rotation: 0 },
      {
        id: uid("fp", "muehle", "area-wintergarten"),
        type: "areaShape",
        areaId: areaIds["Wintergarten"],
        points: [{ x: 54, y: 4 }, { x: 96, y: 4 }, { x: 96, y: 40 }, { x: 54, y: 40 }],
        fillColor: "#3c7a5e",
      },
      {
        id: uid("fp", "muehle", "area-terrasse"),
        type: "areaShape",
        areaId: areaIds["Mainterrasse"],
        points: [{ x: 54, y: 50 }, { x: 96, y: 50 }, { x: 96, y: 92 }, { x: 54, y: 92 }],
      },
      // Old on-disk shape; the editor migrates it on load.
      { id: uid("fp", "muehle", "legacy-wall"), type: "wall", x1: 4, y1: 58, x2: 48, y2: 58 },
    ],
    presets: [
      {
        id: uid("preset", "muehle", "zweier"),
        name: "Zweiertisch Fenster",
        shape: "rect",
        size: "sm",
        floorWidth: null,
        floorHeight: null,
        seatLayout: { top: 1, bottom: 1, left: 0, right: 0 },
        minCapacity: 1,
        maxCapacity: 2,
        isOnlineBookable: true,
        isCombinable: false,
      },
      {
        id: uid("preset", "muehle", "vierer"),
        name: "Vierertisch (kombinierbar)",
        shape: "rect",
        size: "md",
        floorWidth: 8,
        floorHeight: 6,
        seatLayout: { top: 2, bottom: 2, left: 0, right: 0 },
        minCapacity: 2,
        maxCapacity: 4,
        isOnlineBookable: true,
        isCombinable: true,
      },
      {
        id: uid("preset", "muehle", "rund"),
        name: "Runder Stammtisch",
        shape: "round",
        size: "lg",
        floorWidth: null,
        floorHeight: null,
        seatLayout: null,
        minCapacity: 6,
        maxCapacity: 8,
        isOnlineBookable: false,
        isCombinable: false,
      },
    ],
  });

  ctx.manifest.facts.push({
    group: "alte-muehle",
    text: `Closed weekday is always the one four days after the seed day: closed on ${ctx.clock.day(4)} (and every 7 days from there), open today and tomorrow. Lunch 11:30–14:30, dinner 17:30–22:30; Sunday brunch 10:00–14:30 and dinner 17:00–21:30. Table T6 is in maintenance, "Stammtisch" and the Mühlenstube tables are not bookable online, "Theke 1" has no area and is not on the floor plan, T3+T4, W3+W4 and N1+N2 can be combined.`,
  });
}

// ─── Full setup B: Hafenküche ───────────────────────────────────────

export function seedHafenkuecheFloor(ctx: Ctx, venue: Venue) {
  const closed = ctx.clock.weekday(5);

  seedFloor(ctx, venue, {
    closedWeekday: closed,
    areas: [
      { name: "Gastraum", color: "#0f4c5c" },
      { name: "Bar", color: "#e36414" },
      { name: "Kaimauer", color: "#5f0f40" },
      { name: "Kombüse (Chef's Table)", color: "#9a031e", online: false },
    ],
    tags: ["Hafenblick", "Barhocker", "Überdacht", "Rollstuhlgerecht"],
    tables: [
      { name: "G1", area: "Gastraum", min: 1, max: 2, pos: [8, 10], size: "sm", tags: ["Hafenblick"] },
      { name: "G2", area: "Gastraum", min: 1, max: 2, pos: [20, 10], size: "sm", tags: ["Hafenblick"] },
      { name: "G3", area: "Gastraum", min: 2, max: 4, pos: [32, 10], combine: ["G4"], lost: { G4: 0 } },
      { name: "G4", area: "Gastraum", min: 2, max: 4, pos: [44, 10], combine: ["G3"], lost: { G3: 0 }, tags: ["Rollstuhlgerecht"] },
      { name: "G5", area: "Gastraum", min: 4, max: 6, pos: [8, 26], size: "lg", dim: [14, 7], seats: [3, 3, 0, 0] },
      { name: "G6", area: "Gastraum", min: 4, max: 6, pos: [28, 26], size: "lg", dim: [14, 7], seats: [3, 3, 0, 0] },
      { name: "B1", area: "Bar", min: 1, max: 2, pos: [60, 10], shape: "round", size: "sm", tags: ["Barhocker"] },
      { name: "B2", area: "Bar", min: 1, max: 2, pos: [70, 10], shape: "round", size: "sm", tags: ["Barhocker"] },
      { name: "B3", area: "Bar", min: 2, max: 3, pos: [80, 10], shape: "round", size: "md", tags: ["Barhocker"] },
      { name: "K1", area: "Kaimauer", min: 2, max: 4, pos: [8, 60], tags: ["Hafenblick", "Überdacht"] },
      { name: "K2", area: "Kaimauer", min: 2, max: 4, pos: [22, 60], tags: ["Hafenblick"] },
      { name: "K3", area: "Kaimauer", min: 4, max: 8, pos: [38, 60], size: "lg", dim: [18, 8], seats: [4, 4, 0, 0], tags: ["Hafenblick"] },
      { name: "Chef's Table", area: "Kombüse (Chef's Table)", min: 6, max: 10, pos: [64, 58], size: "lg", dim: [22, 9], seats: [5, 5, 0, 0] },
    ],
    shifts: [
      { days: [0, 1, 2, 3, 6], name: "Abend", start: "17:00", end: "23:00", capacity: 50 },
      // Friday and Saturday run until 01:00 the next day.
      { days: [4, 5], name: "Abend & Bar", start: "17:00", end: "25:00", capacity: 70 },
      { days: [5, 6], name: "Mittag", start: "12:00", end: "15:00", capacity: 40 },
    ],
    elements: (areaIds) => [
      { id: uid("fp", "hafen", "wall-main"), type: "wall", points: box(4, 4, 96, 48), thickness: 2 },
      { id: uid("fp", "hafen", "divider-bar"), type: "divider", points: [{ x: 56, y: 4 }, { x: 56, y: 48 }] },
      { id: uid("fp", "hafen", "door"), type: "door", x: 50, y: 48, width: 6, angle: 0 },
      { id: uid("fp", "hafen", "label-elbe"), type: "label", x: 30, y: 84, text: "Elbe" },
      {
        id: uid("fp", "hafen", "area-kai"),
        type: "areaShape",
        areaId: areaIds["Kaimauer"],
        points: [{ x: 4, y: 54 }, { x: 60, y: 54 }, { x: 60, y: 76 }, { x: 4, y: 76 }],
        fillColor: "#5f0f40",
      },
    ],
    presets: [
      {
        id: uid("preset", "hafen", "bar"),
        name: "Barhocker-Tisch",
        shape: "round",
        size: "sm",
        floorWidth: null,
        floorHeight: null,
        seatLayout: null,
        minCapacity: 1,
        maxCapacity: 2,
        isOnlineBookable: true,
        isCombinable: false,
      },
    ],
  });

  ctx.manifest.facts.push({
    group: "hafenkueche",
    text: `Closed weekday is always the one five days after the seed day: closed on ${ctx.clock.day(5)}, open today and tomorrow. Dinner 17:00–23:00, Friday and Saturday 17:00–01:00 (stored as end time "25:00"), lunch 12:00–15:00 on Saturday and Sunday. Slots every 15 minutes.`,
  });
}

// ─── Smaller tenants ────────────────────────────────────────────────

interface SimpleFloor {
  areas: { name: string; online?: boolean; tables: [name: string, min: number, max: number][] }[];
  shifts: ShiftDef[];
  tags?: string[];
}

function seedSimpleFloor(ctx: Ctx, venue: Venue, floor: SimpleFloor) {
  const tables: TableDef[] = [];
  floor.areas.forEach((area, ai) => {
    area.tables.forEach(([name, min, max], ti) => {
      tables.push({
        name,
        area: area.name,
        min,
        max,
        pos: grid(ti, 6, 8 + ai * 34),
        size: max > 4 ? "lg" : max > 2 ? "md" : "sm",
      });
    });
  });
  seedFloor(ctx, venue, {
    areas: floor.areas.map((a) => ({ name: a.name, online: a.online })),
    tags: floor.tags,
    tables,
    shifts: floor.shifts,
  });
}

export function seedSmallFloors(ctx: Ctx, venues: Map<string, Venue>) {
  const v = (key: string) => {
    const venue = venues.get(key);
    if (!venue) throw new Error(`unknown venue ${key}`);
    return venue;
  };

  seedSimpleFloor(ctx, v("weinstube-rebstock"), {
    areas: [
      { name: "Schankraum", tables: [["S1", 1, 2], ["S2", 1, 2], ["S3", 2, 4], ["S4", 2, 4], ["S5", 4, 6]] },
      { name: "Gewölbekeller", tables: [["K1", 2, 4], ["K2", 4, 8], ["K3", 6, 10]] },
    ],
    tags: ["Gewölbe", "Stehtisch"],
    shifts: [
      { days: [1, 2, 3, 4, 5, 6], name: "Weinstube", start: "16:00", end: "23:00", capacity: 8 },
      { days: [0], name: "Ruhetag-Verkostung (pausiert)", start: "18:00", end: "21:00", capacity: 4, active: false },
    ],
  });

  seedSimpleFloor(ctx, v("biergarten-am-see"), {
    areas: [
      { name: "Unter den Kastanien", tables: [["B1", 4, 8], ["B2", 4, 8], ["B3", 4, 8], ["B4", 6, 10], ["B5", 6, 10], ["B6", 8, 20]] },
    ],
    shifts: [{ days: ALL_DAYS, name: "Biergarten", start: "11:00", end: "22:00", capacity: 120 }],
  });

  seedSimpleFloor(ctx, v("grillhaus-feuerstelle"), {
    areas: [{ name: "Grillstube", tables: [["1", 2, 4], ["2", 2, 4], ["3", 4, 6], ["4", 4, 6], ["5", 1, 2]] }],
    shifts: [{ days: ALL_DAYS, name: "Abend", start: "17:00", end: "23:00", capacity: 40 }],
  });

  seedSimpleFloor(ctx, v("cafe-morgenrot"), {
    areas: [
      { name: "Café", tables: [["1", 1, 2], ["2", 1, 2], ["3", 2, 4], ["4", 2, 4], ["5", 2, 4], ["6", 4, 6]] },
      { name: "Hof", tables: [["H1", 2, 4], ["H2", 2, 4]] },
    ],
    shifts: [{ days: ALL_DAYS, name: "Frühstück & Kuchen", start: "08:00", end: "18:00", capacity: 30 }],
  });

  seedSimpleFloor(ctx, v("green-fork"), {
    areas: [
      { name: "Dining Room", tables: [["D1", 1, 2], ["D2", 1, 2], ["D3", 2, 4], ["D4", 2, 4], ["D5", 4, 6], ["D6", 4, 8]] },
      { name: "Terrace", tables: [["P1", 2, 4], ["P2", 2, 4], ["P3", 2, 4]] },
      { name: "Private Room", online: false, tables: [["Long Table", 8, 14]] },
    ],
    tags: ["Window", "Wheelchair accessible"],
    shifts: [
      { days: ALL_DAYS, name: "Lunch", start: "12:00", end: "15:00", capacity: 40 },
      { days: ALL_DAYS, name: "Dinner", start: "18:00", end: "23:00", capacity: 60 },
    ],
  });

  seedSimpleFloor(ctx, v("bistro-morgenstund"), {
    areas: [{ name: "Bistro", tables: [["1", 1, 2], ["2", 1, 2], ["3", 2, 4], ["4", 2, 4], ["5", 4, 6]] }],
    shifts: [{ days: [0, 1, 2, 3, 4, 5], name: "Mittagstisch", start: "11:00", end: "16:00", capacity: 24 }],
  });

  seedSimpleFloor(ctx, v("pizzeria-vesuvio"), {
    areas: [{ name: "Sala", tables: [["1", 2, 4], ["2", 2, 4], ["3", 2, 4], ["4", 4, 6], ["5", 4, 8]] }],
    shifts: [
      { days: ALL_DAYS, name: "Pranzo", start: "12:00", end: "14:30", capacity: 30 },
      { days: ALL_DAYS, name: "Cena", start: "17:30", end: "23:00", capacity: 40 },
    ],
  });

  seedSimpleFloor(ctx, v("eiscafe-venezia"), {
    areas: [
      { name: "Salon", tables: [["1", 1, 2], ["2", 1, 2], ["3", 2, 4], ["4", 2, 4], ["5", 2, 4], ["6", 4, 6], ["7", 4, 8]] },
    ],
    shifts: [{ days: ALL_DAYS, name: "Eiscafé", start: "10:00", end: "21:00", capacity: 40 }],
  });

  // zum-loewen (status setup) deliberately gets nothing.
}

/**
 * A table is "occupied" exactly while a party is seated at it (the rule is
 * written down in lib/table-state.ts). The server sets that when it seats a
 * reservation; the seed writes its rows directly, so it does the same here,
 * after every reservation exists: each table of a seated reservation, also
 * every table of a combination, becomes occupied.
 *
 * That includes the party that was seated yesterday and never closed
 * (alte-muehle, "stale-seated"): nobody freed its table, so it still shows
 * as occupied this morning. Setting it free by hand completes that
 * reservation, which is how staff get rid of it.
 */
export function occupySeatedTables(ctx: Ctx) {
  const tableById = new Map(ctx.rows.tables.map((t) => [t.id, t]));
  const occupied = new Set<string>();
  for (const r of ctx.rows.reservations) {
    if (r.status !== "seated") continue;
    const combined = Array.isArray(r.combinedTableIds) ? (r.combinedTableIds as string[]) : [];
    for (const id of new Set([...(r.tableId ? [r.tableId] : []), ...combined])) {
      const table = tableById.get(id);
      // A table in maintenance stays in maintenance, as in lib/table-sync.ts.
      if (!table || table.status === "maintenance") continue;
      table.status = "occupied";
      occupied.add(id);
    }
  }
  ctx.manifest.facts.push({
    group: "Tables",
    text: `Every table with a seated reservation has status "occupied" (${occupied.size} tables at seed time), including the table of yesterday's party that was never closed (alte-muehle, stale-seated). All other tables are "free", except T6 at alte-muehle (maintenance).`,
  });
}
