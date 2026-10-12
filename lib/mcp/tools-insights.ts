/**
 * MCP tools for figures: the statistics of the admin and the day overview.
 * The routes leave out guests' names without guests.read, which no MCP
 * token holds; the tools drop those keys as well, so a figure never names
 * a guest whatever the token.
 */
import { z } from "zod";
import { callRoute, handler } from "./call";
import { answer, dateField, omit, READ_ONLY, tool, type McpTool } from "./kit";
import * as analyticsRoute from "@/app/api/admin/analytics/route";
import * as funnelRoute from "@/app/api/admin/analytics/funnel/route";
import * as loyaltyAnalyticsRoute from "@/app/api/admin/analytics/loyalty/route";
import * as dashboardRoute from "@/app/api/admin/dashboard/route";

const GUEST_KEYS = ["topGuests", "guestsHidden"] as const;

const rangeInput = z.object({
  from: dateField.optional().describe("First day, YYYY-MM-DD. Default: 30 days before `to`."),
  to: dateField.optional().describe("Last day, YYYY-MM-DD. Default: today. At most 366 days."),
});

export const INSIGHT_TOOLS: readonly McpTool[] = [
  tool({
    name: "get_day_overview",
    title: "Tagesüberblick",
    description: "Today in numbers: reservations by status and guests, tables free and taken, parties in the house, open requests.",
    needs: ["reservations.read"],
    input: z.object({}),
    annotations: READ_ONLY,
    run: async () => answer(await callRoute(handler(dashboardRoute.GET), { method: "GET", path: "/api/admin/dashboard" })),
  }),
  tool({
    name: "get_reservation_statistics",
    title: "Auswertung Reservierungen",
    description:
      "Reservations over a period: totals (reservations, guests, cancellations, no-shows and their rates, average party, average lead time), per day, by source, status, hour, weekday (dow 0 = Sunday here), occasion and party size.",
    needs: ["analytics.read"],
    input: rangeInput,
    annotations: READ_ONLY,
    run: async (args) =>
      answer(
        await callRoute(handler(analyticsRoute.GET), { method: "GET", path: "/api/admin/analytics", query: args }),
        (data) => omit(data, GUEST_KEYS),
      ),
  }),
  tool({
    name: "get_booking_page_statistics",
    title: "Auswertung Buchungsseite",
    description:
      "How guests use the booking page over a period: visits, how far they get (date, time, sending), conversion rate, most wanted times and dates, party sizes, where they come from, mobile or desktop.",
    needs: ["analytics.read"],
    input: rangeInput,
    annotations: READ_ONLY,
    run: async (args) =>
      answer(await callRoute(handler(funnelRoute.GET), { method: "GET", path: "/api/admin/analytics/funnel", query: args })),
  }),
  tool({
    name: "get_loyalty_statistics",
    title: "Auswertung Treueprogramm",
    description: "The loyalty programme over a period: cards (total, active, new), stamps or points earned and redeemed, per day, and the rewards redeemed most.",
    needs: ["analytics.read"],
    input: rangeInput,
    annotations: READ_ONLY,
    run: async (args) =>
      answer(
        await callRoute(handler(loyaltyAnalyticsRoute.GET), { method: "GET", path: "/api/admin/analytics/loyalty", query: args }),
        (data) => omit(data, GUEST_KEYS),
      ),
  }),
];
