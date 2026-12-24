/**
 * Everything a restaurant keeps in Platzeo, as files for its owner
 * (S3PR-05): the "bereitgestellte Exportmechanismus" of AGB § 15 and what an
 * owner takes along after the contract (§ 18).
 *
 * Per restaurant, in a folder named after its slug:
 *  - restaurant.json   settings, areas, tags, tables, shifts, special days,
 *                      the loyalty programme with its rewards, events,
 *                      activities with categories, hours and blocks
 *  - daten.json        guests, reservations, loyalty cards with their
 *                      transactions, event sign-ups, activity bookings
 *  - reservierungen.csv, gaeste.csv   the same reservations and guests for
 *                      a spreadsheet (semicolons, UTF-8 with BOM, CRLF)
 *
 * No secrets: no API keys, webhooks (their secrets and headers), staff
 * devices, login or wallet tokens, password hashes or QR tokens. Rows are
 * passed through `withoutSecrets`, which drops every field whose name says
 * token, secret, hash, password or serial number, so a column added later
 * does not slip out unnoticed.
 *
 * Reading only; the route writes the activity log entry.
 */
import { asc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  areas,
  eventSignups,
  events,
  guests,
  loyaltyCards,
  loyaltyPrograms,
  loyaltyRewards,
  loyaltyTransactions,
  reservations,
  resourceBlocks,
  resourceBookings,
  resourceCategories,
  resourceOpeningHours,
  resources,
  restaurantClosures,
  restaurants,
  shifts,
  tables,
  tags,
} from "@/lib/db/schema";
import { DEFAULT_TIMEZONE } from "@/lib/dates";
import { displayEmail } from "@/lib/guest-placeholder";
import { csvCell, germanDateTime, germanDay } from "@/app/api/admin/guests/_lib/export-format";
import type { ZipEntry } from "@/lib/zip";

/** Field names that never leave the database in an export. */
const SECRET_FIELD = /token|secret|hash|password|serial/i;

/** A copy of a row without fields whose name marks them as a secret. */
export function withoutSecrets<T extends Record<string, unknown>>(row: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (!SECRET_FIELD.test(key)) out[key] = value;
  }
  return out as Partial<T>;
}

const clean = <T extends Record<string, unknown>>(rows: T[]) => rows.map(withoutSecrets);

export type RestaurantExport = NonNullable<Awaited<ReturnType<typeof loadRestaurantExport>>>;

/** All rows of one restaurant, or null when there is no such restaurant. */
export async function loadRestaurantExport(restaurantId: string) {
  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.id, restaurantId)).limit(1);
  if (!restaurant) return null;
  const rid = restaurantId;

  const [
    areaRows,
    tagRows,
    tableRows,
    shiftRows,
    closureRows,
    programRows,
    eventRows,
    categoryRows,
    resourceRows,
    bookingRows,
    guestRows,
    reservationRows,
  ] = await Promise.all([
    db.select().from(areas).where(eq(areas.restaurantId, rid)).orderBy(asc(areas.name)),
    db.select().from(tags).where(eq(tags.restaurantId, rid)).orderBy(asc(tags.name)),
    db.select().from(tables).where(eq(tables.restaurantId, rid)).orderBy(asc(tables.name)),
    db.select().from(shifts).where(eq(shifts.restaurantId, rid)).orderBy(asc(shifts.dayOfWeek), asc(shifts.startTime)),
    db.select().from(restaurantClosures).where(eq(restaurantClosures.restaurantId, rid)),
    db.select().from(loyaltyPrograms).where(eq(loyaltyPrograms.restaurantId, rid)),
    db.select().from(events).where(eq(events.restaurantId, rid)).orderBy(asc(events.startsAt)),
    db.select().from(resourceCategories).where(eq(resourceCategories.restaurantId, rid)),
    db.select().from(resources).where(eq(resources.restaurantId, rid)),
    db.select().from(resourceBookings).where(eq(resourceBookings.restaurantId, rid)).orderBy(asc(resourceBookings.startsAt)),
    db.select().from(guests).where(eq(guests.restaurantId, rid)).orderBy(asc(guests.lastName), asc(guests.firstName)),
    db
      .select()
      .from(reservations)
      .where(eq(reservations.restaurantId, rid))
      .orderBy(asc(reservations.date), asc(reservations.time)),
  ]);

  const programIds = programRows.map((p) => p.id);
  const eventIds = eventRows.map((e) => e.id);
  const resourceIds = resourceRows.map((r) => r.id);
  const [rewardRows, cardRows, signupRows, hourRows, blockRows] = await Promise.all([
    programIds.length ? db.select().from(loyaltyRewards).where(inArray(loyaltyRewards.programId, programIds)) : [],
    programIds.length ? db.select().from(loyaltyCards).where(inArray(loyaltyCards.programId, programIds)) : [],
    eventIds.length
      ? db.select().from(eventSignups).where(inArray(eventSignups.eventId, eventIds)).orderBy(asc(eventSignups.createdAt))
      : [],
    resourceIds.length
      ? db.select().from(resourceOpeningHours).where(inArray(resourceOpeningHours.resourceId, resourceIds))
      : [],
    resourceIds.length ? db.select().from(resourceBlocks).where(inArray(resourceBlocks.resourceId, resourceIds)) : [],
  ]);
  const cardIds = cardRows.map((c) => c.id);
  const transactionRows = cardIds.length
    ? await db
        .select()
        .from(loyaltyTransactions)
        .where(inArray(loyaltyTransactions.cardId, cardIds))
        .orderBy(asc(loyaltyTransactions.createdAt))
    : [];

  return {
    restaurant,
    areas: areaRows,
    tags: tagRows,
    tables: tableRows,
    shifts: shiftRows,
    closures: closureRows,
    programs: programRows,
    rewards: rewardRows,
    events: eventRows,
    signups: signupRows,
    categories: categoryRows,
    resources: resourceRows,
    openingHours: hourRows,
    blocks: blockRows,
    bookings: bookingRows,
    guests: guestRows,
    reservations: reservationRows,
    cards: cardRows,
    transactions: transactionRows,
  };
}

const RESERVATION_STATUS: Record<string, string> = {
  pending: "Anfrage",
  confirmed: "Bestätigt",
  seated: "Am Tisch",
  completed: "Abgeschlossen",
  cancelled: "Storniert",
  no_show: "Nicht erschienen",
};
const SOURCE: Record<string, string> = {
  online: "Online",
  phone: "Telefon",
  walkin: "Walk-in",
  google: "Google",
  api: "API",
};

const csv = (rows: unknown[][]) =>
  `﻿${rows.map((r) => r.map((v) => csvCell(v as string | number | null | undefined)).join(";")).join("\r\n")}\r\n`;

function reservationsCsv(data: RestaurantExport, tz: string): string {
  const guestById = new Map(data.guests.map((g) => [g.id, g]));
  const tableName = new Map(data.tables.map((t) => [t.id, t.name]));
  const header = [
    "Datum",
    "Uhrzeit",
    "Personen",
    "Dauer (Minuten)",
    "Status",
    "Tisch",
    "Vorname",
    "Nachname",
    "E-Mail",
    "Telefon",
    "Anlass",
    "Notizen",
    "Zusatzangaben",
    "Kanal",
    "Angelegt am",
    "Reservierungs-ID",
    "Gast-ID",
  ];
  const rows = data.reservations.map((r) => {
    const g = guestById.get(r.guestId);
    const tableIds = [r.tableId, ...((r.combinedTableIds as string[] | null) ?? [])].filter(
      (id, i, all): id is string => !!id && all.indexOf(id) === i,
    );
    return [
      germanDay(r.date),
      r.time.slice(0, 5),
      r.partySize,
      r.durationMinutes,
      RESERVATION_STATUS[r.status] ?? r.status,
      tableIds.map((id) => tableName.get(id) ?? "").filter(Boolean).join(" + "),
      g?.firstName ?? "",
      g?.lastName ?? "",
      displayEmail(g?.email),
      g?.phone ?? "",
      r.occasion ?? "",
      r.notes ?? "",
      (r.customFields ?? []).map((f) => `${f.label}: ${f.value}`).join(" | "),
      SOURCE[r.source] ?? r.source,
      germanDateTime(r.createdAt, tz),
      r.id,
      r.guestId,
    ];
  });
  return csv([header, ...rows]);
}

function guestsCsv(data: RestaurantExport, tz: string): string {
  const header = [
    "Vorname",
    "Nachname",
    "E-Mail",
    "Telefon",
    "Notizen",
    "Newsletter",
    "Newsletter zugestimmt am",
    "No-Shows",
    "Gastkonto",
    "Angelegt am",
    "Geändert am",
    "Gast-ID",
  ];
  const rows = data.guests.map((g) => [
    g.firstName,
    g.lastName,
    displayEmail(g.email),
    g.phone ?? "",
    g.notes ?? "",
    g.marketingConsent ? "Ja" : "Nein",
    germanDateTime(g.marketingConsentAt, tz),
    g.noShowCount,
    g.accountId ? "Ja" : "Nein",
    germanDateTime(g.createdAt, tz),
    germanDateTime(g.updatedAt, tz),
    g.id,
  ]);
  return csv([header, ...rows]);
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** The files of one restaurant, under `folder/` (no folder when empty). */
export function restaurantExportFiles(
  data: RestaurantExport,
  exportedAt: Date,
  folder = "",
  tz: string = DEFAULT_TIMEZONE,
): ZipEntry[] {
  const at = exportedAt.toISOString();
  const prefix = folder ? `${folder}/` : "";
  return [
    {
      name: `${prefix}restaurant.json`,
      content: json({
        exportiertAm: at,
        restaurant: withoutSecrets(data.restaurant),
        bereiche: clean(data.areas),
        tags: clean(data.tags),
        tische: clean(data.tables),
        oeffnungszeiten: clean(data.shifts),
        schliesstage: clean(data.closures),
        treueprogramm: clean(data.programs),
        praemien: clean(data.rewards),
        veranstaltungen: clean(data.events),
        aktivitaetenKategorien: clean(data.categories),
        aktivitaeten: clean(data.resources),
        aktivitaetenZeiten: clean(data.openingHours),
        aktivitaetenSperrzeiten: clean(data.blocks),
      }),
    },
    {
      name: `${prefix}daten.json`,
      content: json({
        exportiertAm: at,
        gaeste: clean(data.guests),
        reservierungen: clean(data.reservations),
        treuekarten: clean(data.cards),
        treuekartenBuchungen: clean(data.transactions),
        veranstaltungsAnmeldungen: clean(data.signups),
        aktivitaetenBuchungen: clean(data.bookings),
      }),
    },
    { name: `${prefix}reservierungen.csv`, content: reservationsCsv(data, tz) },
    { name: `${prefix}gaeste.csv`, content: guestsCsv(data, tz) },
  ];
}

/** "Platzeo-Export_hafenkueche_2026-10-12.zip" and its plain ASCII twin for old clients. */
export function exportZipName(slug: string, day: string): string {
  const safe = slug.replace(/[^a-z0-9-]/gi, "").slice(0, 60) || "restaurant";
  return `Platzeo-Export_${safe}_${day}.zip`;
}
