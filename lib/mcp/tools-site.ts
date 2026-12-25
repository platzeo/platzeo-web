/**
 * MCP tools for the booking page, the floor plan, areas, tags and the
 * restaurant's notification mails. Same rules as lib/mcp/tools.ts: every
 * tool runs the admin route, which decides access and validates.
 */
import { z } from "zod";
import { BOOKING_FONTS } from "@/lib/booking-styling";
import { CUISINE_KEYS, DIRECTORY_LIMITS } from "@/lib/directory/cuisines";
import { restaurantUpdateSchema, tableUpdateSchema } from "@/lib/validations";
import { callRoute, handler } from "./call";
import { answer, confirmField, DELETE, list, noChange, pick, READ_ONLY, tool, UPDATE, uuidField, WRITE, type McpTool, type Row } from "./kit";
import * as restaurantRoute from "@/app/api/admin/restaurant/route";
import * as uploadRoute from "@/app/api/admin/upload/route";
import * as areaRoute from "@/app/api/admin/areas/[id]/route";
import * as tablesRoute from "@/app/api/admin/tables/route";
import * as tableRoute from "@/app/api/admin/tables/[id]/route";
import * as tagsRoute from "@/app/api/admin/tags/route";
import * as tagRoute from "@/app/api/admin/tags/[id]/route";
import * as notificationsRoute from "@/app/api/admin/settings/notifications/route";

const R = restaurantUpdateSchema.shape;

// ── Booking page ──────────────────────────────────────────────────

const PAGE_FIELDS = [
  "slug",
  "bookingPageActive",
  "deactivationMessage",
  "primaryColor",
  "logoUrl",
  "heroImageUrl",
  "ogImageUrl",
  "themeMode",
  "fontFamily",
  "cornerRadius",
  "buttonStyle",
  "heroStyle",
  "customCss",
  "pageTitle",
  "welcomeText",
  "formHeading",
  "stepLabels",
  "confirmationMsg",
  "pendingMsg",
  "footerText",
  "bookingLanguage",
  "phoneVisible",
  "phoneRequired",
  "notesVisible",
  "occasionVisible",
  "occasionOptions",
  "customFields",
  "termsEnabled",
  "termsUrl",
  "impressumUrl",
  "privacyUrl",
  "newsletterEnabled",
  "newsletterLabel",
  "guestCountStyle",
  "timeSlotStyle",
  "ogTitle",
  "ogDescription",
  "directoryListed",
  "cuisines",
  "directoryText",
  "directoryImages",
  "menuUrl",
] as const;

function pageOf(data: unknown): Row {
  const row = pick(data, PAGE_FIELDS);
  return { ...row, bookingPageUrl: `https://${(data as Row).slug}.platzeo.de` };
}

const pageInput = z.object({
  primaryColor: R.primaryColor.describe('Main colour of buttons and accents, "#rrggbb". Empty for the default.'),
  themeMode: R.themeMode.describe('"light", "dark" or "auto" (follows the guest\'s device)'),
  fontFamily: R.fontFamily.describe(`One of: ${BOOKING_FONTS.join(", ")}`),
  cornerRadius: R.cornerRadius.describe("Rounding of corners in pixels, 0–24"),
  buttonStyle: R.buttonStyle.describe('"filled", "outlined" or "soft"'),
  heroStyle: R.heroStyle.describe('Top of the page: "gradient" (plain colour or the picture), "fullwidth" (large picture), "compact" or "sidebyside"'),
  customCss: R.customCss.describe("Extra CSS for the booking page, for people who ask for it. No @import, url() or backslashes. null removes it."),
  pageTitle: R.pageTitle.describe("Heading of the page. null for the restaurant's name."),
  welcomeText: R.welcomeText.describe("Short welcome under the heading"),
  formHeading: R.formHeading.describe("Heading above the booking form"),
  stepLabels: R.stepLabels.describe("Names of the two steps of the form (step1 day, time and party, step2 contact)"),
  confirmationMsg: R.confirmationMsg.describe("Shown after a confirmed booking"),
  pendingMsg: R.pendingMsg.describe("Shown after a booking request that the restaurant still has to confirm"),
  footerText: R.footerText.describe("Text at the bottom of the page"),
  deactivationMessage: R.deactivationMessage.describe("Shown while the booking page is switched off"),
  bookingLanguage: R.bookingLanguage.describe('Language of the page and the guest mails: "de" or "en"'),
  phoneVisible: R.phoneVisible.describe("Ask guests for a phone number"),
  phoneRequired: R.phoneRequired.describe("Guests must leave a phone number to book, also over the API. Only counts while phoneVisible is true"),
  notesVisible: R.notesVisible.describe("Let guests leave a note"),
  occasionVisible: R.occasionVisible.describe("Let guests pick an occasion"),
  occasionOptions: R.occasionOptions.describe('The occasions to pick from, e.g. ["Geburtstag", "Jahrestag", "Geschäftsessen"]'),
  customFields: R.customFields.describe(
    "Own questions on the form: {id?, label, type: \"text\" | \"select\", required, options?}. Send the whole list; keep the id of a field that stays, so earlier answers stay matched.",
  ),
  termsEnabled: R.termsEnabled.describe("Guests must accept the restaurant's terms (termsUrl) to book"),
  termsUrl: R.termsUrl.describe("Full https:// link to the terms"),
  impressumUrl: R.impressumUrl.describe("Full https:// link to the restaurant's own imprint"),
  privacyUrl: R.privacyUrl.describe("Full https:// link to the restaurant's own privacy policy"),
  newsletterEnabled: R.newsletterEnabled.describe("Offer guests a newsletter opt-in. Shown only while a newsletter service is connected in the admin"),
  newsletterLabel: R.newsletterLabel.describe("Text next to the newsletter checkbox"),
  guestCountStyle: R.guestCountStyle.describe('How guests pick the party size: "buttons", "dropdown" or "stepper"'),
  timeSlotStyle: R.timeSlotStyle.describe('How guests pick a time: "buttons", "dropdown" or "list"'),
  ogTitle: R.ogTitle.describe("Title when the link is shared (WhatsApp, Facebook …)"),
  ogDescription: R.ogDescription.describe("Description when the link is shared"),
  directoryListed: R.directoryListed.describe(
    "Show the restaurant in the public directory www.platzeo.de/restaurants. It appears once address, town, a kitchen and a picture are there. Only change it when the person asks.",
  ),
  cuisines: R.cuisines.describe(`Kitchens for the directory, up to ${DIRECTORY_LIMITS.cuisines}, of: ${CUISINE_KEYS.join(", ")}`),
  directoryText: R.directoryText.describe(
    `A sentence about the restaurant for the directory, at most ${DIRECTORY_LIMITS.text} characters. null for the description from the profile.`,
  ),
  menuUrl: R.menuUrl.describe("Full https:// link to the menu, shown on the booking page and in the directory"),
  slug: R.slug.describe(
    "The address of the booking page, <slug>.platzeo.de. The old address keeps leading to the new one. Only change it when the person asks.",
  ),
});

const IMAGE_KINDS = z.enum(["logo", "hero", "og"]).describe('"logo", "hero" (the large picture at the top) or "og" (picture when the link is shared)');

const PAGE: McpTool[] = [
  tool({
    name: "get_booking_page",
    title: "Buchungsseite ansehen",
    description:
      "How the booking page looks and what it asks: colours, font, layout, texts, form fields, legal links, sharing texts, the entry in the directory, and whether it is switched on. Images are paths of uploads; they are changed in the admin.",
    needs: ["settings.read"],
    input: z.object({}),
    annotations: READ_ONLY,
    run: async () =>
      answer(await callRoute(handler(restaurantRoute.GET), { method: "GET", path: "/api/admin/restaurant" }), pageOf),
  }),
  tool({
    name: "update_booking_page",
    title: "Buchungsseite gestalten",
    description:
      "Changes the look, texts and form of the booking page and the entry in the directory. Send only the fields that change; null or \"\" clears a text. Read get_booking_page first and describe the change before saving. Switching the page on is go_live, off is take_booking_page_offline.",
    needs: ["settings.booking_page"],
    input: pageInput,
    annotations: UPDATE,
    run: async (args) =>
      noChange(args) ??
      answer(await callRoute(handler(restaurantRoute.PUT), { method: "PUT", path: "/api/admin/restaurant", body: args }), pageOf),
  }),
  tool({
    name: "take_booking_page_offline",
    title: "Buchungsseite ausschalten",
    description:
      "Switches the booking page off: guests can no longer book online and see the deactivation message instead. Existing reservations stay. Ask before calling.",
    needs: ["settings.booking_page"],
    input: z.object({
      deactivationMessage: R.deactivationMessage.describe("What guests see meanwhile, e.g. \"Wir machen Betriebsferien bis 3. März.\""),
      confirm: confirmField,
    }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    run: async ({ deactivationMessage }) =>
      answer(
        await callRoute(handler(restaurantRoute.PUT), {
          method: "PUT",
          path: "/api/admin/restaurant",
          body: { bookingPageActive: false, ...(deactivationMessage !== undefined ? { deactivationMessage } : {}) },
        }),
        pageOf,
      ),
  }),
  tool({
    name: "remove_booking_page_image",
    title: "Bild der Buchungsseite entfernen",
    description: "Removes the logo, the large picture or the sharing picture of the booking page. New pictures are uploaded in the admin.",
    needs: ["settings.booking_page"],
    input: z.object({ type: IMAGE_KINDS, confirm: confirmField }),
    annotations: DELETE,
    run: async ({ type }) =>
      answer(
        await callRoute(handler(uploadRoute.DELETE), { method: "DELETE", path: "/api/admin/upload", body: { type } }),
        (data) => pageOf((data as Row)?.restaurant),
      ),
  }),
];

// ── Floor plan ────────────────────────────────────────────────────

const T = tableUpdateSchema.shape;

/** Fields of a table that update_table and move_tables can send, besides the basics. */
export const tableExtraInput = {
  tags: T.tags.describe("Ids of the table's features, from list_tags. Replaces the list."),
  combinableWith: T.combinableWith.describe("Ids of the tables this one can be pushed together with"),
  sortOrder: T.sortOrder,
};

export const tablePlacementInput = {
  posX: T.posX.describe("Position on the floor plan, plan units; null takes the table off the plan"),
  posY: T.posY,
  rotation: T.rotation.describe("Degrees, 0–359"),
  shape: T.shape,
  size: T.size,
  floorWidth: T.floorWidth.describe("Width in plan units, 3–50; null for the size's default"),
  floorHeight: T.floorHeight,
  seatLayout: T.seatLayout.describe("Chairs drawn on each side"),
};

const PLAN_TABLE_FIELDS = [
  "id",
  "name",
  "areaId",
  "minCapacity",
  "maxCapacity",
  "posX",
  "posY",
  "rotation",
  "shape",
  "size",
  "floorWidth",
  "floorHeight",
  "seatLayout",
  "tags",
  "combinableWith",
] as const;

const FLOOR: McpTool[] = [
  tool({
    name: "get_floor_plan",
    title: "Raumplan ansehen",
    description:
      "The floor plan: where each table stands (posX, posY, rotation, shape, size in plan units; a table without posX is not placed yet), the drawn elements (walls, dividers, doors, labels, area shapes) and the table templates. Read it before moving anything, and keep to the scale of what is already there.",
    needs: ["tables.read"],
    input: z.object({}),
    annotations: READ_ONLY,
    run: async () => {
      const restaurant = answer(await callRoute(handler(restaurantRoute.GET), { method: "GET", path: "/api/admin/restaurant" }));
      if (!restaurant.ok) return restaurant;
      const tables = answer(
        await callRoute(handler(tablesRoute.GET), { method: "GET", path: "/api/admin/tables" }),
        list((row) => pick(row, PLAN_TABLE_FIELDS)),
      );
      if (!tables.ok) return tables;
      return {
        ok: true,
        data: { ...pick(restaurant.data, ["floorPlanElements", "tablePresets"]), tables: tables.data },
      };
    },
  }),
  tool({
    name: "update_floor_plan",
    title: "Raumplan zeichnen",
    description:
      "Replaces the drawn elements of the floor plan and/or the table templates. Send the whole list of what changes; elements left out are removed. Each element has a unique id: wall/divider {type, points:[{x,y},…]}, door {type, x, y, width, angle}, label {type, x, y, text, fontSize 1–4.5}, areaShape {type, areaId, points (3+), fillColor}. Tables are placed with move_tables.",
    needs: ["floorplan.edit"],
    input: z.object({ floorPlanElements: R.floorPlanElements, tablePresets: R.tablePresets }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: async (args) =>
      noChange(args) ??
      answer(
        await callRoute(handler(restaurantRoute.PUT), { method: "PUT", path: "/api/admin/restaurant", body: args }),
        (data) => pick(data, ["floorPlanElements", "tablePresets"]),
      ),
  }),
  tool({
    name: "move_tables",
    title: "Tische platzieren",
    description:
      "Places, turns or resizes tables on the floor plan. One entry per table with its id and only what changes. Stops at the first table that is refused and says which ones were moved.",
    needs: ["floorplan.edit"],
    input: z.object({
      tables: z.array(z.object({ id: uuidField("table, from get_floor_plan"), ...tablePlacementInput })).min(1).max(200),
    }),
    annotations: UPDATE,
    run: async (args) => {
      const moved: Row[] = [];
      for (const { id, ...placement } of args.tables) {
        const res = await callRoute(handler(tableRoute.PUT), {
          method: "PUT",
          path: `/api/admin/tables/${id}`,
          params: { id },
          body: placement,
        });
        const result = answer(res, (row) => pick(row, PLAN_TABLE_FIELDS));
        if (!result.ok) {
          return { ok: false, message: `Tisch ${id}: ${result.message}`, details: { moved, ...(result.details ? { errors: result.details } : {}) } };
        }
        moved.push(result.data as Row);
      }
      return { ok: true, data: moved };
    },
  }),
];

// ── Areas and tags ────────────────────────────────────────────────

const AREA_FIELDS = ["id", "name", "isActive", "isOnlineBookable", "sortOrder", "color"] as const;
const TAG_FIELDS = ["id", "name", "sortOrder"] as const;

const ROOMS: McpTool[] = [
  tool({
    name: "update_area",
    title: "Bereich ändern",
    description: "Renames an area, changes its order, colour or whether guests can be seated there online. Send only what changes.",
    needs: ["tables.manage"],
    input: z.object({
      id: uuidField("area, from list_areas"),
      name: z.string().min(1).max(100).optional(),
      sortOrder: z.number().int().optional().describe("Position in lists, smaller first"),
      isActive: z.boolean().optional(),
      isOnlineBookable: z.boolean().optional(),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional().describe("#rrggbb on the floor plan, null for none"),
    }),
    annotations: UPDATE,
    run: async ({ id, ...changes }) =>
      noChange(changes) ??
      answer(
        await callRoute(handler(areaRoute.PUT), { method: "PUT", path: `/api/admin/areas/${id}`, params: { id }, body: changes }),
        (row) => pick(row, AREA_FIELDS),
      ),
  }),
  tool({
    name: "delete_area",
    title: "Bereich löschen",
    description: "Deletes an area. Refused while tables are in it: move or delete them first.",
    needs: ["tables.manage"],
    input: z.object({ id: uuidField("area, from list_areas"), confirm: confirmField }),
    annotations: DELETE,
    run: async ({ id }) =>
      answer(await callRoute(handler(areaRoute.DELETE), { method: "DELETE", path: `/api/admin/areas/${id}`, params: { id } })),
  }),
  tool({
    name: "list_tags",
    title: "Tisch-Merkmale ansehen",
    description: 'Features tables can carry, such as "Fenster", "Barrierefrei" or "Hochstuhl". A table lists the ids of its tags.',
    needs: ["tables.read"],
    input: z.object({}),
    annotations: READ_ONLY,
    run: async () =>
      answer(await callRoute(handler(tagsRoute.GET), { method: "GET", path: "/api/admin/tags" }), list((row) => pick(row, TAG_FIELDS))),
  }),
  tool({
    name: "create_tag",
    title: "Tisch-Merkmal anlegen",
    description: "Creates a feature for tables. Give it to tables with update_table (tags).",
    needs: ["tables.manage"],
    input: z.object({ name: z.string().min(1).max(100), sortOrder: z.number().int().optional() }),
    annotations: WRITE,
    run: async (args) =>
      answer(await callRoute(handler(tagsRoute.POST), { method: "POST", path: "/api/admin/tags", body: args }), (row) => pick(row, TAG_FIELDS)),
  }),
  tool({
    name: "update_tag",
    title: "Tisch-Merkmal ändern",
    description: "Renames a feature or changes its order.",
    needs: ["tables.manage"],
    input: z.object({ id: uuidField("tag, from list_tags"), name: z.string().min(1).max(100).optional(), sortOrder: z.number().int().optional() }),
    annotations: UPDATE,
    run: async ({ id, ...changes }) =>
      noChange(changes) ??
      answer(
        await callRoute(handler(tagRoute.PUT), { method: "PUT", path: `/api/admin/tags/${id}`, params: { id }, body: changes }),
        (row) => pick(row, TAG_FIELDS),
      ),
  }),
  tool({
    name: "delete_tag",
    title: "Tisch-Merkmal löschen",
    description: "Deletes a feature and takes it off every table.",
    needs: ["tables.manage"],
    input: z.object({ id: uuidField("tag, from list_tags"), confirm: confirmField }),
    annotations: DELETE,
    run: async ({ id }) =>
      answer(await callRoute(handler(tagRoute.DELETE), { method: "DELETE", path: `/api/admin/tags/${id}`, params: { id } })),
  }),
];

// ── Notification mails ────────────────────────────────────────────

const notificationInput = z.object({
  recipients: z.array(z.string().email()).max(3).optional().describe("Up to three addresses that get the restaurant's mails. Empty: the restaurant's own address, else the owners."),
  newReservation: z.enum(["each", "daily", "off"]).optional().describe('A mail for each new reservation, one summary a day, or none'),
  newRequest: z.boolean().optional().describe("A mail for each booking request that waits for confirmation"),
  guestCancellation: z.boolean().optional().describe("A mail when a guest cancels"),
  eventSignup: z.boolean().optional().describe("A mail when a guest signs up for an event"),
  activityBooking: z.boolean().optional().describe("A mail when a guest books an activity"),
});

const MAILS: McpTool[] = [
  tool({
    name: "get_notification_settings",
    title: "Benachrichtigungen ansehen",
    description: "Which mails the restaurant gets about new reservations, requests, cancellations, event signups and activity bookings, and to which addresses.",
    needs: ["settings.read"],
    input: z.object({}),
    annotations: READ_ONLY,
    run: async () =>
      answer(await callRoute(handler(notificationsRoute.GET), { method: "GET", path: "/api/admin/settings/notifications" })),
  }),
  tool({
    name: "update_notification_settings",
    title: "Benachrichtigungen ändern",
    description: "Changes which mails the restaurant gets and where they go. Send only what changes.",
    needs: ["settings.profile"],
    input: notificationInput,
    annotations: UPDATE,
    run: async (args) =>
      noChange(args) ??
      answer(
        await callRoute(handler(notificationsRoute.PUT), { method: "PUT", path: "/api/admin/settings/notifications", body: args }),
      ),
  }),
];

export const SITE_TOOLS: readonly McpTool[] = [...PAGE, ...FLOOR, ...ROOMS, ...MAILS];
