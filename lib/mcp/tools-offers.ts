/**
 * MCP tools for what a restaurant offers besides tables: events, bookable
 * activities and the loyalty programme. Only the offers themselves; the
 * guests' signups, activity bookings and loyalty cards are not reachable
 * here (lib/permissions/oauth-scopes.ts, scope "offers").
 */
import { z } from "zod";
import {
  eventUpdateSchema,
  resourceBaseSchema,
  resourceCategoryUpdateSchema,
  resourceOpeningHoursUpdateSchema,
} from "@/lib/validations";
import { paymentsConfigured } from "@/lib/payments/config";
import { callRoute, handler } from "./call";
import { answer, colorField, confirmField, DELETE, list, noChange, omit, READ_ONLY, tool, UPDATE, uuidField, WRITE, type McpTool } from "./kit";
import * as eventsRoute from "@/app/api/admin/events/route";
import * as eventRoute from "@/app/api/admin/events/[id]/route";
import * as categoriesRoute from "@/app/api/admin/resource-categories/route";
import * as categoryRoute from "@/app/api/admin/resource-categories/[id]/route";
import * as resourcesRoute from "@/app/api/admin/resources/route";
import * as resourceRoute from "@/app/api/admin/resources/[id]/route";
import * as resourceHoursRoute from "@/app/api/admin/resources/[id]/hours/route";
import * as loyaltyProgramRoute from "@/app/api/admin/loyalty/program/route";
import * as rewardsRoute from "@/app/api/admin/loyalty/rewards/route";
import * as rewardRoute from "@/app/api/admin/loyalty/rewards/[id]/route";

/** Columns no assistant needs. */
const INTERNAL = ["restaurantId", "createdBy", "updatedBy"] as const;
const clean = (row: unknown) => omit(row, INTERNAL);

// ── Events ────────────────────────────────────────────────────────

const E = eventUpdateSchema.shape;

// What creating an event needs; changing one takes each of them optionally.
const eventRequired = {
  title: E.title.unwrap(),
  slug: E.slug.unwrap().describe("Address of the event page, lower case with dashes, e.g. \"weinabend-maerz\""),
  startsAt: E.startsAt.unwrap().describe("Start as YYYY-MM-DDTHH:MM in restaurant time"),
  endsAt: E.endsAt.unwrap().describe("End as YYYY-MM-DDTHH:MM in restaurant time"),
};

/** Paying online is not mentioned where guests cannot pay. */
const PAYMENTS = paymentsConfigured();
/** The fields as they are, and none of them where guests cannot pay. */
const paidOnline = <T extends object>(fields: T): T => (PAYMENTS ? fields : ({} as T));

const eventFields = {
  title: eventRequired.title.optional(),
  slug: eventRequired.slug.optional(),
  startsAt: eventRequired.startsAt.optional(),
  endsAt: eventRequired.endsAt.optional(),
  description: E.description.describe("Text of the event page (plain text, line breaks kept)"),
  published: E.published.describe("Shown on the booking page"),
  signupEnabled: E.signupEnabled.describe("Guests can sign up online"),
  signupCapacity: E.signupCapacity.describe("Most persons that can sign up; null for no limit"),
  signupClosesAt: E.signupClosesAt.describe("Signing up ends then (YYYY-MM-DDTHH:MM), at the latest when the event starts"),
  signupPriceCents: E.signupPriceCents.describe("Price per person in cent, shown to guests. null for free."),
  ...paidOnline({
    paymentMode: E.paymentMode.describe('"on_site": paid at the restaurant. "online": paid with the sign-up; needs a price and a Stripe account that works.'),
    refundHours: E.refundHours.describe("Paid online: guests who cancel get their money back until this many hours before the start (default 48)"),
  }),
  blockEnabled: E.blockEnabled.describe("Block tables for table bookings while the event runs"),
  blockWholeHouse: E.blockWholeHouse.describe("Block every table while the event runs"),
  blockedTableIds: E.blockedTableIds.describe("The tables to block, from list_tables"),
};

const EVENTS: McpTool[] = [
  tool({
    name: "list_events",
    title: "Veranstaltungen ansehen",
    description: "All events with the number of signups and persons signed up (no names).",
    needs: ["events.read"],
    input: z.object({}),
    annotations: READ_ONLY,
    run: async () => answer(await callRoute(handler(eventsRoute.GET), { method: "GET", path: "/api/admin/events" }), list(clean)),
  }),
  tool({
    name: "create_event",
    title: "Veranstaltung anlegen",
    description:
      "Creates an event such as a wine tasting or a live music evening, optionally with online signup and blocked tables. Not published unless published is true. Pictures are added in the admin.",
    needs: ["events.manage"],
    input: z.object({ ...eventFields, ...eventRequired }),
    annotations: WRITE,
    run: async (args) =>
      answer(await callRoute(handler(eventsRoute.POST), { method: "POST", path: "/api/admin/events", body: args }), clean),
  }),
  tool({
    name: "update_event",
    title: "Veranstaltung ändern",
    description:
      `Changes an event. Send only what changes. A new startsAt is mailed to everybody who is signed up (guestsNotified)${PAYMENTS ? ", and who has paid may cancel for a full refund until then" : ""}: ask the person before moving an event with sign-ups.`,
    needs: ["events.manage"],
    input: z.object({ id: uuidField("event, from list_events"), ...eventFields }),
    annotations: UPDATE,
    run: async ({ id, ...changes }) =>
      noChange(changes) ??
      answer(
        await callRoute(handler(eventRoute.PUT), { method: "PUT", path: `/api/admin/events/${id}`, params: { id }, body: changes }),
        clean,
      ),
  }),
  tool({
    name: "delete_event",
    title: "Veranstaltung löschen",
    description:
      "Deletes an event. While guests are signed up for an event that has not ended, it is refused unless cancelSignups is true: then the signups are cancelled and every guest gets a cancellation mail. Tell the person how many guests are affected and ask before setting it.",
    needs: ["events.manage"],
    input: z.object({
      id: uuidField("event, from list_events"),
      cancelSignups: z.boolean().optional().describe("Cancel the signups and mail the guests"),
      confirm: confirmField,
    }),
    annotations: { ...DELETE, openWorldHint: true },
    run: async ({ id, cancelSignups }) =>
      answer(
        await callRoute(handler(eventRoute.DELETE), {
          method: "DELETE",
          path: `/api/admin/events/${id}`,
          params: { id },
          query: cancelSignups ? { force: "1" } : {},
        }),
      ),
  }),
];

// ── Activities ────────────────────────────────────────────────────

const C = resourceCategoryUpdateSchema.shape;
const A = resourceBaseSchema.shape;

const hoursField = resourceOpeningHoursUpdateSchema.shape.hours.describe(
  "Bookable times per weekday: {dayOfWeek 0 = Monday … 6 = Sunday, startTime HH:MM, endTime HH:MM (past midnight add 24: 01:00 is 25:00)}. Only used when useRestaurantHours is false.",
);

const activityFields = {
  name: A.name.optional().describe('e.g. "Bowlingbahn", "Billardtisch", "Kegelbahn"'),
  categoryId: A.categoryId.describe("Category, from list_activity_categories"),
  description: A.description,
  quantity: A.quantity.describe("How many of it there are (e.g. 4 lanes)"),
  maxPartySize: A.maxPartySize,
  minDurationMinutes: A.minDurationMinutes,
  maxDurationMinutes: A.maxDurationMinutes,
  slotIntervalMinutes: A.slotIntervalMinutes,
  minAdvanceHours: A.minAdvanceHours,
  maxAdvanceDays: A.maxAdvanceDays,
  bufferMinutes: A.bufferMinutes,
  priceMode: A.priceMode.describe('"free", "per_hour", "per_booking" or "per_person"'),
  priceCents: A.priceCents.describe("Price in cent, gross"),
  taxRate: A.taxRate.describe("VAT in percent, usually 19"),
  cancellationHours: A.cancellationHours.describe(`Guests can cancel online until this many hours before${PAYMENTS ? "; what they paid online then goes back" : ""}`),
  ...paidOnline({
    paymentMode: A.paymentMode.describe('"on_site": paid at the restaurant. "online": paid with the booking, or after the yes to a request; needs a price and a Stripe account that works.'),
    payWithinHours: A.payWithinHours.describe("Paid online after a yes: hours a guest has to pay (default 24)"),
  }),
  confirmationMode: A.confirmationMode.describe('"instant" or "request" (the restaurant confirms each booking)'),
  isOnlineBookable: A.isOnlineBookable,
  isActive: A.isActive,
  useRestaurantHours: A.useRestaurantHours.describe("Bookable during the restaurant's opening hours (default) instead of own hours"),
  sortOrder: A.sortOrder,
};

const ACTIVITIES: McpTool[] = [
  tool({
    name: "list_activity_categories",
    title: "Aktivitäts-Kategorien ansehen",
    description: "Categories that group bookable activities on the booking page.",
    needs: ["resources.read"],
    input: z.object({}),
    annotations: READ_ONLY,
    run: async () =>
      answer(await callRoute(handler(categoriesRoute.GET), { method: "GET", path: "/api/admin/resource-categories" }), list(clean)),
  }),
  tool({
    name: "create_activity_category",
    title: "Aktivitäts-Kategorie anlegen",
    description: 'Creates a category such as "Bowling" or "Spiele".',
    needs: ["resources.manage"],
    input: z.object({
      name: C.name.unwrap(),
      slug: C.slug.unwrap().describe("Lower case with dashes"),
      description: C.description,
      icon: C.icon.describe('Lucide icon name, e.g. "Gamepad2", "Trophy", "Dices"'),
      sortOrder: C.sortOrder,
      isActive: C.isActive,
    }),
    annotations: WRITE,
    run: async (args) =>
      answer(await callRoute(handler(categoriesRoute.POST), { method: "POST", path: "/api/admin/resource-categories", body: args }), clean),
  }),
  tool({
    name: "update_activity_category",
    title: "Aktivitäts-Kategorie ändern",
    description: "Changes a category. Send only what changes.",
    needs: ["resources.manage"],
    input: z.object({ id: uuidField("category"), ...C }),
    annotations: UPDATE,
    run: async ({ id, ...changes }) =>
      noChange(changes) ??
      answer(
        await callRoute(handler(categoryRoute.PUT), {
          method: "PUT",
          path: `/api/admin/resource-categories/${id}`,
          params: { id },
          body: changes,
        }),
        clean,
      ),
  }),
  tool({
    name: "delete_activity_category",
    title: "Aktivitäts-Kategorie löschen",
    description: "Deletes a category. Its activities stay, without a category.",
    needs: ["resources.manage"],
    input: z.object({ id: uuidField("category"), confirm: confirmField }),
    annotations: DELETE,
    run: async ({ id }) =>
      answer(
        await callRoute(handler(categoryRoute.DELETE), { method: "DELETE", path: `/api/admin/resource-categories/${id}`, params: { id } }),
      ),
  }),
  tool({
    name: "list_activities",
    title: "Aktivitäten ansehen",
    description: "Bookable activities (bowling lanes, billiard tables …) with prices, rules and the number of coming bookings (no names).",
    needs: ["resources.read"],
    input: z.object({}),
    annotations: READ_ONLY,
    run: async () => answer(await callRoute(handler(resourcesRoute.GET), { method: "GET", path: "/api/admin/resources" }), list(clean)),
  }),
  tool({
    name: "get_activity",
    title: "Aktivität ansehen",
    description: "One activity with its own bookable times.",
    needs: ["resources.read"],
    input: z.object({ id: uuidField("activity, from list_activities") }),
    annotations: READ_ONLY,
    run: async ({ id }) =>
      answer(await callRoute(handler(resourceRoute.GET), { method: "GET", path: `/api/admin/resources/${id}`, params: { id } }), clean),
  }),
  tool({
    name: "create_activity",
    title: "Aktivität anlegen",
    description:
      "Creates a bookable activity. Guests book it on the booking page for a duration between min and max. Defaults: 1 piece, up to 4 persons, 60–180 minutes, free, instant confirmation, restaurant opening hours. Pictures are added in the admin.",
    needs: ["resources.manage"],
    input: z.object({ ...activityFields, name: A.name, hours: hoursField.optional() }),
    annotations: WRITE,
    run: async (args) =>
      answer(await callRoute(handler(resourcesRoute.POST), { method: "POST", path: "/api/admin/resources", body: args }), clean),
  }),
  tool({
    name: "update_activity",
    title: "Aktivität ändern",
    description: "Changes an activity. Send only what changes; hours, when sent, replace all its own times.",
    needs: ["resources.manage"],
    input: z.object({ id: uuidField("activity, from list_activities"), ...activityFields, hours: hoursField.optional() }),
    annotations: UPDATE,
    run: async ({ id, ...changes }) =>
      noChange(changes) ??
      answer(
        await callRoute(handler(resourceRoute.PUT), { method: "PUT", path: `/api/admin/resources/${id}`, params: { id }, body: changes }),
        clean,
      ),
  }),
  tool({
    name: "set_activity_hours",
    title: "Zeiten einer Aktivität festlegen",
    description: "Replaces the activity's own bookable times. An empty list removes them. They apply when useRestaurantHours is false.",
    needs: ["resources.manage"],
    input: z.object({ id: uuidField("activity, from list_activities"), hours: hoursField }),
    annotations: { ...UPDATE, destructiveHint: true },
    run: async ({ id, hours }) =>
      answer(
        await callRoute(handler(resourceHoursRoute.PUT), {
          method: "PUT",
          path: `/api/admin/resources/${id}/hours`,
          params: { id },
          body: { hours },
        }),
      ),
  }),
  tool({
    name: "delete_activity",
    title: "Aktivität löschen",
    description:
      "Deletes an activity. With coming bookings it is refused unless cancelBookings is true: then they are cancelled and the guests get a mail. Tell the person how many bookings are affected and ask before setting it.",
    needs: ["resources.manage"],
    input: z.object({
      id: uuidField("activity, from list_activities"),
      cancelBookings: z.boolean().optional().describe("Cancel the coming bookings and mail the guests"),
      confirm: confirmField,
    }),
    annotations: { ...DELETE, openWorldHint: true },
    run: async ({ id, cancelBookings }) =>
      answer(
        await callRoute(handler(resourceRoute.DELETE), {
          method: "DELETE",
          path: `/api/admin/resources/${id}`,
          params: { id },
          query: cancelBookings ? { force: "1" } : {},
        }),
        (data) => omit(data, ["guestsWithEmail"]),
      ),
  }),
];

// ── Loyalty programme ─────────────────────────────────────────────

const text = (max: number) => z.string().max(max).nullable().optional();

const programInput = z.object({
  active: z.boolean().optional().describe("Guests can get and use cards"),
  mode: z.enum(["stamp", "points"]).optional().describe('"stamp": a stamp card with a reward after stampsRequired stamps; "points": points to spend on rewards'),
  stampsRequired: z.number().int().min(1).max(100).optional(),
  pointsPerVisit: z.number().int().min(0).max(10000).optional(),
  rewardTitle: z.string().max(200).optional().describe('The reward of a full stamp card, e.g. "Ein Dessert gratis"'),
  rewardDescription: text(2000),
  terms: text(5000).describe("Conditions of the programme"),
  expiryMonths: z.number().int().min(0).max(240).nullable().optional().describe("Stamps or points expire after so many months; null never"),
  primaryColor: colorField.nullable().optional(),
  passTextColor: colorField.nullable().optional(),
  earnMode: z.enum(["manual", "auto_on_reservation", "auto_on_completed"]).optional().describe("Stamps by staff scanning the card, or automatically for a reservation"),
  earnCooldownMinutes: z.number().int().min(0).max(1440).optional(),
  minSpendCents: z.number().int().min(0).max(1000000).optional(),
  pointsPerEuro: z.string().regex(/^\d{1,3}(\.\d{1,2})?$/).nullable().optional().describe('e.g. "1" or "0.5"'),
  maxEarnPerDay: z.number().int().min(1).max(50).optional(),
  welcomeBonus: z.number().int().min(0).max(1000).optional().describe("Stamps or points on a new card; with stamps less than stampsRequired"),
  birthdayBonus: z.number().int().min(0).max(1000).optional(),
  rewardAutoRedeem: z.boolean().optional(),
  rewardResetsProgress: z.boolean().optional(),
  rewardPointsCost: z.number().int().min(0).max(1000000).optional(),
  signupPublic: z.boolean().optional().describe("Guests can get a card themselves on the signup page"),
  signupRequirePhone: z.boolean().optional(),
  signupRequireBirthday: z.boolean().optional(),
  signupConsentText: text(2000),
  signupWelcomeMessage: text(2000),
  inactivityMonths: z.number().int().min(0).max(240).nullable().optional(),
  remindBeforeExpiryDays: z.number().int().min(0).max(365).optional(),
  notifyOnReward: z.boolean().optional(),
  notifyOnEarn: z.boolean().optional(),
  cardHeroMessage: text(120).describe("Line on the wallet card"),
  passBackPhone: z.boolean().optional(),
  passBackWebsite: z.boolean().optional(),
  passBackInstagram: z.boolean().optional(),
  passExtraInfo: text(2000),
  unitNameSingular: text(40).describe('e.g. "Stempel", "Bohne"'),
  unitNamePlural: text(40),
});

const rewardFields = {
  title: z.string().trim().min(1).max(200).optional(),
  description: text(2000),
  kind: z.enum(["threshold", "points_cost", "coupon"]).optional().describe('"points_cost": bought with points; "threshold": unlocked at a balance; "coupon": a code'),
  cost: z.number().int().min(0).max(1000000).optional().describe("Points it costs or the balance it needs"),
  couponCode: z.string().max(32).nullable().optional(),
  couponType: z.enum(["percent", "fixed_cents", "free_item", "custom"]).nullable().optional(),
  couponValue: z.number().int().min(0).max(1000000).optional().describe("Percent (up to 100) or cent, by couponType"),
  maxRedemptions: z.number().int().min(1).max(1000000).nullable().optional(),
  maxPerCard: z.number().int().min(1).max(1000).optional(),
  validFrom: z.string().nullable().optional().describe("ISO date-time"),
  validUntil: z.string().nullable().optional().describe("ISO date-time"),
  active: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
};

const LOYALTY_NOTE = "Changing the programme needs the loyalty add-on (or the trial); without it Platzeo says so.";

const LOYALTY: McpTool[] = [
  tool({
    name: "get_loyalty_program",
    title: "Treueprogramm ansehen",
    description:
      "The loyalty programme: stamps or points, the reward, how guests earn, the signup page, the wallet card's look and texts. Without a saved programme it shows the defaults. meta.access says whether the add-on is booked (\"full\").",
    needs: ["loyalty.read"],
    input: z.object({}),
    annotations: READ_ONLY,
    run: async () =>
      answer(await callRoute(handler(loyaltyProgramRoute.GET), { method: "GET", path: "/api/admin/loyalty/program" }), clean),
  }),
  tool({
    name: "update_loyalty_program",
    title: "Treueprogramm einrichten",
    description: `Sets up or changes the loyalty programme. Send only what changes. ${LOYALTY_NOTE} Pictures are added in the admin.`,
    needs: ["loyalty.manage"],
    input: programInput,
    annotations: UPDATE,
    run: async (args) =>
      noChange(args) ??
      answer(
        await callRoute(handler(loyaltyProgramRoute.PUT), { method: "PUT", path: "/api/admin/loyalty/program", body: args }),
        clean,
      ),
  }),
  tool({
    name: "list_loyalty_rewards",
    title: "Belohnungen ansehen",
    description: "The rewards guests can get with their points or balance.",
    needs: ["loyalty.read"],
    input: z.object({}),
    annotations: READ_ONLY,
    run: async () =>
      answer(await callRoute(handler(rewardsRoute.GET), { method: "GET", path: "/api/admin/loyalty/rewards" }), list(clean)),
  }),
  tool({
    name: "create_loyalty_reward",
    title: "Belohnung anlegen",
    description: `Adds a reward, e.g. "Kaffee gratis" for 50 points. ${LOYALTY_NOTE}`,
    needs: ["loyalty.manage"],
    input: z.object({ ...rewardFields, title: z.string().trim().min(1).max(200) }),
    annotations: WRITE,
    run: async (args) =>
      answer(await callRoute(handler(rewardsRoute.POST), { method: "POST", path: "/api/admin/loyalty/rewards", body: args }), clean),
  }),
  tool({
    name: "update_loyalty_reward",
    title: "Belohnung ändern",
    description: "Changes a reward. Send only what changes.",
    needs: ["loyalty.manage"],
    input: z.object({ id: uuidField("reward, from list_loyalty_rewards"), ...rewardFields }),
    annotations: UPDATE,
    run: async ({ id, ...changes }) =>
      noChange(changes) ??
      answer(
        await callRoute(handler(rewardRoute.PATCH), {
          method: "PATCH",
          path: `/api/admin/loyalty/rewards/${id}`,
          params: { id },
          body: changes,
        }),
        clean,
      ),
  }),
  tool({
    name: "delete_loyalty_reward",
    title: "Belohnung löschen",
    description: "Deletes a reward. Guests can no longer redeem it.",
    needs: ["loyalty.manage"],
    input: z.object({ id: uuidField("reward, from list_loyalty_rewards"), confirm: confirmField }),
    annotations: DELETE,
    run: async ({ id }) =>
      answer(
        await callRoute(handler(rewardRoute.DELETE), { method: "DELETE", path: `/api/admin/loyalty/rewards/${id}`, params: { id } }),
        () => ({ deleted: id }),
      ),
  }),
];

export const OFFER_TOOLS: readonly McpTool[] = [...EVENTS, ...ACTIVITIES, ...LOYALTY];
