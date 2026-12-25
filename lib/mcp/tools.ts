/**
 * The tools of the MCP server: what an AI assistant can do in a restaurant.
 *
 * Each tool runs one or more admin route handlers (lib/mcp/call.ts) and
 * trims the answer to what the assistant needs. Access is decided by the
 * routes, as for the admin; `needs` only decides which tools are listed, so
 * an assistant is not offered what its token cannot do.
 *
 * Descriptions are in English for the model; the routes' messages, which the
 * assistant passes on to the person, are German.
 */
import { paymentsConfigured } from "@/lib/payments/config";
import { paymentWords, type PaymentBrief } from "@/lib/payments/words";
import { z } from "zod";
import { and, asc, eq } from "drizzle-orm";
import { todayStr } from "@/lib/dates";
import { db } from "@/lib/db";
import { docArticles, docCategories } from "@/lib/db/schema";
import { getPublishedArticleBySlug } from "@/lib/docs";
import { FEDERAL_STATE_CODES, stateOfRestaurant } from "@/lib/federal-state";
import { holidayName, holidaysOfYear } from "@/lib/holidays";
import { LOYALTY_ADDON, PLAN_LIST, RESERVATION_PACK, TRIAL_DAYS, VAT_PERCENT } from "@/lib/billing/plans";
import { appBaseUrl } from "@/lib/security";
import { loadEntryWarnings } from "@/lib/entry-hints";
import { REMINDER_SEND_AT_KEYS } from "@/lib/reminder-time";
import { callRoute, handler } from "./call";
import { mcpCaller } from "./context";
import {
  answer,
  confirmField,
  dateField,
  list,
  pick,
  timeField,
  tool,
  uuidField,
  type McpTool,
  type Row,
  type ToolResult,
} from "./kit";
import * as setupRoute from "@/app/api/admin/setup/route";
import * as restaurantRoute from "@/app/api/admin/restaurant/route";
import * as shiftsRoute from "@/app/api/admin/shifts/route";
import * as closuresRoute from "@/app/api/admin/shifts/closures/route";
import * as areasRoute from "@/app/api/admin/areas/route";
import * as tablesRoute from "@/app/api/admin/tables/route";
import * as tableRoute from "@/app/api/admin/tables/[id]/route";
import * as tableAvailabilityRoute from "@/app/api/admin/tables/availability/route";
import * as reservationsRoute from "@/app/api/admin/reservations/route";
import * as reservationRoute from "@/app/api/admin/reservations/[id]/route";
import * as reservationSummaryRoute from "@/app/api/admin/reservations/summary/route";
import { SITE_TOOLS, tableExtraInput } from "./tools-site";
import { OFFER_TOOLS } from "./tools-offers";
import { INSIGHT_TOOLS } from "./tools-insights";

export type { McpTool, ToolResult } from "./kit";

const RESTAURANT_FIELDS = [
  "id",
  "name",
  "slug",
  "status",
  "description",
  "address",
  "city",
  "country",
  "phone",
  "email",
  "impressumUrl",
  "privacyUrl",
  "bookingPageActive",
  "minAdvanceHours",
  "maxAdvanceDays",
  "slotIntervalMinutes",
  "defaultTurnoverMinutes",
  "turnoverByPartySize",
  "bufferMinutes",
  "minPartySize",
  "maxPartySize",
  "sameDayCutoff",
  "federalState",
  "requestModeAbovePartySize",
  "confirmationMode",
  "requireEmailVerification",
  "tableWarningMinutes",
  "guestChangeHours",
  "reminderSendAt",
  "waitlistEnabled",
  "waitlistOfferMinutes",
  "areaChoiceEnabled",
  "groupRequestsEnabled",
  "guaranteeMode",
  "guaranteeCentsPerPerson",
  "guaranteeFromPartySize",
  "guaranteeDeadlineHours",
] as const;

const SHIFT_FIELDS = ["dayOfWeek", "name", "startTime", "endTime", "guestsPerStart", "isActive"] as const;
const TABLE_FIELDS = ["id", "name", "areaId", "minCapacity", "maxCapacity", "isOnlineBookable", "isCombinable", "status"] as const;
const AREA_FIELDS = ["id", "name", "isActive", "isOnlineBookable", "sortOrder", "color"] as const;

/** Deposits and cards are not mentioned where guests cannot pay. */
const PAYMENTS = paymentsConfigured();
const keepPaymentField = z.boolean().optional().describe("The guest cancelled too late: keep the deposit or the card.");

const revisionField = z
  .number()
  .int()
  .min(1)
  .optional()
  .describe("The revision you read. The change is refused when somebody else has changed the same thing since.");

function reservationOf(row: unknown): Row {
  const r = (row ?? {}) as Row;
  const guest = r.guest as Row | null | undefined;
  const table = r.table as Row | null | undefined;
  return {
    ...pick(r, ["id", "date", "status", "waitingFor", "partySize", "durationMinutes", "source", "occasion", "notes", "tableId", "declined", "withdrawn", "offeredUntil", "guestNotified", "revision"]),
    ...(r.payment ? { payment: paymentWords(r.payment as PaymentBrief) } : {}),
    time: typeof r.time === "string" ? r.time.slice(0, 5) : r.time,
    guest: guest ? pick(guest, ["id", "firstName", "lastName", "email", "phone", "noShowCount", "notes"]) : null,
    table: table ? pick(table, ["id", "name"]) : null,
  };
}

/**
 * The answer of a tool that entered or moved a reservation, with what the
 * admin tells staff in the form: closed that day, outside the hours, over a
 * limit for online booking. The reservation is stored all the same.
 */
async function withWarnings(result: ToolResult): Promise<ToolResult> {
  const restaurantId = mcpCaller()?.restaurantId;
  if (!result.ok || !restaurantId) return result;
  const row = result.data as Row;
  const { id, date, time, partySize, source } = row;
  // A walk-in stands at the door already.
  if (source === "walkin" || typeof id !== "string" || typeof date !== "string" || typeof time !== "string") return result;
  const warnings = await loadEntryWarnings(restaurantId, { id, date, time, partySize: Number(partySize) });
  return warnings.length > 0 ? { ok: true, data: { ...row, warnings } } : result;
}

// ── Setup ─────────────────────────────────────────────────────────

const serviceInput = z.object({
  name: z.string().max(100).optional().describe('Name of the service, e.g. "Mittag" or "Abend". Optional.'),
  startTime: timeField.describe("Opening time and first time guests can book, HH:MM"),
  endTime: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .describe(
      "Closing time, HH:MM. Past midnight add 24 hours: 01:30 next day is 25:30. The last time guests can book is this minus the time a party keeps its table.",
    ),
  guestsPerStart: z
    .number()
    .int()
    .min(1)
    .max(1000)
    .nullable()
    .optional()
    .describe("Most guests that may arrive at one start time when booking online, e.g. 20 at 19:00. Leave out for no limit."),
});

const shiftInput = serviceInput.extend({
  dayOfWeek: z.number().int().min(0).max(6).describe("0 = Monday … 6 = Sunday"),
  isActive: z.boolean().optional(),
});

const tableInput = z.object({
  name: z.string().min(1).max(60).describe('What staff call the table, e.g. "1", "T4" or "Fenster 2"'),
  minCapacity: z.number().int().min(1).describe("Fewest guests the table is given to"),
  maxCapacity: z.number().int().min(1).describe("Most guests that fit"),
  areaId: z.string().uuid().nullable().optional().describe("Area (room, terrace) the table is in, from list_areas"),
  isOnlineBookable: z.boolean().optional().describe("Guests can get this table when booking online. Default true."),
  isCombinable: z.boolean().optional().describe("May be pushed together with other tables for larger parties"),
});

const SETUP: McpTool[] = [
  tool({
    name: "get_setup_status",
    title: "Einrichtung: Stand",
    description:
      "What the restaurant still needs before guests can book online: opening hours (hasHours), at least one table (hasTables), an imprint (hasImprint: a link to the restaurant's own imprint, or the facts for the imprint Platzeo generates, entered by the owner in the admin under Buchungsseite; required to go live), the booking page switched on (bookingPageActive), and whether the owner's email address is confirmed (emailVerified, required to go live). Also hints that do not block going live: contact data and the link to a privacy policy. Call this first.",
    needs: ["settings.read"],
    input: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async () =>
      answer(await callRoute(handler(setupRoute.GET), { method: "GET", path: "/api/admin/setup" }), (data) => ({
        ...pick(data, ["status", "slug", "hasHours", "hasTables", "hasContact", "hasImprintLink", "hasImprint", "hasPrivacyLink", "bookingPageActive", "complete", "steps", "emailVerified"]),
        bookingPageUrl: `https://${(data as Row).slug}.platzeo.de`,
        today: todayStr(),
      })),
  }),
  tool({
    name: "get_restaurant",
    title: "Restaurant ansehen",
    description:
      "The restaurant's profile (name, description, address, contact, links to imprint and privacy policy) and its booking rules (lead time, booking window, slot interval, how long a table is held, buffer, largest party, instant or request confirmation).",
    needs: ["settings.read"],
    input: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async () =>
      answer(await callRoute(handler(restaurantRoute.GET), { method: "GET", path: "/api/admin/restaurant" }), (data) => ({
        ...pick(data, RESTAURANT_FIELDS),
        today: todayStr(),
      })),
  }),
  tool({
    name: "update_restaurant",
    title: "Restaurant ändern",
    description:
      "Changes the profile or the booking rules. Send only the fields that change. Profile: name, description, address, city, phone, email (the restaurant's contact address for guests), impressumUrl and privacyUrl (full https:// links to the restaurant's own pages). Booking rules: minAdvanceHours (how many hours ahead a guest must book), maxAdvanceDays (how far ahead guests can book), slotIntervalMinutes (15 or 30 are usual), defaultTurnoverMinutes (how long a party keeps its table), turnoverByPartySize (per party size, e.g. {\"6\": 150}), bufferMinutes (time to clear a table), minPartySize and maxPartySize (smallest and largest party that can book online), sameDayCutoff (from this time on, e.g. \"17:00\", guests cannot book for the same day; null for no such time), requestModeAbovePartySize (larger parties only send a request), confirmationMode (\"instant\": bookings are confirmed at once, \"request\": the restaurant confirms each one), requireEmailVerification (online guests confirm their address before the booking counts), guestChangeHours (guests can change a reservation online until this many hours before the visit), reminderSendAt (when guests are reminded: \"day_before\", \"two_days\" or \"morning\", at 9 on the day), waitlistEnabled (guests can join a waitlist on a full day; staff offer them a table that becomes free), waitlistOfferMinutes (how long a guest has to accept an offered table), areaChoiceEnabled (guests pick an area such as the terrace while booking), groupRequestsEnabled (parties above maxPartySize can send a request with a message), tableWarningMinutes (staff are warned this long before the next party needs a table), no-show protection: guaranteeMode (off, \"card\": guests leave a card that can be charged when they do not come, \"deposit\": guests pay ahead; needs a connected Stripe account), guaranteeCentsPerPerson (amount per person in cents), guaranteeFromPartySize (asked from this party size on), guaranteeDeadlineHours (cancelling is free until this many hours before the visit). Opening hours: federalState (two letters, e.g. BY; decides which public holidays list_holidays names). The look and texts of the booking page are update_booking_page.",
    needs: ["settings.profile", "settings.booking_rules", "settings.hours"],
    input: z.object({
      name: z.string().min(1).max(120).optional(),
      description: z.string().max(2000).optional(),
      address: z.string().max(300).optional().describe("Street and number"),
      city: z.string().max(120).optional().describe("Postcode and town"),
      phone: z.string().max(50).optional(),
      email: z.string().optional(),
      impressumUrl: z.string().optional(),
      privacyUrl: z.string().optional(),
      minAdvanceHours: z.number().int().optional(),
      maxAdvanceDays: z.number().int().optional(),
      slotIntervalMinutes: z.number().int().optional(),
      defaultTurnoverMinutes: z.number().int().optional(),
      turnoverByPartySize: z.record(z.string(), z.number().int()).optional(),
      bufferMinutes: z.number().int().optional(),
      minPartySize: z.number().int().optional(),
      maxPartySize: z.number().int().optional(),
      sameDayCutoff: timeField.nullable().optional(),
      federalState: z.enum(FEDERAL_STATE_CODES).nullable().optional(),
      requestModeAbovePartySize: z.number().int().nullable().optional(),
      confirmationMode: z.enum(["instant", "request"]).optional(),
      requireEmailVerification: z.boolean().optional(),
      guestChangeHours: z.number().int().optional(),
      reminderSendAt: z.enum(REMINDER_SEND_AT_KEYS).optional(),
      waitlistEnabled: z.boolean().optional(),
      waitlistOfferMinutes: z.number().int().optional(),
      areaChoiceEnabled: z.boolean().optional(),
      groupRequestsEnabled: z.boolean().optional(),
      tableWarningMinutes: z.number().int().optional(),
      guaranteeMode: z.enum(["off", "card", "deposit"]).optional(),
      guaranteeCentsPerPerson: z.number().int().optional(),
      guaranteeFromPartySize: z.number().int().optional(),
      guaranteeDeadlineHours: z.number().int().optional(),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      if (Object.keys(args).length === 0) return { ok: false, message: "Keine Änderung angegeben." };
      return answer(
        await callRoute(handler(restaurantRoute.PUT), { method: "PUT", path: "/api/admin/restaurant", body: args }),
        (data) => pick(data, RESTAURANT_FIELDS),
      );
    },
  }),
  tool({
    name: "get_opening_hours",
    title: "Öffnungszeiten ansehen",
    description:
      "The weekly opening hours as services (shifts). dayOfWeek: 0 = Monday … 6 = Sunday. A day may have several services, e.g. lunch and dinner. Bookable times are derived from them.",
    needs: ["settings.read"],
    input: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async () =>
      answer(
        await callRoute(handler(shiftsRoute.GET), { method: "GET", path: "/api/admin/shifts" }),
        list((row) => pick(row, SHIFT_FIELDS)),
      ),
  }),
  tool({
    name: "set_opening_hours",
    title: "Öffnungszeiten festlegen",
    description:
      "Replaces the whole week of opening hours with the services given. Days that are left out are closed. Read get_opening_hours first when changing a single day, and send the full week back. Two services of one day must not overlap.",
    needs: ["settings.hours"],
    input: z.object({ shifts: z.array(shiftInput).max(70) }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: async (args) =>
      answer(
        await callRoute(handler(shiftsRoute.PUT), {
          method: "PUT",
          path: "/api/admin/shifts",
          body: { shifts: args.shifts.map((s) => ({ ...s, name: s.name ?? "" })) },
        }),
        list((row) => pick(row, SHIFT_FIELDS)),
      ),
  }),
  tool({
    name: "list_closures",
    title: "Besondere Tage ansehen",
    description:
      "Days or periods whose opening differs from the week and that are not over yet. hours is null when the restaurant is closed then (public holiday, company holiday), else the opening times that replace the weekly ones. Where two entries cover a day, the shorter one counts.",
    needs: ["settings.read"],
    input: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async () =>
      answer(await callRoute(handler(closuresRoute.GET), { method: "GET", path: "/api/admin/shifts/closures" })),
  }),
  tool({
    name: "add_closure",
    title: "Schließtag eintragen",
    description: "Closes online booking for one day or a period (up to 366 days), e.g. a public holiday or company holidays.",
    needs: ["settings.hours"],
    input: z.object({
      startDate: dateField.describe("First closed day, YYYY-MM-DD"),
      endDate: dateField.optional().describe("Last closed day, YYYY-MM-DD. Leave out for a single day."),
      note: z.string().max(200).optional().describe('Shown to staff, e.g. "Betriebsferien"'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    run: async (args) =>
      answer(
        await callRoute(handler(closuresRoute.POST), { method: "POST", path: "/api/admin/shifts/closures", body: args }),
      ),
  }),
  tool({
    name: "add_special_hours",
    title: "Sonderöffnung eintragen",
    description:
      "Opening times for a single date or a few days in a row, in place of the weekly hours, e.g. Christmas Eve from 11:00 to 14:00. To change an entry, remove it with remove_closure and add it again.",
    needs: ["settings.hours"],
    input: z.object({
      startDate: dateField.describe("First day, YYYY-MM-DD"),
      endDate: dateField.optional().describe("Last day, YYYY-MM-DD. Leave out for a single day."),
      hours: z.array(serviceInput).min(1).max(10).describe("The services of each of these days. They must not overlap."),
      note: z.string().max(200).optional().describe('Shown to staff, e.g. "Heiligabend"'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    run: async (args) =>
      answer(
        await callRoute(handler(closuresRoute.POST), { method: "POST", path: "/api/admin/shifts/closures", body: args }),
      ),
  }),
  tool({
    name: "list_holidays",
    title: "Feiertage ansehen",
    description:
      "The public holidays of this and next year in the restaurant's federal state (federalState in get_restaurant; without one the postcode decides), with Christmas Eve and New Year's Eve. They close nothing by themselves: ask what applies on each and enter it with add_closure or add_special_hours.",
    needs: ["settings.read"],
    input: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async () =>
      answer(await callRoute(handler(restaurantRoute.GET), { method: "GET", path: "/api/admin/restaurant" }), (data) => {
        const state = stateOfRestaurant(data as Row);
        const today = todayStr();
        const year = Number(today.slice(0, 4));
        const holidays = state === undefined ? [] : [...holidaysOfYear(year, state), ...holidaysOfYear(year + 1, state)];
        return {
          federalState: state ?? null,
          holidays: holidays
            .filter((h) => h.date >= today)
            .map((h) => ({ date: h.date, name: holidayName(h.key, "de") })),
        };
      }),
  }),
  tool({
    name: "remove_closure",
    title: "Besonderen Tag entfernen",
    description: "Removes an entry of list_closures. The weekly opening hours apply on those days again.",
    needs: ["settings.hours"],
    input: z.object({ id: uuidField("closure, from list_closures"), confirm: confirmField }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: async (args) =>
      answer(
        await callRoute(handler(closuresRoute.DELETE), {
          method: "DELETE",
          path: "/api/admin/shifts/closures",
          query: { id: args.id },
        }),
      ),
  }),
  tool({
    name: "list_areas",
    title: "Bereiche ansehen",
    description: "The areas of the restaurant, such as rooms or a terrace. Tables can belong to an area.",
    needs: ["tables.read"],
    input: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async () =>
      answer(
        await callRoute(handler(areasRoute.GET), { method: "GET", path: "/api/admin/areas" }),
        list((row) => pick(row, AREA_FIELDS)),
      ),
  }),
  tool({
    name: "create_area",
    title: "Bereich anlegen",
    description: 'Creates an area such as "Gastraum", "Terrasse" or "Wintergarten". Names must be unique.',
    needs: ["tables.manage"],
    input: z.object({
      name: z.string().min(1).max(100),
      isOnlineBookable: z.boolean().optional().describe("Guests can be seated here through online booking. Default true."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    run: async (args) =>
      answer(
        await callRoute(handler(areasRoute.POST), { method: "POST", path: "/api/admin/areas", body: args }),
        (row) => pick(row, AREA_FIELDS),
      ),
  }),
  tool({
    name: "list_tables",
    title: "Tische ansehen",
    description: "All tables with their capacity and area.",
    needs: ["tables.read"],
    input: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async () =>
      answer(
        await callRoute(handler(tablesRoute.GET), { method: "GET", path: "/api/admin/tables" }),
        list((row) => ({ ...pick(row, TABLE_FIELDS), area: ((row as Row).area as Row | null)?.name ?? null })),
      ),
  }),
  tool({
    name: "create_tables",
    title: "Tische anlegen",
    description:
      'Creates one or more tables, e.g. "eight tables for 2 and four for 4 on the terrace". Positions on the floor plan can be arranged later in the admin. Stops at the first table that is refused and says which ones were created.',
    needs: ["tables.manage"],
    input: z.object({ tables: z.array(tableInput).min(1).max(100) }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    run: async (args) => {
      const created: Row[] = [];
      for (const table of args.tables) {
        const res = await callRoute(handler(tablesRoute.POST), { method: "POST", path: "/api/admin/tables", body: table });
        const result = answer(res, (row) => pick(row, TABLE_FIELDS));
        if (!result.ok) {
          return {
            ok: false,
            message: `Tisch „${table.name}“: ${result.message}`,
            details: { created, refused: table, ...(result.details ? { errors: result.details } : {}) },
          };
        }
        created.push(result.data as Row);
      }
      return { ok: true, data: created };
    },
  }),
  tool({
    name: "update_table",
    title: "Tisch ändern",
    description: "Changes a table. Send only the fields that change.",
    needs: ["tables.manage"],
    input: tableInput.partial().extend({ id: uuidField("table, from list_tables"), ...tableExtraInput }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async ({ id, ...changes }) =>
      answer(
        await callRoute(handler(tableRoute.PUT), {
          method: "PUT",
          path: `/api/admin/tables/${id}`,
          params: { id },
          body: changes,
        }),
        (row) => pick(row, TABLE_FIELDS),
      ),
  }),
  tool({
    name: "delete_table",
    title: "Tisch löschen",
    description: "Deletes a table. Refused while upcoming reservations are on it.",
    needs: ["tables.manage"],
    input: z.object({ id: uuidField("table, from list_tables"), confirm: confirmField }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: async ({ id }) =>
      answer(
        await callRoute(handler(tableRoute.DELETE), { method: "DELETE", path: `/api/admin/tables/${id}`, params: { id } }),
      ),
  }),
  tool({
    name: "go_live",
    title: "Buchungsseite einschalten",
    description:
      "Switches the booking page on: from then on guests can book online at <slug>.platzeo.de. Needs opening hours, at least one table, an imprint and a confirmed email address of the owner (see get_setup_status). Summarise the setup for the person and ask before calling.",
    needs: ["settings.booking_page"],
    input: z.object({ confirm: confirmField }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    run: async () =>
      answer(
        await callRoute(handler(setupRoute.POST), {
          method: "POST",
          path: "/api/admin/setup",
          body: { bookingPageActive: true },
        }),
        (data) => ({
          bookingPageActive: true,
          bookingPageUrl: `https://${(data as Row).slug}.platzeo.de`,
        }),
      ),
  }),
];

// ── Reservations ──────────────────────────────────────────────────

const BOOKINGS: McpTool[] = [
  tool({
    name: "list_reservations",
    title: "Reservierungen ansehen",
    description:
      `Reservations of one day, ordered by time, with guest and table. Or, with \`search\`, reservations whose guest name, email or phone matches. Without a date: today. A pending one says in \`waitingFor\` what it waits for: ${PAYMENTS ? "the guest's payment, " : ""}the guest's email verification or the restaurant's answer (request).${PAYMENTS ? " While it waits for payment it can only be cancelled." : ""}`,
    needs: ["reservations.read"],
    input: z.object({
      date: dateField.optional(),
      search: z.string().min(2).max(100).optional().describe("Name, email or phone of the guest"),
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async ({ date, search }) => {
      const day = date ?? todayStr();
      const res = await callRoute(handler(reservationsRoute.GET), {
        method: "GET",
        path: "/api/admin/reservations",
        query: search ? { q: search } : { date: day },
      });
      return answer(res, (data) => ({
        ...(search ? { search } : { date: day }),
        reservations: Array.isArray(data) ? data.map(reservationOf) : data,
      }));
    },
  }),
  tool({
    name: "list_open_requests",
    title: "Offene Anfragen",
    description: "Booking requests that wait for the restaurant to confirm or decline them.",
    needs: ["reservations.read"],
    input: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async () =>
      answer(
        await callRoute(handler(reservationsRoute.GET), {
          method: "GET",
          path: "/api/admin/reservations",
          query: { requests: "open" },
        }),
        list(reservationOf),
      ),
  }),
  tool({
    name: "get_reservation",
    title: "Reservierung ansehen",
    description: "One reservation with its guest and table.",
    needs: ["reservations.read"],
    input: z.object({ id: uuidField("reservation") }),
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async ({ id }) =>
      answer(
        await callRoute(handler(reservationRoute.GET), {
          method: "GET",
          path: `/api/admin/reservations/${id}`,
          params: { id },
        }),
        reservationOf,
      ),
  }),
  tool({
    name: "reservation_counts",
    title: "Reservierungen pro Tag",
    description: "How many reservations and guests each day of a month has. For questions like \"how busy is next week\".",
    needs: ["reservations.read"],
    input: z.object({
      year: z.number().int().min(2000).max(2100),
      month: z.number().int().min(1).max(12).describe("1 = January"),
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async ({ year, month }) =>
      answer(
        await callRoute(handler(reservationSummaryRoute.GET), {
          method: "GET",
          path: "/api/admin/reservations/summary",
          query: { year, month },
        }),
      ),
  }),
  tool({
    name: "find_free_tables",
    title: "Freie Tische finden",
    description:
      "Which tables are free at a date and time for a party size, and which are booked. Use it before creating or moving a reservation.",
    needs: ["tables.read"],
    input: z.object({ date: dateField, time: timeField, partySize: z.number().int().min(1).max(200) }),
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async (args) =>
      answer(
        await callRoute(handler(tableAvailabilityRoute.GET), {
          method: "GET",
          path: "/api/admin/tables/availability",
          query: args,
        }),
        (data) => {
          const tables = (data as Row)?.tables;
          if (!Array.isArray(tables)) return data;
          return {
            ...args,
            tables: tables.map((t) =>
              pick(t, ["id", "name", "area", "minCapacity", "maxCapacity", "fitsPartySize", "isBooked", "blockedReason", "bookedTime", "bookedPartySize", "warningTime"]),
            ),
            nextAvailableTime: (data as Row).nextAvailableTime ?? null,
          };
        },
      ),
  }),
  tool({
    name: "create_reservation",
    title: "Reservierung anlegen",
    description:
      "Enters a reservation, e.g. one taken on the phone. Needs the guest's first name and an email address or a phone number. The guest gets a confirmation email when an address is given, unless notifyGuest is false. Without tableId Platzeo does not assign a table. warnings in the answer say what is unusual (closed that day, outside the hours, over a limit for online booking); it is stored all the same, so tell the person.",
    needs: ["reservations.create"],
    input: z.object({
      date: dateField,
      time: timeField,
      partySize: z.number().int().min(1).max(200),
      guestFirstName: z.string().min(1).max(100),
      guestLastName: z.string().max(100).optional(),
      guestEmail: z.string().max(254).optional(),
      guestPhone: z.string().max(50).optional(),
      notes: z.string().max(2000).optional().describe("Wishes and notes, shown to staff"),
      occasion: z.string().max(100).optional().describe('e.g. "Geburtstag"'),
      tableId: z.string().uuid().optional().describe("A free table from find_free_tables"),
      source: z.enum(["phone", "walkin", "online", "api"]).optional().describe('How the booking came in. Default "phone".'),
      status: z.enum(["pending", "confirmed"]).optional().describe('Default "confirmed"'),
      notifyGuest: z.boolean().optional().describe("Send the guest a confirmation email. Default true."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    run: async (args) =>
      withWarnings(
        answer(
          await callRoute(handler(reservationsRoute.POST), {
            method: "POST",
            path: "/api/admin/reservations",
            body: args,
          }),
          reservationOf,
        ),
      ),
  }),
  tool({
    name: "update_reservation",
    title: "Reservierung ändern",
    description:
      "Changes date, time, party size, duration, table, notes or occasion of a reservation. Send only what changes. The guest is told about a new date or time by email unless notifyGuest is false. warnings in the answer: see create_reservation.",
    needs: ["reservations.update"],
    input: z.object({
      id: uuidField("reservation"),
      date: dateField.optional(),
      time: timeField.optional(),
      partySize: z.number().int().min(1).max(200).optional(),
      durationMinutes: z.number().int().min(15).max(1440).optional(),
      tableId: z.string().uuid().nullable().optional().describe("New table, or null for none"),
      notes: z.string().max(2000).nullable().optional(),
      occasion: z.string().max(100).nullable().optional(),
      notifyGuest: z.boolean().optional(),
      revision: revisionField,
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    run: async ({ id, ...changes }) => {
      const result = answer(
        await callRoute(handler(reservationRoute.PATCH), {
          method: "PATCH",
          path: `/api/admin/reservations/${id}`,
          params: { id },
          body: changes,
        }),
        reservationOf,
      );
      const moved = changes.date !== undefined || changes.time !== undefined || changes.partySize !== undefined;
      return moved ? withWarnings(result) : result;
    },
  }),
  tool({
    name: "set_reservation_status",
    title: "Status setzen",
    description:
      `Moves a reservation on: confirmed (a request is accepted; the guest is told${PAYMENTS ? '. A group that has to leave a card or a deposit first stays pending with waitingFor "payment" and gets a link for it' : ""}), seated, completed, no_show, or pending (back to an open request). A pending reservation with offeredUntil is a table offered to a guest on the waitlist: only the guest can accept it. Cancelling or declining is cancel_reservation.`,
    needs: ["reservations.status"],
    input: z.object({
      id: uuidField("reservation"),
      status: z.enum(["pending", "confirmed", "seated", "completed", "no_show"]),
      revision: revisionField,
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    run: async ({ id, status, revision }) =>
      answer(
        await callRoute(handler(reservationRoute.PATCH), {
          method: "PATCH",
          path: `/api/admin/reservations/${id}`,
          params: { id },
          body: { status, revision },
        }),
        reservationOf,
      ),
  }),
  tool({
    name: "cancel_reservation",
    title: "Reservierung stornieren",
    description:
      `Cancels a reservation, or declines an open request. The guest is told by email.${PAYMENTS ? " A deposit goes back and a card on file is removed, unless keepPayment is true, which only counts after the free cancellation period. A fee that was collected already stays; owners and managers can refund it in the admin." : ""} Ask the person before calling${PAYMENTS ? ", and name the deposit if there is one" : ""}.`,
    needs: ["reservations.cancel"],
    input: z.object({
      id: uuidField("reservation"),
      confirm: confirmField,
      revision: revisionField,
      ...((PAYMENTS ? { keepPayment: keepPaymentField } : {}) as { keepPayment: typeof keepPaymentField }),
    }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    run: async ({ id, revision, keepPayment }) =>
      answer(
        await callRoute(handler(reservationRoute.PATCH), {
          method: "PATCH",
          path: `/api/admin/reservations/${id}`,
          params: { id },
          body: { status: "cancelled", revision, keepPayment },
        }),
        reservationOf,
      ),
  }),
];

// ── Looking things up ─────────────────────────────────────────────
//
// What anybody may read on www.platzeo.de: the help articles and the
// plans. Open to every token, whatever its scopes.

const SITE = "https://www.platzeo.de";

/** Lower case words of at least two letters, umlauts kept. */
function words(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9äöüß]+/).filter((w) => w.length >= 2);
}

const LOOKUP: McpTool[] = [
  tool({
    name: "search_help",
    title: "Hilfe durchsuchen",
    description:
      "Searches Platzeo's help articles (German) for how something works: features, settings, the booking page, the staff app, the loyalty programme, embedding on a website, billing, data protection. Returns the best matches with their slug; read one with get_help_article. Search with German words, e.g. \"Treuekarte\", \"Schließtage\", \"WordPress\".",
    needs: [],
    input: z.object({ query: z.string().min(2).max(200) }),
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async ({ query }) => {
      const wanted = words(query);
      if (wanted.length === 0) return { ok: false, message: "Bitte mit mindestens einem Wort suchen." };
      const rows = await db
        .select({
          slug: docArticles.slug,
          title: docArticles.title,
          summary: docArticles.summary,
          body: docArticles.body,
          category: docCategories.title,
        })
        .from(docArticles)
        .innerJoin(docCategories, eq(docArticles.categoryId, docCategories.id))
        .where(and(eq(docArticles.published, true), eq(docCategories.published, true)))
        .orderBy(asc(docCategories.sortOrder), asc(docArticles.sortOrder));
      // A word in the title counts most, then in the summary, then in the text.
      const scored = rows
        .map((row) => {
          const title = row.title.toLowerCase();
          const summary = (row.summary ?? "").toLowerCase();
          const body = row.body.toLowerCase();
          let score = 0;
          for (const w of wanted) {
            if (title.includes(w)) score += 5;
            if (summary.includes(w)) score += 3;
            if (body.includes(w)) score += 1;
          }
          return { row, score };
        })
        .filter((r) => r.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 6);
      return {
        ok: true,
        data: {
          query,
          results: scored.map(({ row }) => ({
            slug: row.slug,
            title: row.title,
            category: row.category,
            summary: row.summary,
            url: `${SITE}/dokumentation/${row.slug}`,
          })),
          ...(scored.length === 0 ? { hint: `Nothing found. All articles: ${SITE}/dokumentation` } : {}),
        },
      };
    },
  }),
  tool({
    name: "get_help_article",
    title: "Hilfeartikel lesen",
    description: "One help article in full (Markdown, German), by the slug from search_help.",
    needs: [],
    input: z.object({ slug: z.string().min(1).max(200) }),
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async ({ slug }) => {
      const article = await getPublishedArticleBySlug(slug);
      if (!article) return { ok: false, message: "Diesen Hilfeartikel gibt es nicht. Mit search_help suchen." };
      return {
        ok: true,
        data: {
          slug: article.slug,
          title: article.title,
          category: article.category.title,
          url: `${SITE}/dokumentation/${article.slug}`,
          // Links inside articles are relative to the site.
          body: article.body.replace(/\]\(\//g, `](${SITE}/`),
        },
      };
    },
  }),
  tool({
    name: "get_plans",
    title: "Tarife und Preise",
    description:
      "Platzeo's plans with monthly prices, online reservations per month and how many restaurants each covers, the free trial, the loyalty add-on and extra reservation packs. Every plan has every feature. For questions about what Platzeo costs.",
    needs: [],
    input: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async () => ({
      ok: true,
      data: {
        currency: "EUR",
        vat: `Every price includes German VAT (${VAT_PERCENT} %).`,
        billing: "monthly, cancel any month, no minimum term",
        trialDays: TRIAL_DAYS,
        trial: `${TRIAL_DAYS} days free with every feature and no reservation limit. Nothing is charged automatically; a plan is booked under Abrechnung in the admin.`,
        plans: PLAN_LIST.map((p) => ({
          name: p.name,
          pricePerMonth: p.priceEur,
          onlineReservationsPerMonth: p.reservationQuota ?? "unlimited",
          restaurants: p.restaurantLimit,
        })),
        notes: [
          "Every plan has every feature. The plans differ only in online reservations per month and in how many restaurants can be online at the same time.",
          "Only reservations guests make online count (booking page, widget, WordPress plugin), per calendar month and for all restaurants of the account together. Reservations the team enters (phone, walk-in), event signups and activity bookings never count. A reservation cancelled before it starts is credited back.",
          `Loyalty programme (${LOYALTY_ADDON.name}): add-on for ${LOYALTY_ADDON.priceEur} € per month on top of the plan, included in the trial.`,
          `Extra reservations: packs of ${RESERVATION_PACK.size} for ${RESERVATION_PACK.priceEur} € once, up to ${RESERVATION_PACK.maxQuantity} at a time. They never expire and are used after the monthly allowance.`,
        ],
        pricingPage: `${SITE}/preise`,
        planFinder: `${SITE}/tarif-finder`,
        signup: `${appBaseUrl()}/signup`,
      },
    }),
  }),
];

export const MCP_TOOLS: readonly McpTool[] = [...SETUP, ...SITE_TOOLS, ...BOOKINGS, ...INSIGHT_TOOLS, ...OFFER_TOOLS, ...LOOKUP];

/** The tools a holder of these permissions can use. */
export function toolsFor(permissions: ReadonlySet<string>): McpTool[] {
  return MCP_TOOLS.filter((t) => t.needs.length === 0 || t.needs.some((p) => permissions.has(p)));
}
