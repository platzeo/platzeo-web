/**
 * Everything a restaurant keeps in Platzeo, as files for its owner
 * (S3PR-05): the "bereitgestellte Exportmechanismus" of AGB § 15 and what an
 * owner takes along after the contract (§ 18).
 *
 * Per restaurant, in a folder named after its slug:
 *  - restaurant.json   settings, areas, tags, tables, shifts, special days,
 *                      the loyalty programme with its rewards, events,
 *                      activities with categories, hours and blocks
 *  - daten.json        guests, reservations and their series, loyalty cards with their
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
import { asc, eq, getTableColumns, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  areas,
  eventSignups,
  events,
  guestMailTexts,
  guests,
  loyaltyCards,
  loyaltyPrograms,
  loyaltyRewards,
  loyaltyTransactions,
  reservationChangeRequests,
  reservationSeries,
  reservations,
  resourceBlocks,
  resourceBookings,
  resourceCategories,
  resourceOpeningHours,
  resources,
  restaurantClosures,
  restaurants,
  reviewMailSettings,
  shifts,
  smsSettings,
  tables,
  tags,
  voucherEntries,
  voucherWithdrawals,
  vouchers,
  waitlistEntries,
} from "@/lib/db/schema";
import { DEFAULT_TIMEZONE } from "@/lib/dates";
import { displayEmail } from "@/lib/guest-placeholder";
import { smsConfigured } from "@/lib/sms/seven";
import { germanDateTime } from "@/app/api/admin/guests/_lib/export-format";
import { shortCode } from "@/lib/vouchers/code";
import { csvText } from "./csv";
import { reservationRows } from "./reservations-csv";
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
    waitlistRows,
    changeRequestRows,
    textRows,
    reviewRows,
    seriesRows,
    voucherRows,
    voucherEntryRows,
    withdrawalRows,
    smsRows,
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
    db.select().from(waitlistEntries).where(eq(waitlistEntries.restaurantId, rid)).orderBy(asc(waitlistEntries.date)),
    db.select().from(reservationChangeRequests).where(eq(reservationChangeRequests.restaurantId, rid)),
    db.select().from(guestMailTexts).where(eq(guestMailTexts.restaurantId, rid)),
    db.select().from(reviewMailSettings).where(eq(reviewMailSettings.restaurantId, rid)),
    db.select().from(reservationSeries).where(eq(reservationSeries.restaurantId, rid)).orderBy(asc(reservationSeries.startDate)),
    db.select().from(vouchers).where(eq(vouchers.restaurantId, rid)).orderBy(asc(vouchers.createdAt)),
    db
      .select(getTableColumns(voucherEntries))
      .from(voucherEntries)
      .innerJoin(vouchers, eq(vouchers.id, voucherEntries.voucherId))
      .where(eq(vouchers.restaurantId, rid))
      .orderBy(asc(voucherEntries.seq)),
    db.select().from(voucherWithdrawals).where(eq(voucherWithdrawals.restaurantId, rid)).orderBy(asc(voucherWithdrawals.receivedAt)),
    smsConfigured() ? db.select().from(smsSettings).where(eq(smsSettings.restaurantId, rid)) : null,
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
    waitlist: waitlistRows,
    changeRequests: changeRequestRows,
    series: seriesRows,
    // The whole code is money, and this file is passed around.
    vouchers: voucherRows.map((v) => ({ ...v, code: shortCode(v.code), oldCodes: v.oldCodes.map(shortCode) })),
    voucherWithdrawals: withdrawalRows,
    voucherEntries: voucherEntryRows,
    cards: cardRows,
    transactions: transactionRows,
    guestTexts: textRows,
    reviewSettings: reviewRows,
    smsSettings: smsRows,
  };
}

function reservationsCsv(data: RestaurantExport, tz: string): string {
  const guestById = new Map(data.guests.map((g) => [g.id, g]));
  return csvText(
    reservationRows(
      data.reservations.map((r) => ({ reservation: r, guest: guestById.get(r.guestId) })),
      new Map(data.tables.map((t) => [t.id, t.name])),
      tz,
    ),
  );
}

function guestsCsv(data: RestaurantExport, tz: string): string {
  const header = [
    "Vorname",
    "Nachname",
    "E-Mail",
    "Telefon",
    "Notizen",
    "VIP",
    "Allergien",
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
    g.vip ? "Ja" : "Nein",
    g.allergies ?? "",
    g.marketingConsent ? "Ja" : "Nein",
    germanDateTime(g.marketingConsentAt, tz),
    g.noShowCount,
    g.accountId ? "Ja" : "Nein",
    germanDateTime(g.createdAt, tz),
    germanDateTime(g.updatedAt, tz),
    g.id,
  ]);
  return csvText([header, ...rows]);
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
        texteAnGaeste: clean(data.guestTexts),
        bewertungen: clean(data.reviewSettings),
        ...(data.smsSettings ? { sms: clean(data.smsSettings) } : {}),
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
        warteliste: clean(data.waitlist),
        aenderungswuensche: clean(data.changeRequests),
        serien: clean(data.series),
        treuekarten: clean(data.cards),
        treuekartenBuchungen: clean(data.transactions),
        veranstaltungsAnmeldungen: clean(data.signups),
        aktivitaetenBuchungen: clean(data.bookings),
        gutscheine: clean(data.vouchers),
        gutscheinBuchungen: clean(data.voucherEntries),
        gutscheinWiderrufe: clean(data.voucherWithdrawals),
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
