import {
  pgTable,
  pgEnum,
  uuid,
  varchar,
  text,
  boolean,
  integer,
  smallint,
  bigint,
  bigserial,
  timestamp,
  date,
  time,
  jsonb,
  numeric,
  uniqueIndex,
  index,
  primaryKey,
  check,
  customType,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";
import type { ImpressumData } from "../legal/impressum";
import type { SpecialHours } from "../calendar-closures";
import type { ReminderSendAt } from "../reminder-time";
import type { AcceptedTerms, PaymentKind, PaymentMode, PaymentSubject } from "../payments/guarantee";

// ─── Enums ──────────────────────────────────────────────────────────

export const reservationStatusEnum = pgEnum("reservation_status", [
  "pending",
  "confirmed",
  "seated",
  "completed",
  "cancelled",
  "no_show",
]);

export const tableStatusEnum = pgEnum("table_status", [
  "free",
  "reserved",
  "occupied",
  "maintenance",
]);

export const confirmationModeEnum = pgEnum("confirmation_mode", [
  "instant",
  "request",
]);

export const bookingSourceEnum = pgEnum("booking_source", [
  "online",
  "phone",
  "walkin",
  "google",
  "api",
  // The directory on www.platzeo.de/restaurants (0091).
  "directory",
]);

export const platformPlanEnum = pgEnum("platform_plan", [
  "starter",
  "pro",
  "kette",
]);

export const restaurantStatusEnum = pgEnum("restaurant_status", [
  "active",
  "trial",
  "suspended",
  "setup",
  // Taken out of service by the organisation's owner (lib/organisation/archive.ts).
  "archived",
]);

export const capacityUnitEnum = pgEnum("capacity_unit", ["covers", "tables"]);

/** Billing state of an organisation (lib/billing/state.ts). */
export const billingStatusEnum = pgEnum("billing_status", [
  "trialing",
  "active",
  "past_due",
  "paused",
  "cancelled",
]);

/** Which allowance paid for a counted reservation (lib/billing/quota.ts). */
export const usageBucketEnum = pgEnum("usage_bucket", [
  "trial",
  "plan",
  "pack",
  "overage",
  "unlimited",
  "exempt",
]);

export const userRoleEnum = pgEnum("user_role", [
  "platform_admin",
  "org_owner",
  "restaurant_owner",
  "manager",
  "host",
  // Added in 0043 (decision R4). Postgres appends new enum values, so the
  // order here is the order of creation, not of rank.
  "accountant",
  "service",
  "viewer",
  "platform_support",
]);

export const loyaltyModeEnum = pgEnum("loyalty_mode", ["stamp", "points"]);

export const loyaltyCardStatusEnum = pgEnum("loyalty_card_status", [
  "active",
  "blocked",
  "expired",
]);

export const loyaltyTxTypeEnum = pgEnum("loyalty_tx_type", [
  "earn",
  "redeem",
  "adjust",
  "expire",
]);

export const loyaltyRewardKindEnum = pgEnum("loyalty_reward_kind", [
  "threshold",
  "points_cost",
  "coupon",
]);

export const loyaltyCouponTypeEnum = pgEnum("loyalty_coupon_type", [
  "percent",
  "fixed_cents",
  "free_item",
  "custom",
]);

// ─── Organisations ──────────────────────────────────────────────────

export const organisations = pgTable(
  "organisations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: varchar("name", { length: 255 }).notNull(),
    plan: platformPlanEnum("plan").notNull().default("starter"),
    billingEmail: varchar("billing_email", { length: 255 }).notNull(),
    // ── Billing (see lib/billing). The organisation is the billing entity:
    // one Stripe customer, one subscription, one pooled quota, one pack balance.
    billingStatus: billingStatusEnum("billing_status").notNull().default("trialing"),
    // DB default is a safety net (14 days from insert); signup sets the real
    // value: end of day 14 in Europe/Berlin.
    trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }).default(
      sql`(now() + interval '14 days')`,
    ),
    /** No charge, no quota, never paused (decision B15). */
    billingExempt: boolean("billing_exempt").notNull().default(false),
    foundingPartner: boolean("founding_partner").notNull().default(false),
    stripeCustomerId: varchar("stripe_customer_id", { length: 255 }),
    stripeSubscriptionId: varchar("stripe_subscription_id", { length: 255 }),
    stripeSubscriptionStatus: varchar("stripe_subscription_status", { length: 32 }),
    stripeSyncedAt: timestamp("stripe_synced_at", { withTimezone: true }),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    /** Scheduled downgrade: applies from `pendingPlanFrom`. */
    pendingPlan: platformPlanEnum("pending_plan"),
    pendingPlanFrom: timestamp("pending_plan_from", { withTimezone: true }),
    /** Restaurant ids the owner wants to keep online after the downgrade. */
    pendingKeepRestaurants: jsonb("pending_keep_restaurants").$type<string[]>(),
    pastDueSince: timestamp("past_due_since", { withTimezone: true }),
    pausedAt: timestamp("paused_at", { withTimezone: true }),
    pausedReason: varchar("paused_reason", { length: 32 }),
    addonLoyalty: boolean("addon_loyalty").notNull().default(false),
    /** In the future: the add-on ends then. In the past: it ended then. */
    addonLoyaltyEndedAt: timestamp("addon_loyalty_ended_at", { withTimezone: true }),
    /** Running balance of `credit_ledger`; only ever changed with a ledger row. */
    packCredits: integer("pack_credits").notNull().default(0),
    /** The same for text messages (0087, lib/sms). */
    smsCredits: integer("sms_credits").notNull().default(0),
    /** Everybody in the organisation needs a two-factor login (lib/two-factor). */
    requireTwoFactor: boolean("require_two_factor").notNull().default(false),
    /** Charges no VAT (§ 19 UStG); guests read it where they buy something (0093, lib/payments/vat.ts). */
    smallBusiness: boolean("small_business").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("organisations_stripe_customer_idx")
      .on(t.stripeCustomerId)
      .where(sql`${t.stripeCustomerId} IS NOT NULL`),
    uniqueIndex("organisations_stripe_subscription_idx")
      .on(t.stripeSubscriptionId)
      .where(sql`${t.stripeSubscriptionId} IS NOT NULL`),
    index("organisations_billing_status_idx").on(t.billingStatus),
    check("organisations_pack_credits_nonneg", sql`${t.packCredits} >= 0`),
    check("organisations_sms_credits_nonneg", sql`${t.smsCredits} >= 0`),
  ],
);

export const organisationsRelations = relations(organisations, ({ many }) => ({
  restaurants: many(restaurants),
  users: many(users),
}));

// ─── Restaurants ────────────────────────────────────────────────────

export const restaurants = pgTable(
  "restaurants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").references(() => organisations.id, { onDelete: "set null" }),
    slug: varchar("slug", { length: 255 }).notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    description: text("description").default(""),
    address: varchar("address", { length: 500 }).default(""),
    city: varchar("city", { length: 255 }).default(""),
    country: varchar("country", { length: 2 }).default("DE"),
    phone: varchar("phone", { length: 50 }).default(""),
    email: varchar("email", { length: 255 }).default(""),
    primaryColor: varchar("primary_color", { length: 7 }).default("#14422b"),
    logoUrl: text("logo_url"),
    heroImageUrl: text("hero_image_url"),
    status: restaurantStatusEnum("status").notNull().default("setup"),
    ownerEmail: varchar("owner_email", { length: 255 }).default(""),
    /** Unused: the names are in custom_domains since 0083. A later migration drops the column. */
    customDomain: varchar("custom_domain", { length: 255 }),
    // plan, stripe_customer_id, stripe_subscription_id and trial_ends_at
    // were dropped by migration 0071 (W-101): billing lives on the
    // organisation since 0042.
    // Booking settings (flattened)
    minAdvanceHours: smallint("min_advance_hours").notNull().default(2),
    maxAdvanceDays: smallint("max_advance_days").notNull().default(60),
    slotIntervalMinutes: smallint("slot_interval_minutes").notNull().default(30),
    defaultTurnoverMinutes: smallint("default_turnover_minutes").notNull().default(90),
    turnoverByPartySize: jsonb("turnover_by_party_size").$type<Record<string, number>>().default({}),
    bufferMinutes: smallint("buffer_minutes").notNull().default(15),
    maxPartySize: smallint("max_party_size").notNull().default(8),
    /** The smallest party that can book online (0080). */
    minPartySize: smallint("min_party_size").notNull().default(1),
    /** "17:00": from then on nobody books online for the same day. NULL: no such time (0080). */
    sameDayCutoff: varchar("same_day_cutoff", { length: 5 }),
    /** Whose public holidays apply (lib/federal-state.ts); NULL until chosen (0080). */
    federalState: varchar("federal_state", { length: 2 }),
    /** Until how many hours before the visit a guest changes a reservation online (0084). */
    guestChangeHours: smallint("guest_change_hours").notNull().default(2),
    /** Guests can wait for a table on a full day (0084, lib/waitlist). */
    waitlistEnabled: boolean("waitlist_enabled").notNull().default(false),
    /** How long a guest has to accept an offered table. */
    waitlistOfferMinutes: smallint("waitlist_offer_minutes").notNull().default(120),
    /** Guests pick an area while booking (0084). */
    areaChoiceEnabled: boolean("area_choice_enabled").notNull().default(false),
    /** Parties above maxPartySize can send a request with a message (0084). */
    groupRequestsEnabled: boolean("group_requests_enabled").notNull().default(true),
    requestModeAbovePartySize: smallint("request_mode_above_party_size"),
    confirmationMode: confirmationModeEnum("confirmation_mode").notNull().default("instant"),
    requireEmailVerification: boolean("require_email_verification").notNull().default(false),
    // Read by nothing since 0080. The next migration can drop it, once the
    // version without it is live (see 0071 for why not sooner).
    capacityUnit: capacityUnitEnum("capacity_unit").notNull().default("covers"),
    /**
     * No-show protection (0079, lib/payments/guarantee.ts): "off", "card" (a
     * card on file) or "deposit", in cents per person, from a party size on,
     * free to cancel until so many hours before the visit.
     */
    guaranteeMode: varchar("guarantee_mode", { length: 10 }).$type<"off" | "card" | "deposit">().notNull().default("off"),
    guaranteeCentsPerPerson: integer("guarantee_cents_per_person").notNull().default(2000),
    guaranteeFromPartySize: smallint("guarantee_from_party_size").notNull().default(6),
    guaranteeDeadlineHours: smallint("guarantee_deadline_hours").notNull().default(24),
    /** How long a group has to pay or to leave a card once the restaurant said yes (0088). */
    guaranteePayHours: smallint("guarantee_pay_hours").notNull().default(24),
    tableWarningMinutes: smallint("table_warning_minutes").notNull().default(30),
    /** From this many no-shows on staff see a warning at the guest (0086, lib/no-shows). */
    noShowWarnAfter: smallint("no_show_warn_after").notNull().default(2),
    /** An online booking of such a guest becomes a request. */
    noShowAsksFirst: boolean("no_show_asks_first").notNull().default(false),
    /** So long after the booked time an untouched reservation becomes a no-show; NULL: never. */
    autoNoShowMinutes: smallint("auto_no_show_minutes"),
    /** When guests are reminded of their visit (0094, lib/reminder-time.ts). */
    reminderSendAt: varchar("reminder_send_at", { length: 20 }).$type<ReminderSendAt>().notNull().default("day_before"),
    /** When that was switched on: earlier visits are left alone. */
    autoNoShowSince: timestamp("auto_no_show_since", { withTimezone: true }),
    floorPlanElements: jsonb("floor_plan_elements").$type<FloorPlanElement[]>().notNull().default([]),
    tablePresets: jsonb("table_presets").$type<TablePreset[]>().notNull().default([]),
    // Booking page customization
    bookingPageActive: boolean("booking_page_active").notNull().default(true),
    deactivationMessage: text("deactivation_message"),
    /** Kept offline because the organisation's plan allows fewer restaurants. */
    overPlanLimit: boolean("over_plan_limit").notNull().default(false),
    /** Set while `status` is "archived"; the status it had before is kept for the restore. */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    statusBeforeArchive: varchar("status_before_archive", { length: 20 }),
    /**
     * Set while the platform locks the restaurant (status "suspended", also
     * when it is archived out of a lock): the reason shown to its owner, the
     * status it returns to and since when (0067).
     */
    lockReason: text("lock_reason"),
    statusBeforeLock: varchar("status_before_lock", { length: 20 }),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    /**
     * How the first steps are done: "self" in the admin, "assistant" through
     * an AI assistant connected over MCP. Empty until the person chose (0066).
     */
    setupMethod: varchar("setup_method", { length: 20 }),
    // Design & Layout
    themeMode: varchar("theme_mode", { length: 10 }).default("light"),
    fontFamily: varchar("font_family", { length: 50 }).default("Inter"),
    cornerRadius: integer("corner_radius").default(8),
    buttonStyle: varchar("button_style", { length: 20 }).default("filled"),
    heroStyle: varchar("hero_style", { length: 20 }).default("gradient"),
    customCss: text("custom_css"),
    // Content & Text
    pageTitle: text("page_title"),
    welcomeText: text("welcome_text"),
    formHeading: text("form_heading"),
    stepLabels: jsonb("step_labels").$type<{ step1?: string; step2?: string; step3?: string }>(),
    confirmationMsg: text("confirmation_msg"),
    pendingMsg: text("pending_msg"),
    footerText: text("footer_text"),
    bookingLanguage: varchar("booking_language", { length: 5 }).default("de"),
    // Form Fields
    phoneVisible: boolean("phone_visible").notNull().default(true),
    /** Only counts while the field is shown (0094). */
    phoneRequired: boolean("phone_required").notNull().default(false),
    notesVisible: boolean("notes_visible").notNull().default(true),
    occasionVisible: boolean("occasion_visible").notNull().default(false),
    occasionOptions: jsonb("occasion_options").$type<string[]>(),
    // `id` is the stable key answers are matched by (lib/booking-fields.ts).
    customFields: jsonb("custom_fields").$type<{ id?: string; label: string; type: string; required: boolean; options?: string[] }[]>(),
    termsEnabled: boolean("terms_enabled").notNull().default(false),
    termsUrl: text("terms_url"),
    // Legal footer (booking page + embed)
    impressumUrl: text("impressum_url"),
    privacyUrl: text("privacy_url"),
    // Facts of the Impressum Platzeo generates when impressumUrl is empty
    // (lib/legal/impressum.ts, migration 0072).
    impressum: jsonb("impressum").$type<ImpressumData>(),
    newsletterEnabled: boolean("newsletter_enabled").notNull().default(false),
    newsletterLabel: text("newsletter_label"),
    guestCountStyle: varchar("guest_count_style", { length: 10 }).default("buttons"),
    timeSlotStyle: varchar("time_slot_style", { length: 10 }).default("buttons"),
    // Widgets & Social
    ogTitle: text("og_title"),
    ogDescription: text("og_description"),
    ogImageUrl: text("og_image_url"),
    // The directory on www.platzeo.de (0091, lib/directory)
    /** The restaurant wants to be found there. Whether it is shown: lib/directory/entries.ts. */
    directoryListed: boolean("directory_listed").notNull().default(false),
    /** Up to three keys of lib/directory/cuisines.ts. */
    cuisines: jsonb("cuisines").$type<string[]>().notNull().default([]),
    /** A sentence; empty: the description. */
    directoryText: text("directory_text"),
    /** Up to five pictures; empty: the hero picture. */
    directoryImages: jsonb("directory_images").$type<string[]>().notNull().default([]),
    menuUrl: text("menu_url"),
    // Timestamps
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("restaurants_slug_idx").on(t.slug),
    uniqueIndex("restaurants_custom_domain_idx")
      .on(t.customDomain)
      .where(sql`${t.customDomain} IS NOT NULL`),
    index("restaurants_org_idx").on(t.orgId),
    index("restaurants_status_idx").on(t.status),
    check(
      "restaurants_guarantee",
      sql`${t.guaranteeMode} IN ('off', 'card', 'deposit')
        AND ${t.guaranteeCentsPerPerson} BETWEEN 100 AND 50000
        AND ${t.guaranteeFromPartySize} >= 1
        AND ${t.guaranteeDeadlineHours} BETWEEN 0 AND 336`,
    ),
    check("restaurants_guarantee_pay", sql`${t.guaranteePayHours} BETWEEN 1 AND 336`),
    index("restaurants_directory_idx").on(t.name).where(sql`${t.directoryListed}`),
  ]
);

// A restaurant's own name for its booking page (lib/custom-domain, migration
// 0083). One row per name; `releasedAt` marks one that was given up and still
// points to us.
export const customDomains = pgTable(
  "custom_domains",
  {
    /** Lower case, umlauts as xn--…, no port. */
    name: varchar("name", { length: 253 }).primaryKey(),
    restaurantId: uuid("restaurant_id").references(() => restaurants.id, { onDelete: "set null" }),
    /** <code>.kunden.platzeo.de is this restaurant's own target. */
    targetCode: varchar("target_code", { length: 16 }).notNull(),
    /** waiting | certificate | active (lib/custom-domain/state.ts) */
    state: varchar("state", { length: 12 }).$type<"waiting" | "certificate" | "active">().notNull().default("waiting"),
    /** A bare domain that pointed to us before it was entered: a TXT entry has to show whose it is. */
    needsTxt: boolean("needs_txt").notNull().default(false),
    /** www.<name> points to us as well and belongs on the certificate. */
    withWww: boolean("with_www").notNull().default(false),
    /** elsewhere | mixed | txt | caa | certificate */
    problem: varchar("problem", { length: 20 }).$type<"elsewhere" | "mixed" | "txt" | "caa" | "certificate">(),
    detail: text("detail"),
    /** Since when an active name no longer points to us. */
    lostAt: timestamp("lost_at", { withTimezone: true }),
    /** Since when the DNS servers of an active name do not answer, and when the owner was told. */
    silentSince: timestamp("silent_since", { withTimezone: true }),
    silentMailAt: timestamp("silent_mail_at", { withTimezone: true }),
    /** End of the certificate the server has, and when the owner was told that it is not renewed. */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    certificateMailAt: timestamp("certificate_mail_at", { withTimezone: true }),
    /** Failed certificates in a row, and when the server tries again. */
    failures: smallint("failures").notNull().default(0),
    retryAt: timestamp("retry_at", { withTimezone: true }),
    /** The last time DNS answered. */
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    nextCheckAt: timestamp("next_check_at", { withTimezone: true }).notNull().defaultNow(),
    releasedAt: timestamp("released_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("custom_domains_restaurant_idx").on(t.restaurantId).where(sql`${t.releasedAt} IS NULL`),
    index("custom_domains_next_check_idx").on(t.nextCheckAt),
  ],
);

// Per-edge seat layout for rectangular tables
export interface SeatLayout {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

// Reusable table template the user can save and re-apply when creating a new
// table, so identical tables don't need their dimensions/seats re-entered.
// Stored as a JSONB array on the restaurant (see restaurants.tablePresets).
export interface TablePreset {
  id: string;
  name: string;
  shape: "rect" | "round";
  size: "sm" | "md" | "lg";
  floorWidth: number | null;
  floorHeight: number | null;
  seatLayout: SeatLayout | null;
  minCapacity: number;
  maxCapacity: number;
  isOnlineBookable: boolean;
  isCombinable: boolean;
}

// Floor plan element types stored as JSONB.
// Walls/dividers are polylines (one element = many segments).
// Doors are point-anchored gaps. Labels are point-anchored text.
// AreaShape draws a polygon footprint for an area on the plan.
//
// Legacy on-disk shape `{ type, x1, y1, x2, y2, label? }` is normalised
// in the client store on load — see migrateFloorPlanElements().
export interface LegacyFloorPlanElement {
  id: string;
  type: "wall" | "divider" | "label";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  label?: string;
}

export interface FloorPoint {
  x: number;
  y: number;
}

export type FloorPlanElement =
  | { id: string; type: "wall"; points: FloorPoint[]; thickness?: number }
  | { id: string; type: "divider"; points: FloorPoint[] }
  | { id: string; type: "door"; x: number; y: number; width: number; angle: number; wallId?: string }
  | { id: string; type: "label"; x: number; y: number; text: string; fontSize?: number; rotation?: number }
  | { id: string; type: "areaShape"; areaId: string; points: FloorPoint[]; fillColor?: string }
  | LegacyFloorPlanElement;

export const restaurantsRelations = relations(restaurants, ({ one, many }) => ({
  organisation: one(organisations, {
    fields: [restaurants.orgId],
    references: [organisations.id],
  }),
  areas: many(areas),
  tags: many(tags),
  tables: many(tables),
  shifts: many(shifts),
  reservations: many(reservations),
  guests: many(guests),
  userRestaurants: many(userRestaurants),
}));

// ─── Areas ──────────────────────────────────────────────────────────

export const areas = pgTable(
  "areas",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 255 }).notNull(),
    sortOrder: smallint("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    isOnlineBookable: boolean("is_online_bookable").notNull().default(true),
    color: varchar("color", { length: 7 }),  // #rrggbb, used by floor-plan area shapes
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("areas_restaurant_idx").on(t.restaurantId),
    // One name per area in a restaurant, without case, surrounding spaces and the
    // difference between final and medial sigma (0068, 0070).
    uniqueIndex("areas_restaurant_name_fold_idx").on(t.restaurantId, sql`translate(lower(btrim(${t.name})), chr(962), chr(963))`),
  ]
);

export const areasRelations = relations(areas, ({ one, many }) => ({
  restaurant: one(restaurants, {
    fields: [areas.restaurantId],
    references: [restaurants.id],
  }),
  tables: many(tables),
}));

// ─── Tags ───────────────────────────────────────────────────────────

export const tags = pgTable(
  "tags",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 100 }).notNull(),
    sortOrder: smallint("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("tags_restaurant_idx").on(t.restaurantId),
    // One name per tag in a restaurant, without case, surrounding spaces and the
    // difference between final and medial sigma (0068, 0070).
    uniqueIndex("tags_restaurant_name_fold_idx").on(t.restaurantId, sql`translate(lower(btrim(${t.name})), chr(962), chr(963))`),
  ]
);

export const tagsRelations = relations(tags, ({ one }) => ({
  restaurant: one(restaurants, {
    fields: [tags.restaurantId],
    references: [restaurants.id],
  }),
}));

// ─── Tables ─────────────────────────────────────────────────────────

export const tableShapeEnum = pgEnum("table_shape", ["rect", "round"]);
export const tableSizeEnum = pgEnum("table_size", ["sm", "md", "lg"]);

export const tables = pgTable(
  "tables",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    areaId: uuid("area_id").references(() => areas.id, { onDelete: "set null" }),
    name: varchar("name", { length: 100 }).notNull(),
    minCapacity: smallint("min_capacity").notNull().default(1),
    maxCapacity: smallint("max_capacity").notNull().default(2),
    isOnlineBookable: boolean("is_online_bookable").notNull().default(true),
    isCombinable: boolean("is_combinable").notNull().default(false),
    status: tableStatusEnum("status").notNull().default("free"),
    tags: jsonb("tags").$type<string[]>().default([]),
    sortOrder: smallint("sort_order").notNull().default(0),
    // Floor plan positioning (null = not placed on floor plan)
    posX: smallint("pos_x"),
    posY: smallint("pos_y"),
    rotation: smallint("rotation").notNull().default(0),
    shape: tableShapeEnum("shape").notNull().default("rect"),
    size: tableSizeEnum("size").notNull().default("md"),
    // Custom floor plan dimensions (% of canvas, null = use size preset)
    floorWidth: smallint("floor_width"),
    floorHeight: smallint("floor_height"),
    // Per-edge seat layout for visual display (null = auto from maxCapacity)
    seatLayout: jsonb("seat_layout").$type<SeatLayout>(),
    // IDs of tables this one can be combined with
    combinableWith: jsonb("combinable_with").$type<string[]>().notNull().default([]),
    // How many seats are lost when combined with a specific table { [tableId]: seatsLost }
    combiSeatsLost: jsonb("combi_seats_lost").$type<Record<string, number>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("tables_restaurant_idx").on(t.restaurantId),
    index("tables_area_idx").on(t.areaId),
  ]
);

export const tablesRelations = relations(tables, ({ one, many }) => ({
  restaurant: one(restaurants, {
    fields: [tables.restaurantId],
    references: [restaurants.id],
  }),
  area: one(areas, {
    fields: [tables.areaId],
    references: [areas.id],
  }),
  reservations: many(reservations),
}));

// ─── Shifts (opening hours) ────────────────────────────────────────

export const shifts = pgTable(
  "shifts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    dayOfWeek: smallint("day_of_week").notNull(), // 0=Monday … 6=Sunday
    name: varchar("name", { length: 100 }).notNull(),
    startTime: time("start_time").notNull(),
    endTime: varchar("end_time", { length: 5 }).notNull(),
    // Read by nothing. A later migration can drop it, once the version
    // without it is live (see 0071 for why not sooner).
    capacity: integer("capacity").notNull().default(60),
    /** Guests that may arrive online at one start time; NULL for no limit (0080). */
    guestsPerStart: integer("guests_per_start"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("shifts_restaurant_day_idx").on(t.restaurantId, t.dayOfWeek),
  ]
);

export const shiftsRelations = relations(shifts, ({ one }) => ({
  restaurant: one(restaurants, {
    fields: [shifts.restaurantId],
    references: [restaurants.id],
  }),
}));

// ─── Guests ─────────────────────────────────────────────────────────

export const guests = pgTable(
  "guests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    firstName: varchar("first_name", { length: 100 }).notNull(),
    lastName: varchar("last_name", { length: 100 }).notNull(),
    email: varchar("email", { length: 255 }).notNull(),
    phone: varchar("phone", { length: 50 }).default(""),
    notes: text("notes"),
    marketingConsent: boolean("marketing_consent").notNull().default(false),
    /** When the newsletter consent was given and the sentence shown with it (0069); NULL for older consents. */
    marketingConsentAt: timestamp("marketing_consent_at", { withTimezone: true }),
    marketingConsentText: text("marketing_consent_text"),
    noShowCount: integer("no_show_count").notNull().default(0),
    vip: boolean("vip").notNull().default(false),
    /** Health data (0086): only for roles with guests.read, never in a push message or a webhook. */
    allergies: text("allergies"),
    accountId: uuid("account_id").references(() => guestAccounts.id, { onDelete: "set null" }),
    /** The last mail that asked for a review, and when the guest ended them (0087, lib/reviews). */
    reviewAskedAt: timestamp("review_asked_at", { withTimezone: true }),
    reviewEndedAt: timestamp("review_ended_at", { withTimezone: true }),
    /** Records that were merged into this one: a link made for them still finds the guest. */
    mergedIds: jsonb("merged_ids").$type<string[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("guests_restaurant_email_idx").on(t.restaurantId, t.email),
    index("guests_restaurant_idx").on(t.restaurantId),
    index("guests_account_idx").on(t.accountId),
  ]
);

export const guestsRelations = relations(guests, ({ one, many }) => ({
  restaurant: one(restaurants, {
    fields: [guests.restaurantId],
    references: [restaurants.id],
  }),
  account: one(guestAccounts, {
    fields: [guests.accountId],
    references: [guestAccounts.id],
  }),
  reservations: many(reservations),
  loyaltyCards: many(loyaltyCards),
}));

// ─── Reservations ───────────────────────────────────────────────────

/**
 * A reservation that repeats (0086, lib/series): how its next dates are made.
 * The dates themselves are ordinary reservations with `seriesId`.
 */
export const reservationSeries = pgTable(
  "reservation_series",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    guestId: uuid("guest_id")
      .notNull()
      .references(() => guests.id, { onDelete: "cascade" }),
    /** 1, 2 or 4 */
    intervalWeeks: smallint("interval_weeks").notNull(),
    /** The dates are counted from here. */
    startDate: date("start_date").notNull(),
    /** The last possible day; NULL: no end. */
    until: date("until"),
    /** Every date up to this day has been made or left out. */
    generatedUntil: date("generated_until").notNull(),
    time: time("time").notNull(),
    partySize: smallint("party_size").notNull(),
    durationMinutes: smallint("duration_minutes").notNull(),
    /** The table the guests want; NULL: any. */
    tableId: uuid("table_id").references(() => tables.id, { onDelete: "set null" }),
    combinedTableIds: jsonb("combined_table_ids").$type<string[]>().notNull().default([]),
    occasion: varchar("occasion", { length: 100 }),
    notes: text("notes"),
    /** The number entered with it, for each of its dates (0092). */
    phone: varchar("phone", { length: 50 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("reservation_series_restaurant_idx").on(t.restaurantId),
    index("reservation_series_guest_idx").on(t.guestId),
  ],
);

export const reservations = pgTable(
  "reservations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    guestId: uuid("guest_id")
      .notNull()
      .references(() => guests.id, { onDelete: "cascade" }),
    tableId: uuid("table_id").references(() => tables.id, { onDelete: "set null" }),
    combinedTableIds: jsonb("combined_table_ids").$type<string[]>().default([]),
    date: date("date").notNull(),
    time: time("time").notNull(),
    partySize: smallint("party_size").notNull(),
    durationMinutes: smallint("duration_minutes").notNull().default(90),
    status: reservationStatusEnum("status").notNull().default("pending"),
    /**
     * What a pending reservation waits for (0079): the guest's payment, the
     * guest's e-mail confirmation or the restaurant's answer. A trigger
     * empties it for every other status and fills in "request".
     */
    waitingFor: varchar("waiting_for", { length: 16 }).$type<"payment" | "verification" | "request">(),
    occasion: varchar("occasion", { length: 100 }),
    notes: text("notes"),
    // `id` of the answered field; absent on reservations made before fields had ids.
    customFields: jsonb("custom_fields").$type<{ id?: string; label: string; value: string }[]>(),
    source: bookingSourceEnum("source").notNull().default("online"),
    // The language the guest booked in ("de" | "en"), sent by the form. NULL
    // (staff entered it, or an older row): the restaurant's booking language.
    lang: varchar("lang", { length: 5 }),
    reminderSentAt: timestamp("reminder_sent_at", { withTimezone: true }),
    /**
     * The moments of a visit (0067). `declinedAt`: the restaurant declined
     * the request (status "cancelled"); NULL for requests declined before
     * the column, which are read from the activity log. `seatedAt` and
     * `completedAt`: when the party sat down and when the visit was
     * completed; NULL where nobody recorded it (older rows).
     */
    declinedAt: timestamp("declined_at", { withTimezone: true }),
    seatedAt: timestamp("seated_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    /** The guest answered "Wir kommen"; empty again when the visit moves (0084). */
    guestComingAt: timestamp("guest_coming_at", { withTimezone: true }),
    /**
     * A table offered to somebody on the waitlist: pending until the guest
     * accepts, at the latest until this moment (0084, lib/waitlist).
     */
    offeredUntil: timestamp("offered_until", { withTimezone: true }),
    /** The notice about the review mail the guest read in the form (0087, REVIEW_NOTICE in lib/reviews/rules.ts). */
    reviewNotice: varchar("review_notice", { length: 16 }),
    /**
     * The number given with this booking (0092): texts go here, never to the
     * number of the guest record (lib/sms/build.ts).
     */
    phone: varchar("phone", { length: 50 }),
    /**
     * How often the reservation was changed, and which revision last changed
     * what (0074). A database trigger writes both on every update; code only
     * reads them (lib/reservation-change.ts).
     */
    revision: integer("revision").notNull().default(1),
    fieldRevisions: jsonb("field_revisions").$type<Partial<Record<string, number>>>().notNull().default({}),
    /** The series this date belongs to (0086). */
    seriesId: uuid("series_id").references(() => reservationSeries.id, { onDelete: "set null" }),
    /** Changed or cancelled on its own: "all that follow" leaves it alone (lib/series/following.ts). */
    seriesException: boolean("series_exception").notNull().default(false),
    /** The job that marks no-shows stays away (lib/no-shows.ts). */
    autoNoShowOff: boolean("auto_no_show_off").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("reservations_restaurant_date_idx").on(t.restaurantId, t.date),
    // Availability / day-view queries only look at live reservations.
    index("reservations_restaurant_date_active_idx")
      .on(t.restaurantId, t.date)
      .where(sql`${t.status} NOT IN ('cancelled', 'no_show')`),
    index("reservations_guest_idx").on(t.guestId),
    index("reservations_table_idx").on(t.tableId),
    index("reservations_status_idx").on(t.status),
    // The public API: what changed since (0082).
    index("reservations_restaurant_updated_idx").on(t.restaurantId, t.updatedAt),
    index("reservations_offered_idx").on(t.offeredUntil).where(sql`${t.offeredUntil} IS NOT NULL`),
    index("reservations_series_idx").on(t.seriesId, t.date).where(sql`${t.seriesId} IS NOT NULL`),
  ]
);

export const reservationsRelations = relations(reservations, ({ one }) => ({
  restaurant: one(restaurants, {
    fields: [reservations.restaurantId],
    references: [restaurants.id],
  }),
  guest: one(guests, {
    fields: [reservations.guestId],
    references: [guests.id],
  }),
  table: one(tables, {
    fields: [reservations.tableId],
    references: [tables.id],
  }),
}));

// ─── Users ──────────────────────────────────────────────────────────

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").references(() => organisations.id, { onDelete: "set null" }),
    firstName: varchar("first_name", { length: 100 }).notNull(),
    lastName: varchar("last_name", { length: 100 }).notNull(),
    email: varchar("email", { length: 255 }).notNull(),
    passwordHash: text("password_hash").notNull(),
    // False while nobody knows a password of the account: a signup through
    // Google, an activation link that was not used yet. Then the hash is a
    // random one and the account's own changes do not ask for it.
    hasPassword: boolean("has_password").notNull().default(true),
    role: userRoleEnum("role").notNull().default("host"),
    // Bumped on every password change or reset; a browser session issued
    // with an older value is rejected (lib/permissions/identity.ts).
    sessionVersion: integer("session_version").notNull().default(0),
    // When the address was confirmed (link, login code, reset, Google).
    // A signup signs in before that; it cannot go live until then (0065).
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("users_email_idx").on(t.email),
    index("users_org_idx").on(t.orgId),
  ]
);

export const usersRelations = relations(users, ({ one, many }) => ({
  organisation: one(organisations, {
    fields: [users.orgId],
    references: [organisations.id],
  }),
  userRestaurants: many(userRestaurants),
}));

// ─── Two-factor login (lib/two-factor) ──────────────────────────────

export const userTwoFactor = pgTable("user_two_factor", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  /** The TOTP secret, encrypted under TWO_FACTOR_KEY (lib/two-factor/key.ts). */
  secret: text("secret").notNull(),
  /** Null while the setup waits for its first code: no second step yet. */
  enabledAt: timestamp("enabled_at", { withTimezone: true }),
  /** 30-second step of the last accepted code: each code works once. */
  lastStep: integer("last_step"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const twoFactorBackupCodes = pgTable(
  "two_factor_backup_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeHash: varchar("code_hash", { length: 64 }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("two_factor_backup_codes_user_hash_idx").on(t.userId, t.codeHash)],
);

// ─── Custom roles (per restaurant) ──────────────────────────────────
// A named set of restaurant-scope permission keys from
// lib/permissions/catalogue.ts, built by an owner and assigned to staff.

export const customRoles = pgTable(
  "custom_roles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 100 }).notNull(),
    description: text("description").notNull().default(""),
    permissions: jsonb("permissions").$type<string[]>().notNull().default([]),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The unique index is on (restaurant_id, lower(name)), see 0043.
    index("custom_roles_restaurant_idx").on(t.restaurantId),
    index("custom_roles_created_by_idx").on(t.createdBy),
  ]
);

// ─── User ↔ Restaurant (many-to-many) ──────────────────────────────

export const userRestaurants = pgTable(
  "user_restaurants",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    // Always a restaurant-level role (check constraint in 0044). This is the
    // role that counts inside the restaurant, for the web admin and the staff
    // app alike; users.role only matters above the restaurant.
    role: userRoleEnum("role").notNull().default("host"),
    // When set, the permissions of the member come from this custom role
    // instead of `role`. If the custom role is deleted, `role` applies again.
    customRoleId: uuid("custom_role_id").references(() => customRoles.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("user_restaurants_pk").on(t.userId, t.restaurantId),
    index("user_restaurants_restaurant_idx").on(t.restaurantId),
    index("user_restaurants_custom_role_idx").on(t.customRoleId),
  ]
);

export const userRestaurantsRelations = relations(userRestaurants, ({ one }) => ({
  user: one(users, {
    fields: [userRestaurants.userId],
    references: [users.id],
  }),
  restaurant: one(restaurants, {
    fields: [userRestaurants.restaurantId],
    references: [restaurants.id],
  }),
}));

// ─── Password Reset Tokens ────────────────────────────────────────

export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: varchar("token", { length: 255 }).notNull(),
    // "invite" (72h, account activation), "reset" (1h, forgot password),
    // "verify" (72h, confirm the address), "code" (10 min, login code),
    // "login" (2 min, one sign-in right after a password was set) or
    // "two_factor" (10 min, a login that waits for its second step)
    purpose: varchar("purpose", { length: 20 }).notNull().default("reset"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("password_reset_tokens_token_idx").on(t.token),
    index("password_reset_tokens_user_idx").on(t.userId),
    index("password_reset_tokens_user_purpose_idx").on(t.userId, t.purpose),
  ]
);

export const passwordResetTokensRelations = relations(passwordResetTokens, ({ one }) => ({
  user: one(users, {
    fields: [passwordResetTokens.userId],
    references: [users.id],
  }),
}));

// ─── Team invitations (migration 0059) ────────────────────────────
// Adding somebody to a restaurant's team is an invitation the person accepts
// or declines (lib/team-invitations.ts). The membership, and for an address
// without an account the account itself, exist only after acceptance.

export type TeamInvitationStatus = "pending" | "accepted" | "declined" | "withdrawn";

export const teamInvitations = pgTable(
  "team_invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    /** Lower case. Compared with users.email when the invitation is accepted. */
    email: varchar("email", { length: 255 }).notNull(),
    firstName: varchar("first_name", { length: 100 }).notNull(),
    lastName: varchar("last_name", { length: 100 }).notNull(),
    // Like user_restaurants: a built-in role, or the fallback next to a custom role.
    role: userRoleEnum("role").notNull().default("host"),
    customRoleId: uuid("custom_role_id").references(() => customRoles.id, {
      onDelete: "set null",
    }),
    /** SHA-256 of the token in the mail. */
    token: varchar("token", { length: 255 }).notNull(),
    /** "Expired" is pending past `expiresAt`. */
    status: varchar("status", { length: 16 }).$type<TeamInvitationStatus>().notNull().default("pending"),
    invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" }),
    acceptedUserId: uuid("accepted_user_id").references(() => users.id, { onDelete: "set null" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("team_invitations_token_idx").on(t.token),
    uniqueIndex("team_invitations_open_idx")
      .on(t.restaurantId, t.email)
      .where(sql`${t.status} = 'pending'`),
    index("team_invitations_restaurant_idx").on(t.restaurantId),
    index("team_invitations_custom_role_idx").on(t.customRoleId),
    index("team_invitations_invited_by_idx").on(t.invitedBy),
    index("team_invitations_accepted_user_idx").on(t.acceptedUserId),
    check(
      "team_invitations_status_check",
      sql`${t.status} IN ('pending', 'accepted', 'declined', 'withdrawn')`,
    ),
  ],
);

// ─── Changing the login address (migration 0059) ──────────────────
// A new login address takes effect when the link sent to it is opened
// (lib/email-change.ts). The old address gets a notice with a link to object.

export type EmailChangeStatus = "pending" | "confirmed" | "cancelled" | "reverted";

export const emailChangeRequests = pgTable(
  "email_change_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    oldEmail: varchar("old_email", { length: 255 }).notNull(),
    newEmail: varchar("new_email", { length: 255 }).notNull(),
    /** SHA-256 of the link sent to the new address. */
    confirmToken: varchar("confirm_token", { length: 255 }).notNull(),
    /** SHA-256 of the link sent to the old address. */
    objectionToken: varchar("objection_token", { length: 255 }).notNull(),
    status: varchar("status", { length: 16 }).$type<EmailChangeStatus>().notNull().default("pending"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    objectionExpiresAt: timestamp("objection_expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("email_change_requests_confirm_idx").on(t.confirmToken),
    uniqueIndex("email_change_requests_objection_idx").on(t.objectionToken),
    uniqueIndex("email_change_requests_open_idx")
      .on(t.userId)
      .where(sql`${t.status} = 'pending'`),
    index("email_change_requests_user_idx").on(t.userId),
    check(
      "email_change_requests_status_check",
      sql`${t.status} IN ('pending', 'confirmed', 'cancelled', 'reverted')`,
    ),
  ],
);

// ─── Revoked Sessions (migration 0053) ────────────────────────────
// A browser session is a JWT; logging out writes its id (`sid`) here and
// lib/auth.ts refuses it from then on. A row is kept for as long as a copy
// of the token could still be valid. Ending ALL sessions of an account is
// `users.sessionVersion`, not this table.

export const revokedSessions = pgTable(
  "revoked_sessions",
  {
    sid: varchar("sid", { length: 64 }).primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("revoked_sessions_user_idx").on(t.userId),
    index("revoked_sessions_expires_idx").on(t.expiresAt),
  ]
);

// ─── Reservation Manage Tokens ──────────────────────────────────

export const reservationManageTokens = pgTable(
  "reservation_manage_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reservationId: uuid("reservation_id")
      .notNull()
      .references(() => reservations.id, { onDelete: "cascade" }),
    token: varchar("token", { length: 255 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("reservation_manage_tokens_token_idx").on(t.token),
    index("reservation_manage_tokens_reservation_idx").on(t.reservationId),
  ]
);

export const reservationManageTokensRelations = relations(reservationManageTokens, ({ one }) => ({
  reservation: one(reservations, {
    fields: [reservationManageTokens.reservationId],
    references: [reservations.id],
  }),
}));

// ─── Booking Verifications ───────────────────────────────────────

export const bookingVerifications = pgTable(
  "booking_verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reservationId: uuid("reservation_id")
      .notNull()
      .references(() => reservations.id, { onDelete: "cascade" }),
    token: varchar("token", { length: 255 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("booking_verifications_token_idx").on(t.token),
    index("booking_verifications_reservation_idx").on(t.reservationId),
  ]
);

export const bookingVerificationsRelations = relations(bookingVerifications, ({ one }) => ({
  reservation: one(reservations, {
    fields: [bookingVerifications.reservationId],
    references: [reservations.id],
  }),
}));

// ─── Webhooks ──────────────────────────────────────────────────────

export const webhooks = pgTable(
  "webhooks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 100 }).notNull(),
    /** For a team channel sealed (lib/integrations/channel-address.ts), or `telegram:<chat>`. */
    url: text("url").notNull(),
    secret: varchar("secret", { length: 64 }).notNull(),
    events: jsonb("events").$type<string[]>().notNull().default([]),
    active: boolean("active").notNull().default(true),
    description: text("description"),
    // Optional custom HTTP headers sent with each delivery
    headers: jsonb("headers").$type<Record<string, string>>().notNull().default({}),
    // HTTP method - nearly always POST but allow override
    method: varchar("method", { length: 10 }).notNull().default("POST"),
    // Wrap payload in a container or send the raw event data
    payloadTemplate: varchar("payload_template", { length: 20 }).notNull().default("standard"),
    // Retry configuration
    retryEnabled: boolean("retry_enabled").notNull().default(true),
    maxRetries: smallint("max_retries").notNull().default(3),
    timeoutMs: smallint("timeout_ms").notNull().default(10000),
    // Content type of the request body
    contentType: varchar("content_type", { length: 50 }).notNull().default("application/json"),
    // Observability
    lastTriggeredAt: timestamp("last_triggered_at", { withTimezone: true }),
    lastStatusCode: smallint("last_status_code"),
    lastError: text("last_error"),
    successCount: integer("success_count").notNull().default(0),
    failureCount: integer("failure_count").notNull().default(0),
    /** webhook | slack | teams | telegram: what a delivery looks like (0082, lib/integrations/channels.ts). */
    kind: varchar("kind", { length: 16 }).notNull().default("webhook"),
    /** Does a team message name the guest? */
    includeNames: boolean("include_names").notNull().default(true),
    /** Made through the public API with this key; ends with it. */
    apiKeyId: uuid("api_key_id").references(() => apiKeys.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("webhooks_restaurant_idx").on(t.restaurantId),
  ]
);

export const webhooksRelations = relations(webhooks, ({ one, many }) => ({
  restaurant: one(restaurants, {
    fields: [webhooks.restaurantId],
    references: [restaurants.id],
  }),
  deliveries: many(webhookDeliveries),
}));

// ─── Webhook Deliveries (delivery log) ─────────────────────────────

export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    webhookId: uuid("webhook_id")
      .notNull()
      .references(() => webhooks.id, { onDelete: "cascade" }),
    event: varchar("event", { length: 80 }).notNull(),
    statusCode: smallint("status_code"),
    success: boolean("success").notNull().default(false),
    attempt: smallint("attempt").notNull().default(1),
    durationMs: integer("duration_ms"),
    requestBody: text("request_body"),
    responseBody: text("response_body"),
    error: text("error"),
    // Which delivery (webhook_outbox.id) this attempt belongs to, and when
    // the next attempt is due; NULL: there will be none. Old rows and test
    // deliveries have neither (migration 0052).
    deliveryId: uuid("delivery_id"),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    // Sent by the test button (migration 0061). Before that the mark was the
    // text "[TEST]" at the start of `error`.
    test: boolean("test").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("webhook_deliveries_webhook_idx").on(t.webhookId, t.createdAt),
    index("webhook_deliveries_created_idx").on(t.createdAt),
  ]
);

export const webhookDeliveriesRelations = relations(webhookDeliveries, ({ one }) => ({
  webhook: one(webhooks, {
    fields: [webhookDeliveries.webhookId],
    references: [webhooks.id],
  }),
}));

// ─── Webhook outbox (migration 0052) ───────────────────────────────
// One row per event and webhook; see lib/webhooks.ts. `id` is the delivery
// id the receiver sees and stays the same for every attempt. `body` is the
// exact request body and is emptied when the row is settled.

export const webhookOutbox = pgTable(
  "webhook_outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    webhookId: uuid("webhook_id")
      .notNull()
      .references(() => webhooks.id, { onDelete: "cascade" }),
    event: varchar("event", { length: 80 }).notNull(),
    /** Rows of one webhook about the same thing are sent one after the other (0082); NULL: in no order. */
    subject: varchar("subject", { length: 64 }),
    body: text("body"),
    /** pending | delivered | failed | cancelled */
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (t) => [
    index("webhook_outbox_pending_idx").on(t.nextAttemptAt).where(sql`${t.status} = 'pending'`),
    index("webhook_outbox_subject_idx")
      .on(t.webhookId, t.subject)
      .where(sql`${t.status} = 'pending' AND ${t.subject} IS NOT NULL`),
    index("webhook_outbox_webhook_idx").on(t.webhookId),
    index("webhook_outbox_created_idx").on(t.createdAt),
  ],
);

// ─── API Keys ──────────────────────────────────────────────────────

export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Who created the key. The key belongs to the restaurant: it survives the
    // account of its creator and does not depend on their memberships.
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    key: varchar("key", { length: 64 }).notNull(),
    name: varchar("name", { length: 100 }).notNull(),
    // Permission keys from the catalogue (apiKey: true only).
    scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("api_keys_key_idx").on(t.key),
    index("api_keys_user_idx").on(t.userId),
    index("api_keys_restaurant_idx").on(t.restaurantId),
  ]
);

export const apiKeysRelations = relations(apiKeys, ({ one }) => ({
  user: one(users, {
    fields: [apiKeys.userId],
    references: [users.id],
  }),
  restaurant: one(restaurants, {
    fields: [apiKeys.restaurantId],
    references: [restaurants.id],
  }),
}));

// ─── Idempotency keys of the public API (migration 0082) ───────────
// See lib/api-v1-idempotency.ts. `reservationId` is empty while the first
// request still runs.

export const apiIdempotencyKeys = pgTable(
  "api_idempotency_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    /** `key:<api key>` or `oauth:<client>:<person>`. */
    caller: varchar("caller", { length: 80 }).notNull(),
    keyHash: varchar("key_hash", { length: 64 }).notNull(),
    requestHash: varchar("request_hash", { length: 64 }).notNull(),
    reservationId: uuid("reservation_id").references(() => reservations.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("api_idempotency_keys_key_idx").on(t.restaurantId, t.caller, t.keyHash),
    index("api_idempotency_keys_created_idx").on(t.createdAt),
  ],
);

// ─── Calendar feeds (migration 0082) ───────────────────────────────
// One secret iCal address per person and restaurant (lib/integrations/calendar-feed.ts).

export const calendarFeeds = pgTable(
  "calendar_feeds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Part of the signed address: a new version ends the old address. */
    version: integer("version").notNull().default(1),
    /** Names of guests, or only the number of persons and the time. */
    showNames: boolean("show_names").notNull().default(false),
    lastReadAt: timestamp("last_read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("calendar_feeds_person_idx").on(t.restaurantId, t.userId),
    index("calendar_feeds_user_idx").on(t.userId),
  ],
);

// ─── OAuth Clients ────────────────────────────────────────────────

export const oauthClients = pgTable(
  "oauth_clients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: varchar("client_id", { length: 50 }).notNull(),
    name: varchar("name", { length: 100 }).notNull(),
    redirectUris: jsonb("redirect_uris").$type<string[]>().notNull().default([]),
    /** Registered by the application itself (RFC 7591), not by us (0066). */
    dynamic: boolean("dynamic").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("oauth_clients_client_id_idx").on(t.clientId),
  ]
);

export const oauthClientsRelations = relations(oauthClients, ({ many }) => ({
  tokens: many(oauthTokens),
}));

// ─── OAuth Authorization Codes ────────────────────────────────────
// Single-use short-lived codes issued by /api/oauth/authorize and consumed
// by /api/oauth/token. Persisted in DB (not in-memory) so the flow works
// across instances and so code size is bounded.

export const oauthAuthorizationCodes = pgTable(
  "oauth_authorization_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // SHA-256(code) - plaintext code is never stored.
    codeHash: varchar("code_hash", { length: 64 }).notNull(),
    clientId: varchar("client_id", { length: 50 }).notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeChallenge: varchar("code_challenge", { length: 128 }).notNull(),
    redirectUri: text("redirect_uri").notNull(),
    scope: varchar("scope", { length: 255 }),
    // The restaurant the user granted access to (their active one).
    restaurantId: uuid("restaurant_id").references(() => restaurants.id, {
      onDelete: "cascade",
    }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    // Hash of the consent form's value: a form posted twice finds its row (0064).
    consentKey: varchar("consent_key", { length: 64 }),
    // The server the tokens are for (RFC 8707), e.g. the MCP server (0066).
    resource: text("resource"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("oauth_authorization_codes_hash_idx").on(t.codeHash),
    uniqueIndex("oauth_authorization_codes_consent_key_idx").on(t.consentKey),
    index("oauth_authorization_codes_user_idx").on(t.userId),
    index("oauth_authorization_codes_expires_idx").on(t.expiresAt),
    index("oauth_authorization_codes_restaurant_idx").on(t.restaurantId),
  ]
);

// ─── Stripe webhook event log (idempotency) ───────────────────────
export const stripeEvents = pgTable(
  "stripe_events",
  {
    /** Connected account the event happened on; '' for our own (0077). */
    accountId: varchar("account_id", { length: 255 }).notNull().default(""),
    id: varchar("id", { length: 100 }).notNull(),
    type: varchar("type", { length: 100 }).notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    /** `event.created` from Stripe. */
    created: timestamp("created", { withTimezone: true }),
    /** Id of `event.data.object` (subscription, invoice, session, charge ...). */
    objectId: varchar("object_id", { length: 255 }),
    /** processing | processed | ignored | waiting | failed */
    status: varchar("status", { length: 16 }).notNull().default("processed"),
    error: text("error"),
    attempts: integer("attempts").notNull().default(1),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    /** The event as received; kept only while the event is `waiting` or `failed`. */
    payload: jsonb("payload"),
    /** The payment it waits (or waited) for, see lib/billing/stripe-events.ts. */
    waitingFor: varchar("waiting_for", { length: 255 }),
  },
  (t) => [
    primaryKey({ name: "stripe_events_pkey", columns: [t.accountId, t.id] }),
    index("stripe_events_waiting_idx")
      .on(t.accountId, t.waitingFor)
      .where(sql`${t.waitingFor} IS NOT NULL`),
    index("stripe_events_received_idx").on(t.receivedAt),
    index("stripe_events_status_idx").on(t.status).where(sql`${t.status} <> 'processed'`),
  ],
);

// Newest event applied per Stripe object, so late or repeated webhook
// deliveries cannot overwrite newer state (lib/billing/webhook.ts).
export const stripeObjects = pgTable(
  "stripe_objects",
  {
    /** Connected account the object belongs to; '' for our own (0077). */
    accountId: varchar("account_id", { length: 255 }).notNull().default(""),
    objectId: varchar("object_id", { length: 255 }).notNull(),
    kind: varchar("kind", { length: 32 }).notNull(),
    orgId: uuid("org_id").references(() => organisations.id, { onDelete: "cascade" }),
    lastEventCreated: timestamp("last_event_created", { withTimezone: true }).notNull(),
    lastEventType: varchar("last_event_type", { length: 100 }).notNull(),
    lastStatus: varchar("last_status", { length: 32 }),
    ended: boolean("ended").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "stripe_objects_pkey", columns: [t.accountId, t.objectId] }),
    index("stripe_objects_org_idx").on(t.orgId),
  ],
);

/** What Stripe has said about a payment so far, in whatever order. The row is
 *  the lock of the payment (lib/billing/stripe-payments.ts). */
export const stripePayments = pgTable(
  "stripe_payments",
  {
    /** Connected account; '' for our own. */
    accountId: varchar("account_id", { length: 255 }).notNull().default(""),
    paymentIntentId: varchar("payment_intent_id", { length: 255 }).notNull(),
    chargeId: varchar("charge_id", { length: 255 }),
    currency: varchar("currency", { length: 3 }),
    /** Charged, in cents. */
    amount: integer("amount"),
    /** The largest refunded total a charge event carried, in cents. */
    amountRefunded: integer("amount_refunded").notNull().default(0),
    /** By refund id, in cents. `over`: it failed or was cancelled. */
    refunds: jsonb("refunds").$type<Record<string, { amount: number; over: boolean }>>().notNull().default({}),
    /** By dispute id. `over`: it ended and no longer claims the payment. */
    disputes: jsonb("disputes").$type<Record<string, { reason: string; over: boolean }>>().notNull().default({}),
    /** What of the purchase was called back for all this, in its own unit (credits of a pack). */
    calledBack: integer("called_back").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: "stripe_payments_pkey", columns: [t.accountId, t.paymentIntentId] })],
);

// ─── Billing: usage, pack credits, mail dedupe ────────────────────

/** Usage counter per organisation and calendar month (Europe/Berlin).
 *  The row doubles as the lock that serialises quota consumption. */
export const billingPeriods = pgTable(
  "billing_periods",
  {
    orgId: uuid("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    /** First day of the month, YYYY-MM-DD. */
    period: date("period").notNull(),
    used: integer("used").notNull().default(0),
    packUsed: integer("pack_used").notNull().default(0),
    overage: integer("overage").notNull().default(0),
    notified80At: timestamp("notified_80_at", { withTimezone: true }),
    notified100At: timestamp("notified_100_at", { withTimezone: true }),
    notifiedGraceAt: timestamp("notified_grace_at", { withTimezone: true }),
    notifiedStoppedAt: timestamp("notified_stopped_at", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.period] })],
);

/** One row per counted reservation: which allowance paid for it. */
export const reservationUsage = pgTable(
  "reservation_usage",
  {
    reservationId: uuid("reservation_id")
      .primaryKey()
      .references(() => reservations.id, { onDelete: "cascade" }),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    period: date("period").notNull(),
    bucket: usageBucketEnum("bucket").notNull(),
    releasedAt: timestamp("released_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("reservation_usage_org_period_idx").on(t.orgId, t.period),
    index("reservation_usage_restaurant_idx").on(t.restaurantId),
  ],
);

/** Pack-credit ledger; `organisations.pack_credits` and `sms_credits` are its running balances. */
export const creditLedger = pgTable(
  "credit_ledger",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    /** What the credit buys: an online reservation or a text message. */
    unit: varchar("unit", { length: 12 }).$type<"reservation" | "sms">().notNull().default("reservation"),
    /**
     * The order of the entries (0092). Drawn under the lock on the
     * organisation, so it is the order in which the balance changed; a clock
     * can stand still or go back.
     */
    seq: bigserial("seq", { mode: "number" }).notNull(),
    delta: integer("delta").notNull(),
    /** purchase | consume | release | refund | refund_failed | dispute | dispute_ended | admin */
    reason: varchar("reason", { length: 24 }).notNull(),
    reservationId: uuid("reservation_id").references(() => reservations.id, {
      onDelete: "set null",
    }),
    /** Checkout session id of a purchase. */
    stripeRef: varchar("stripe_ref", { length: 255 }),
    stripePaymentIntent: varchar("stripe_payment_intent", { length: 255 }),
    /** A text message: its row in guest_mail_outbox, and whose it was (0092, lib/sms/credits.ts). */
    messageId: bigint("message_id", { mode: "number" }),
    restaurantId: uuid("restaurant_id").references(() => restaurants.id, { onDelete: "set null" }),
    /** On the entry a text was paid with: whom it went to, when it was last tried, how it ended. */
    recipient: varchar("recipient", { length: 43 }),
    attemptedAt: timestamp("attempted_at", { withTimezone: true }),
    outcome: varchar("outcome", { length: 12 }).$type<"delivered" | "undelivered" | "unsent" | "unknown">(),
    balanceAfter: integer("balance_after").notNull(),
    /** Credits this refund or dispute should have taken and did not find yet. */
    missing: integer("missing").notNull().default(0),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("credit_ledger_stripe_ref_idx")
      .on(t.reason, t.stripeRef)
      .where(sql`${t.stripeRef} IS NOT NULL`),
    index("credit_ledger_org_idx").on(t.orgId, t.createdAt),
    index("credit_ledger_org_seq_idx").on(t.orgId, t.seq),
    index("credit_ledger_reservation_idx").on(t.reservationId),
    index("credit_ledger_created_by_idx").on(t.createdBy),
    // A credit is taken and given back once per text.
    uniqueIndex("credit_ledger_message_idx").on(t.messageId, t.reason).where(sql`${t.messageId} IS NOT NULL`),
    // The limits of a day.
    index("credit_ledger_restaurant_idx").on(t.restaurantId, t.attemptedAt).where(sql`${t.restaurantId} IS NOT NULL`),
    index("credit_ledger_recipient_idx").on(t.recipient).where(sql`${t.recipient} IS NOT NULL`),
    check("credit_ledger_unit", sql`${t.unit} IN ('reservation', 'sms')`),
    index("credit_ledger_payment_intent_idx")
      .on(t.stripePaymentIntent)
      .where(sql`${t.stripePaymentIntent} IS NOT NULL`),
  ],
);

/** Dedupe for billing mails: one row per mail that went out. */
export const billingNotifications = pgTable(
  "billing_notifications",
  {
    orgId: uuid("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    kind: varchar("kind", { length: 40 }).notNull(),
    dedupeKey: varchar("dedupe_key", { length: 80 }).notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.kind, t.dedupeKey] })],
);

/**
 * Billing status log (BU-016, migration 0073): one row per change of an
 * organisation's billing status or a restaurant's status, with the status
 * before and after, the moment it took effect and what caused it
 * (lib/billing/status-log.ts). No foreign keys on purpose: the history of a
 * deleted organisation stays countable. No names and no people, only ids.
 */
export const billingStatusLog = pgTable(
  "billing_status_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** "organisation" (organisations.billing_status) or "restaurant" (restaurants.status). */
    subject: varchar("subject", { length: 20 }).notNull(),
    orgId: uuid("org_id"),
    restaurantId: uuid("restaurant_id"),
    /** Null for the first row of an organisation or restaurant. */
    fromStatus: varchar("from_status", { length: 20 }),
    toStatus: varchar("to_status", { length: 20 }).notNull(),
    /** The paused reason of an organisation (trial_expired, payment_failed, ...). */
    reason: varchar("reason", { length: 32 }),
    /** signup | stripe | cron | platform_admin | customer | backfill */
    cause: varchar("cause", { length: 20 }).notNull(),
    /** When the change took effect. */
    changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("billing_status_log_org_idx").on(t.orgId, t.changedAt),
    index("billing_status_log_restaurant_idx").on(t.restaurantId, t.changedAt),
    index("billing_status_log_changed_idx").on(t.changedAt),
    check("billing_status_log_subject", sql`${t.subject} IN ('organisation', 'restaurant')`),
  ],
);

// ─── OAuth Grants (migration 0060) ────────────────────────────────
// One row per connected application: the site it was connected for, when,
// and when it was last used. Its tokens are the rows of `oauth_tokens` that
// point at it; a refresh replaces the token row and keeps the grant.
// See lib/oauth/grants.ts.

export const oauthGrants = pgTable(
  "oauth_grants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: varchar("client_id", { length: 50 }).notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    scope: varchar("scope", { length: 255 }),
    // Origin of the site (https://www.example.de). Empty for grants made
    // before the table existed.
    siteOrigin: text("site_origin"),
    // The address the connection was made for; connecting it again replaces
    // this grant. Empty for grants made before migration 0064.
    redirectUri: text("redirect_uri"),
    // The server the grant's tokens are for (RFC 8707); empty for the API (0066).
    resource: text("resource"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    /** disconnected | application | idle | replayed | replaced */
    revokedReason: varchar("revoked_reason", { length: 30 }),
  },
  (t) => [
    index("oauth_grants_restaurant_idx").on(t.restaurantId),
    index("oauth_grants_user_idx").on(t.userId),
  ]
);

// ─── OAuth Tokens ─────────────────────────────────────────────────

export const oauthTokens = pgTable(
  "oauth_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: varchar("client_id", { length: 50 }).notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: varchar("access_token", { length: 255 }).notNull(),
    refreshToken: varchar("refresh_token", { length: 255 }),
    scope: varchar("scope", { length: 255 }),
    // OAuth grants: the one restaurant the token is for. Staff-app sessions
    // leave it empty; their restaurant is that of the device.
    restaurantId: uuid("restaurant_id").references(() => restaurants.id, {
      onDelete: "cascade",
    }),
    deviceId: uuid("device_id").references(() => staffDevices.id, { onDelete: "cascade" }),
    // OAuth grants: the connection this token belongs to (oauth_grants).
    grantId: uuid("grant_id").references(() => oauthGrants.id, { onDelete: "cascade" }),
    // The server the token is for (RFC 8707); only that server accepts it (0066).
    resource: text("resource"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("oauth_tokens_access_token_idx").on(t.accessToken),
    uniqueIndex("oauth_tokens_refresh_token_idx").on(t.refreshToken),
    index("oauth_tokens_user_idx").on(t.userId),
    index("oauth_tokens_client_idx").on(t.clientId),
    index("oauth_tokens_device_idx").on(t.deviceId),
    index("oauth_tokens_restaurant_idx").on(t.restaurantId),
    index("oauth_tokens_grant_idx").on(t.grantId),
  ]
);

export const oauthTokensRelations = relations(oauthTokens, ({ one }) => ({
  user: one(users, {
    fields: [oauthTokens.userId],
    references: [users.id],
  }),
  client: one(oauthClients, {
    fields: [oauthTokens.clientId],
    references: [oauthClients.clientId],
  }),
}));

// ─── Staff Login Tokens (QR code login for staff app) ──────────────

export const staffLoginTokens = pgTable(
  "staff_login_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    token: varchar("token", { length: 64 }).notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // When set, this token re-authenticates an existing device row instead of
    // creating a new one — preserves the device identity (and any permissions
    // bound to it) across tablet re-pairings.
    deviceId: uuid("device_id").references(() => staffDevices.id, { onDelete: "cascade" }),
    // Permission set chosen at pairing; copied to the device on exchange.
    // null = no limit beyond the role of the person and the hard device limit.
    permissions: jsonb("permissions").$type<string[]>(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("staff_login_tokens_token_idx").on(t.token),
    index("staff_login_tokens_user_idx").on(t.userId),
    index("staff_login_tokens_restaurant_idx").on(t.restaurantId),
    index("staff_login_tokens_created_by_idx").on(t.createdBy),
    index("staff_login_tokens_device_idx").on(t.deviceId),
  ]
);

export const staffLoginTokensRelations = relations(staffLoginTokens, ({ one }) => ({
  user: one(users, {
    fields: [staffLoginTokens.userId],
    references: [users.id],
  }),
  restaurant: one(restaurants, {
    fields: [staffLoginTokens.restaurantId],
    references: [restaurants.id],
  }),
}));

// ─── Staff Devices (per-device identity for the staff app) ─────────

export const staffDevices = pgTable(
  "staff_devices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    fingerprint: varchar("fingerprint", { length: 128 }).notNull(),
    name: varchar("name", { length: 100 }).notNull().default(""),
    platform: varchar("platform", { length: 20 }).notNull().default(""),
    appVersion: varchar("app_version", { length: 20 }).notNull().default(""),
    model: varchar("model", { length: 100 }).notNull().default(""),
    // Per-device permission set (decision R8). The device holds the
    // permissions of the paired person, cut down to this list and to the hard
    // device limit in the catalogue. null = no extra limit.
    permissions: jsonb("permissions").$type<string[]>(),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedBy: uuid("locked_by").references(() => users.id, { onDelete: "set null" }),
    lockedReason: text("locked_reason"),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("staff_devices_user_fingerprint_idx").on(
      t.userId,
      t.restaurantId,
      t.fingerprint
    ),
    index("staff_devices_user_idx").on(t.userId),
    index("staff_devices_restaurant_idx").on(t.restaurantId),
    index("staff_devices_locked_by_idx").on(t.lockedBy),
  ]
);

export const staffDevicesRelations = relations(staffDevices, ({ one }) => ({
  user: one(users, {
    fields: [staffDevices.userId],
    references: [users.id],
  }),
  restaurant: one(restaurants, {
    fields: [staffDevices.restaurantId],
    references: [restaurants.id],
  }),
}));

// ─── Guest Accounts (cross-restaurant guest identity) ───────────────

export const guestAccounts = pgTable(
  "guest_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: varchar("email", { length: 255 }).notNull(),
    firstName: varchar("first_name", { length: 100 }).notNull(),
    lastName: varchar("last_name", { length: 100 }).notNull(),
    phone: varchar("phone", { length: 50 }).default(""),
    passwordHash: text("password_hash"),
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    locale: varchar("locale", { length: 8 }).default("de"),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("guest_accounts_email_idx").on(t.email),
  ]
);

export const guestAccountsRelations = relations(guestAccounts, ({ many }) => ({
  guests: many(guests),
  loyaltyCards: many(loyaltyCards),
  sessions: many(guestSessions),
}));

// Separate session table so we can revoke individual devices without
// nuking every guest-account login.
export const guestSessions = pgTable(
  "guest_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => guestAccounts.id, { onDelete: "cascade" }),
    token: varchar("token", { length: 128 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    userAgent: varchar("user_agent", { length: 255 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("guest_sessions_token_idx").on(t.token),
    index("guest_sessions_account_idx").on(t.accountId),
  ]
);

export const guestSessionsRelations = relations(guestSessions, ({ one }) => ({
  account: one(guestAccounts, {
    fields: [guestSessions.accountId],
    references: [guestAccounts.id],
  }),
}));

// One-shot tokens for magic-link login, email verification and password reset
// for guest accounts. `purpose` distinguishes them so a single mail-link
// handler can service all three.
export const guestAuthTokens = pgTable(
  "guest_auth_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => guestAccounts.id, { onDelete: "cascade" }),
    token: varchar("token", { length: 128 }).notNull(),
    purpose: varchar("purpose", { length: 32 }).notNull(), // magic | verify | reset
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("guest_auth_tokens_token_idx").on(t.token),
    index("guest_auth_tokens_account_idx").on(t.accountId),
  ]
);

// ─── Booking Events (public funnel tracking) ──────────────────────
//
// Anonymous interaction events from the public booking page so we can
// answer: which times do guests *try* to book, where do they drop off,
// what's the view → conversion rate. `sessionId` is a client-generated
// id stored in sessionStorage; we never store IPs here.

export const bookingEventTypeEnum = pgEnum("booking_event_type", [
  "view",
  "party_size_selected",
  "date_selected",
  "time_selected",
  "step_changed",
  "submit_started",
  "submit_succeeded",
  "submit_failed",
]);

export const bookingEvents = pgTable(
  "booking_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    sessionId: varchar("session_id", { length: 64 }).notNull(),
    event: bookingEventTypeEnum("event").notNull(),
    bookingDate: date("booking_date"),
    bookingTime: time("booking_time"),
    partySize: smallint("party_size"),
    step: varchar("step", { length: 32 }),
    meta: jsonb("meta").$type<Record<string, unknown>>(),
    referrer: text("referrer"),
    userAgent: varchar("user_agent", { length: 255 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("booking_events_restaurant_created_idx").on(
      t.restaurantId,
      t.createdAt,
    ),
    index("booking_events_restaurant_event_idx").on(t.restaurantId, t.event),
    index("booking_events_session_idx").on(t.sessionId),
  ],
);

export const bookingEventsRelations = relations(bookingEvents, ({ one }) => ({
  restaurant: one(restaurants, {
    fields: [bookingEvents.restaurantId],
    references: [restaurants.id],
  }),
}));

// ─── Loyalty Programs ───────────────────────────────────────────────

export const loyaltyPrograms = pgTable(
  "loyalty_programs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    slug: varchar("slug", { length: 8 }).notNull(),
    active: boolean("active").notNull().default(false),
    mode: loyaltyModeEnum("mode").notNull().default("stamp"),
    stampsRequired: smallint("stamps_required").notNull().default(10),
    pointsPerVisit: integer("points_per_visit").notNull().default(1),
    rewardTitle: varchar("reward_title", { length: 200 }).notNull().default(""),
    rewardDescription: text("reward_description"),
    terms: text("terms"),
    expiryMonths: smallint("expiry_months"),
    // Optional branding overrides - null means inherit from the restaurant
    primaryColor: varchar("primary_color", { length: 7 }),
    logoUrl: text("logo_url"),
    heroUrl: text("hero_url"),
    // Google Wallet class id (per-program, deterministic from slug)
    googleClassId: varchar("google_class_id", { length: 200 }),
    googleClassPublishedAt: timestamp("google_class_published_at", { withTimezone: true }),
    cardSequence: integer("card_sequence").notNull().default(0),
    // ── Fine-grained settings ───────────────────────────────────────
    earnMode: varchar("earn_mode", { length: 32 }).notNull().default("manual"),
    earnCooldownMinutes: smallint("earn_cooldown_minutes").notNull().default(30),
    minSpendCents: integer("min_spend_cents").notNull().default(0),
    // numeric(6,2) in the DB (0014); drizzle reads/writes it as a decimal string.
    pointsPerEuro: numeric("points_per_euro", { precision: 6, scale: 2 }),
    maxEarnPerDay: smallint("max_earn_per_day").notNull().default(1),
    welcomeBonus: smallint("welcome_bonus").notNull().default(0),
    birthdayBonus: smallint("birthday_bonus").notNull().default(0),
    rewardAutoRedeem: boolean("reward_auto_redeem").notNull().default(false),
    rewardResetsProgress: boolean("reward_resets_progress").notNull().default(true),
    rewardPointsCost: integer("reward_points_cost").notNull().default(0),
    signupPublic: boolean("signup_public").notNull().default(true),
    signupRequirePhone: boolean("signup_require_phone").notNull().default(false),
    signupRequireBirthday: boolean("signup_require_birthday").notNull().default(false),
    signupConsentText: text("signup_consent_text"),
    signupWelcomeMessage: text("signup_welcome_message"),
    inactivityMonths: smallint("inactivity_months"),
    remindBeforeExpiryDays: smallint("remind_before_expiry_days").notNull().default(14),
    notifyOnReward: boolean("notify_on_reward").notNull().default(true),
    notifyOnEarn: boolean("notify_on_earn").notNull().default(false),
    cardHeroMessage: varchar("card_hero_message", { length: 120 }),
    passTextColor: varchar("pass_text_color", { length: 7 }),
    passBackPhone: boolean("pass_back_phone").notNull().default(true),
    passBackWebsite: boolean("pass_back_website").notNull().default(true),
    passBackInstagram: boolean("pass_back_instagram").notNull().default(false),
    passExtraInfo: text("pass_extra_info"),
    // Custom unit names - e.g. "Stern"/"Sterne" instead of the default
    // "Punkt"/"Punkte" or "Stempel"/"Stempel". Nullable - fall back to mode defaults.
    unitNameSingular: varchar("unit_name_singular", { length: 40 }),
    unitNamePlural: varchar("unit_name_plural", { length: 40 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("loyalty_programs_restaurant_idx").on(t.restaurantId),
    uniqueIndex("loyalty_programs_slug_idx").on(t.slug),
  ]
);

export const loyaltyProgramsRelations = relations(loyaltyPrograms, ({ one, many }) => ({
  restaurant: one(restaurants, {
    fields: [loyaltyPrograms.restaurantId],
    references: [restaurants.id],
  }),
  cards: many(loyaltyCards),
}));

// ─── Loyalty Cards ──────────────────────────────────────────────────

export const loyaltyCards = pgTable(
  "loyalty_cards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    programId: uuid("program_id")
      .notNull()
      .references(() => loyaltyPrograms.id, { onDelete: "cascade" }),
    guestId: uuid("guest_id")
      .notNull()
      .references(() => guests.id, { onDelete: "cascade" }),
    accountId: uuid("account_id").references(() => guestAccounts.id, { onDelete: "set null" }),
    cardNumber: varchar("card_number", { length: 24 }).notNull(),
    qrToken: varchar("qr_token", { length: 64 }).notNull(),
    stampCount: smallint("stamp_count").notNull().default(0),
    pointsBalance: integer("points_balance").notNull().default(0),
    redeemedCount: smallint("redeemed_count").notNull().default(0),
    status: loyaltyCardStatusEnum("status").notNull().default("active"),
    appleSerialNumber: varchar("apple_serial_number", { length: 64 }),
    googleObjectId: varchar("google_object_id", { length: 200 }),
    adminNotes: text("admin_notes"),
    /** When the guest agreed to the card and the sentence agreed to (0069); NULL for older cards. */
    consentAt: timestamp("consent_at", { withTimezone: true }),
    consentText: text("consent_text"),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("loyalty_cards_qr_token_idx").on(t.qrToken),
    uniqueIndex("loyalty_cards_card_number_idx").on(t.cardNumber),
    uniqueIndex("loyalty_cards_program_guest_idx").on(t.programId, t.guestId),
    index("loyalty_cards_account_idx").on(t.accountId),
    index("loyalty_cards_program_idx").on(t.programId),
  ]
);

export const loyaltyCardsRelations = relations(loyaltyCards, ({ one, many }) => ({
  program: one(loyaltyPrograms, {
    fields: [loyaltyCards.programId],
    references: [loyaltyPrograms.id],
  }),
  guest: one(guests, {
    fields: [loyaltyCards.guestId],
    references: [guests.id],
  }),
  account: one(guestAccounts, {
    fields: [loyaltyCards.accountId],
    references: [guestAccounts.id],
  }),
  transactions: many(loyaltyTransactions),
}));

// ─── Apple PassKit device registrations ──────────────────────────────
// Apple Wallet calls /v1/devices/.../registrations/... after a user adds
// a pass; we persist the APNs push token here so we can notify the device
// when the card changes (stamp added, reward redeemed, etc.).

export const loyaltyAppleDeviceRegistrations = pgTable(
  "loyalty_apple_device_registrations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    cardId: uuid("card_id")
      .notNull()
      .references(() => loyaltyCards.id, { onDelete: "cascade" }),
    deviceLibraryIdentifier: varchar("device_library_identifier", { length: 200 }).notNull(),
    passTypeIdentifier: varchar("pass_type_identifier", { length: 200 }).notNull(),
    pushToken: varchar("push_token", { length: 200 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("apple_device_reg_unique_idx").on(
      t.deviceLibraryIdentifier,
      t.passTypeIdentifier,
      t.cardId,
    ),
    index("apple_device_reg_card_idx").on(t.cardId),
    index("apple_device_reg_device_idx").on(t.deviceLibraryIdentifier, t.passTypeIdentifier),
  ],
);

/**
 * Passes of deleted cards that still have to lose the guest's name (0099,
 * lib/loyalty/wallet-retire.ts). No guest, no card, no restaurant: only what
 * the wallet needs to find the pass, either at Google or on one phone with
 * Apple Wallet. A row goes when it is done, after 30 days in any case.
 */
export const walletPassesToEmpty = pgTable(
  "wallet_passes_to_empty",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    googleObjectId: varchar("google_object_id", { length: 200 }),
    appleSerial: varchar("apple_serial", { length: 64 }),
    appleToken: varchar("apple_token", { length: 64 }),
    appleDevice: varchar("apple_device", { length: 200 }),
    applePushToken: varchar("apple_push_token", { length: 200 }),
    /** When the phone last asked what changed. It fetches the pass next. */
    appleListedAt: timestamp("apple_listed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("wallet_passes_to_empty_google_idx").on(t.googleObjectId),
    index("wallet_passes_to_empty_serial_idx").on(t.appleSerial),
    index("wallet_passes_to_empty_device_idx").on(t.appleDevice),
  ],
);

// ─── Loyalty Transactions (phase-1 stub, used heavily in phase 2) ───

export const loyaltyTransactions = pgTable(
  "loyalty_transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    cardId: uuid("card_id")
      .notNull()
      .references(() => loyaltyCards.id, { onDelete: "cascade" }),
    reservationId: uuid("reservation_id").references(() => reservations.id, {
      onDelete: "set null",
    }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    type: loyaltyTxTypeEnum("type").notNull(),
    delta: integer("delta").notNull(),
    note: text("note"),
    // The reward a redemption was for; NULL for the programme's main reward
    // and for everything that is not a redemption.
    rewardId: uuid("reward_id").references(() => loyaltyRewards.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("loyalty_transactions_card_idx").on(t.cardId),
    index("loyalty_transactions_reservation_idx").on(t.reservationId),
    index("loyalty_transactions_user_idx").on(t.userId),
    index("loyalty_transactions_reward_idx").on(t.rewardId),
  ]
);

export const loyaltyTransactionsRelations = relations(loyaltyTransactions, ({ one }) => ({
  card: one(loyaltyCards, {
    fields: [loyaltyTransactions.cardId],
    references: [loyaltyCards.id],
  }),
  reservation: one(reservations, {
    fields: [loyaltyTransactions.reservationId],
    references: [reservations.id],
  }),
  user: one(users, {
    fields: [loyaltyTransactions.userId],
    references: [users.id],
  }),
}));

// ─── Loyalty Rewards (multiple tiers / coupons per program) ─────────

export const loyaltyRewards = pgTable(
  "loyalty_rewards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    programId: uuid("program_id")
      .notNull()
      .references(() => loyaltyPrograms.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 200 }).notNull(),
    description: text("description"),
    kind: loyaltyRewardKindEnum("kind").notNull().default("points_cost"),
    // stamp mode → stamp threshold. points mode → points cost. coupon → optional points cost.
    cost: integer("cost").notNull().default(0),
    couponCode: varchar("coupon_code", { length: 32 }),
    couponType: loyaltyCouponTypeEnum("coupon_type"),
    couponValue: integer("coupon_value").notNull().default(0),
    maxRedemptions: integer("max_redemptions"),
    maxPerCard: smallint("max_per_card").notNull().default(1),
    validFrom: timestamp("valid_from", { withTimezone: true }),
    validUntil: timestamp("valid_until", { withTimezone: true }),
    active: boolean("active").notNull().default(true),
    sortOrder: smallint("sort_order").notNull().default(0),
    imageUrl: text("image_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("loyalty_rewards_program_idx").on(t.programId),
    uniqueIndex("loyalty_rewards_program_coupon_idx")
      .on(t.programId, t.couponCode)
      .where(sql`${t.couponCode} IS NOT NULL`),
  ]
);

export const loyaltyRewardsRelations = relations(loyaltyRewards, ({ one }) => ({
  program: one(loyaltyPrograms, {
    fields: [loyaltyRewards.programId],
    references: [loyaltyPrograms.id],
  }),
}));

// ─── Documentation (editable by platform admins) ────────────────────
// Structured help content shown at /dokumentation. Two-level hierarchy:
// a category groups multiple articles. Articles store markdown-flavoured
// text rendered by a lightweight renderer (no HTML injection).

export const docCategories = pgTable(
  "doc_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: varchar("slug", { length: 80 }).notNull(),
    title: varchar("title", { length: 120 }).notNull(),
    description: text("description").default(""),
    // Lucide icon name, e.g. "Rocket", "BookOpen". Rendered by name lookup.
    icon: varchar("icon", { length: 40 }).default("BookOpen"),
    sortOrder: smallint("sort_order").notNull().default(0),
    published: boolean("published").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("doc_categories_slug_idx").on(t.slug),
    index("doc_categories_sort_idx").on(t.sortOrder),
  ]
);

export const docArticles = pgTable(
  "doc_articles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => docCategories.id, { onDelete: "cascade" }),
    slug: varchar("slug", { length: 120 }).notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    summary: text("summary").default(""),
    body: text("body").notNull().default(""),
    sortOrder: smallint("sort_order").notNull().default(0),
    published: boolean("published").notNull().default(true),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("doc_articles_slug_idx").on(t.slug),
    index("doc_articles_category_idx").on(t.categoryId),
    index("doc_articles_sort_idx").on(t.sortOrder),
    index("doc_articles_updated_by_idx").on(t.updatedBy),
  ]
);

export const docCategoriesRelations = relations(docCategories, ({ many }) => ({
  articles: many(docArticles),
}));

export const docArticlesRelations = relations(docArticles, ({ one }) => ({
  category: one(docCategories, {
    fields: [docArticles.categoryId],
    references: [docCategories.id],
  }),
  editor: one(users, {
    fields: [docArticles.updatedBy],
    references: [users.id],
  }),
}));

// ─── Events (Veranstaltungskalender) ────────────────────────────────
//
// Public-facing events shown on the booking page. Each event can:
// - accept signups (`signupEnabled`) with optional capacity / closing date
// - block tables (`blockEnabled` + `blockedTableIds` or `blockWholeHouse`)
//   so the slot logic treats them as occupied
// Both modes are independent — a Weinverkostung can do both.

export const eventSignupStatusEnum = pgEnum("event_signup_status", [
  "pending",
  "confirmed",
  "cancelled",
]);

export const events = pgTable(
  "events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 200 }).notNull(),
    slug: varchar("slug", { length: 120 }).notNull(),
    description: text("description").default(""),
    imageUrl: text("image_url"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    published: boolean("published").notNull().default(false),
    // Signup mode
    signupEnabled: boolean("signup_enabled").notNull().default(false),
    signupCapacity: smallint("signup_capacity"),
    signupClosesAt: timestamp("signup_closes_at", { withTimezone: true }),
    signupPriceCents: integer("signup_price_cents"),
    /** "online": paid with the sign-up (0088, lib/tickets). */
    paymentMode: varchar("payment_mode", { length: 8 }).$type<PaymentMode>().notNull().default("on_site"),
    /** Until so many hours before the start a guest who cancels gets the money back. */
    refundHours: smallint("refund_hours").notNull().default(48),
    /** Called off: not on the booking page any more, everybody who paid gets it back. */
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    /** The start changed: who paid before gets everything back until the new one. */
    movedAt: timestamp("moved_at", { withTimezone: true }),
    // Block mode
    blockEnabled: boolean("block_enabled").notNull().default(false),
    blockWholeHouse: boolean("block_whole_house").notNull().default(false),
    blockedTableIds: jsonb("blocked_table_ids").$type<string[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("events_restaurant_starts_idx").on(t.restaurantId, t.startsAt),
    uniqueIndex("events_restaurant_slug_idx").on(t.restaurantId, t.slug),
    index("events_published_idx").on(t.restaurantId, t.published),
    check("events_payment", sql`${t.paymentMode} IN ('on_site', 'online') AND ${t.refundHours} BETWEEN 0 AND 2160`),
  ],
);

export const eventsRelations = relations(events, ({ one, many }) => ({
  restaurant: one(restaurants, {
    fields: [events.restaurantId],
    references: [restaurants.id],
  }),
  signups: many(eventSignups),
}));

export const eventSignups = pgTable(
  "event_signups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    guestAccountId: uuid("guest_account_id").references(() => guestAccounts.id, {
      onDelete: "set null",
    }),
    firstName: varchar("first_name", { length: 100 }).notNull(),
    lastName: varchar("last_name", { length: 100 }).notNull(),
    email: varchar("email", { length: 255 }).notNull(),
    phone: varchar("phone", { length: 50 }).default(""),
    partySize: smallint("party_size").notNull().default(1),
    notes: text("notes"),
    status: eventSignupStatusEnum("status").notNull().default("confirmed"),
    /** "payment": a pending one whose guest is still paying (0088). */
    waitingFor: varchar("waiting_for", { length: 16 }).$type<"payment">(),
    /** The party is there: the code was read, or somebody ticked it off. */
    arrivedAt: timestamp("arrived_at", { withTimezone: true }),
    // The language the guest signed up in ("de" | "en"), sent by the form. NULL
    // (staff entered it, or an older row): the restaurant's booking language.
    lang: varchar("lang", { length: 5 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("event_signups_event_idx").on(t.eventId),
    index("event_signups_email_idx").on(t.eventId, t.email),
    index("event_signups_guest_account_idx").on(t.guestAccountId),
  ],
);

export const eventSignupsRelations = relations(eventSignups, ({ one }) => ({
  event: one(events, {
    fields: [eventSignups.eventId],
    references: [events.id],
  }),
  account: one(guestAccounts, {
    fields: [eventSignups.guestAccountId],
    references: [guestAccounts.id],
  }),
}));

// ─── Resources / Activities (Billard, Dart, ...) ────────────────────
//
// Standalone bookable items independent from table reservations.
// A guest can book a resource alone, or alongside a regular table reservation.

export const resourcePriceModeEnum = pgEnum("resource_price_mode", [
  "free",
  "per_hour",
  "per_booking",
  "per_person",
]);

export const resourceBookingStatusEnum = pgEnum("resource_booking_status", [
  "pending",
  "confirmed",
  "cancelled",
  "completed",
  "no_show",
]);

export const resourceCategories = pgTable(
  "resource_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 120 }).notNull(),
    slug: varchar("slug", { length: 80 }).notNull(),
    description: text("description").default(""),
    icon: varchar("icon", { length: 40 }).default("Gamepad2"),
    sortOrder: smallint("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("resource_categories_restaurant_slug_idx").on(t.restaurantId, t.slug),
    index("resource_categories_restaurant_idx").on(t.restaurantId),
  ],
);

export const resources = pgTable(
  "resources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id").references(() => resourceCategories.id, {
      onDelete: "set null",
    }),
    name: varchar("name", { length: 120 }).notNull(),
    description: text("description").default(""),
    imageUrl: text("image_url"),
    quantity: smallint("quantity").notNull().default(1),
    maxPartySize: smallint("max_party_size").notNull().default(4),
    minDurationMinutes: smallint("min_duration_minutes").notNull().default(60),
    maxDurationMinutes: smallint("max_duration_minutes").notNull().default(180),
    slotIntervalMinutes: smallint("slot_interval_minutes").notNull().default(30),
    minAdvanceHours: smallint("min_advance_hours").notNull().default(0),
    maxAdvanceDays: smallint("max_advance_days").notNull().default(60),
    bufferMinutes: smallint("buffer_minutes").notNull().default(0),
    priceMode: resourcePriceModeEnum("price_mode").notNull().default("free"),
    priceCents: integer("price_cents").notNull().default(0),
    taxRate: smallint("tax_rate").notNull().default(19),
    cancellationHours: smallint("cancellation_hours").notNull().default(24),
    /** "online": paid with the booking, or after the yes to a request (0088, lib/tickets). */
    paymentMode: varchar("payment_mode", { length: 8 }).$type<PaymentMode>().notNull().default("on_site"),
    /** How long a guest has to pay once a request was accepted. */
    payWithinHours: smallint("pay_within_hours").notNull().default(24),
    confirmationMode: confirmationModeEnum("confirmation_mode").notNull().default("instant"),
    isOnlineBookable: boolean("is_online_bookable").notNull().default(true),
    isActive: boolean("is_active").notNull().default(true),
    useRestaurantHours: boolean("use_restaurant_hours").notNull().default(true),
    sortOrder: smallint("sort_order").notNull().default(0),
    // Floor plan positioning (null = not placed on floor plan), mirrors `tables`.
    posX: smallint("pos_x"),
    posY: smallint("pos_y"),
    rotation: smallint("rotation").notNull().default(0),
    floorShape: tableShapeEnum("floor_shape").notNull().default("rect"),
    // Custom floor plan dimensions (% of canvas, null = sensible default)
    floorWidth: smallint("floor_width"),
    floorHeight: smallint("floor_height"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("resources_restaurant_idx").on(t.restaurantId),
    index("resources_category_idx").on(t.categoryId),
    check("resources_payment", sql`${t.paymentMode} IN ('on_site', 'online') AND ${t.payWithinHours} BETWEEN 1 AND 336`),
  ],
);

export const resourceOpeningHours = pgTable(
  "resource_opening_hours",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    dayOfWeek: smallint("day_of_week").notNull(), // 0=Mon..6=Sun
    startTime: time("start_time").notNull(),
    endTime: varchar("end_time", { length: 5 }).notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("resource_opening_hours_resource_day_idx").on(t.resourceId, t.dayOfWeek),
  ],
);

export const resourceBlocks = pgTable(
  "resource_blocks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    reason: varchar("reason", { length: 200 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("resource_blocks_resource_starts_idx").on(t.resourceId, t.startsAt),
  ],
);

export const resourceBookings = pgTable(
  "resource_bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    guestId: uuid("guest_id")
      .notNull()
      .references(() => guests.id, { onDelete: "cascade" }),
    linkedReservationId: uuid("linked_reservation_id").references(
      () => reservations.id,
      { onDelete: "set null" },
    ),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    partySize: smallint("party_size").notNull().default(1),
    status: resourceBookingStatusEnum("status").notNull().default("pending"),
    /** "payment": a pending one whose guest has to pay (0088). Else it waits for the restaurant. */
    waitingFor: varchar("waiting_for", { length: 16 }).$type<"payment">(),
    priceCents: integer("price_cents").notNull().default(0),
    notes: text("notes"),
    source: bookingSourceEnum("source").notNull().default("online"),
    // The language the guest booked in ("de" | "en"), sent by the form. NULL
    // (staff entered it, or an older row): the restaurant's booking language.
    lang: varchar("lang", { length: 5 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("resource_bookings_restaurant_starts_idx").on(t.restaurantId, t.startsAt),
    index("resource_bookings_resource_starts_idx").on(t.resourceId, t.startsAt),
    index("resource_bookings_guest_idx").on(t.guestId),
    index("resource_bookings_status_idx").on(t.status),
    index("resource_bookings_linked_reservation_idx").on(t.linkedReservationId),
  ],
);

export const resourceBookingManageTokens = pgTable(
  "resource_booking_manage_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => resourceBookings.id, { onDelete: "cascade" }),
    token: varchar("token", { length: 255 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("resource_booking_manage_tokens_token_idx").on(t.token),
    index("resource_booking_manage_tokens_booking_idx").on(t.bookingId),
  ],
);

export const resourceCategoriesRelations = relations(resourceCategories, ({ one, many }) => ({
  restaurant: one(restaurants, {
    fields: [resourceCategories.restaurantId],
    references: [restaurants.id],
  }),
  resources: many(resources),
}));

export const resourcesRelations = relations(resources, ({ one, many }) => ({
  restaurant: one(restaurants, {
    fields: [resources.restaurantId],
    references: [restaurants.id],
  }),
  category: one(resourceCategories, {
    fields: [resources.categoryId],
    references: [resourceCategories.id],
  }),
  openingHours: many(resourceOpeningHours),
  blocks: many(resourceBlocks),
  bookings: many(resourceBookings),
}));

export const resourceBookingsRelations = relations(resourceBookings, ({ one }) => ({
  restaurant: one(restaurants, {
    fields: [resourceBookings.restaurantId],
    references: [restaurants.id],
  }),
  resource: one(resources, {
    fields: [resourceBookings.resourceId],
    references: [resources.id],
  }),
  guest: one(guests, {
    fields: [resourceBookings.guestId],
    references: [guests.id],
  }),
  linkedReservation: one(reservations, {
    fields: [resourceBookings.linkedReservationId],
    references: [reservations.id],
  }),
}));

// ─── Audit log, realtime events (lib/events, migration 0046) ────────
// Written by recordEvent() for every change staff, a guest or the system
// makes. Append-only; no foreign keys, so an entry outlives what it names.

export const auditLog = pgTable(
  "audit_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    restaurantId: uuid("restaurant_id"),
    organisationId: uuid("organisation_id"),
    /** Filter group, see lib/events/catalogue.ts. */
    area: varchar("area", { length: 32 }).notNull(),
    action: varchar("action", { length: 64 }).notNull(),
    /** user | device | api_key | oauth | guest | system | unknown */
    actorKind: varchar("actor_kind", { length: 16 }).notNull(),
    actorId: varchar("actor_id", { length: 64 }),
    /** The person behind the actor, when there is one. */
    actorUserId: uuid("actor_user_id"),
    /** Display name, frozen at write time. */
    actorName: varchar("actor_name", { length: 200 }).notNull(),
    /** membership | organisation | impersonation | support | platform | api_key */
    actorVia: varchar("actor_via", { length: 16 }),
    entityType: varchar("entity_type", { length: 32 }),
    entityId: varchar("entity_id", { length: 64 }),
    entityLabel: varchar("entity_label", { length: 200 }),
    summary: text("summary").notNull(),
    changes: jsonb("changes").$type<{ field: string; from: unknown; to: unknown }[]>(),
    meta: jsonb("meta").$type<Record<string, unknown>>(),
  },
  (t) => [
    index("audit_log_restaurant_time_idx").on(t.restaurantId, t.createdAt.desc(), t.id.desc()),
    index("audit_log_restaurant_area_time_idx").on(
      t.restaurantId,
      t.area,
      t.createdAt.desc(),
      t.id.desc(),
    ),
    index("audit_log_organisation_time_idx").on(t.organisationId, t.createdAt.desc(), t.id.desc()),
    index("audit_log_time_idx").on(t.createdAt.desc(), t.id.desc()),
    index("audit_log_actor_user_time_idx").on(t.actorUserId, t.createdAt.desc(), t.id.desc()),
    index("audit_log_entity_idx").on(t.entityType, t.entityId),
    index("audit_log_area_time_idx").on(t.area, t.createdAt),
  ],
);

// The cron jobs as our monitoring sees them (lib/cron.ts, migration 0078).

export const cronHeartbeats = pgTable("cron_heartbeats", {
  job: varchar("job", { length: 32 }).primaryKey(),
  startedAt: timestamp("started_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  /** ok | failed */
  outcome: varchar("outcome", { length: 8 }),
  /** The end of the last run that went well. */
  okAt: timestamp("ok_at", { withTimezone: true }).notNull().defaultNow(),
});

export const realtimeEvents = pgTable(
  "realtime_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    topic: varchar("topic", { length: 32 }).notNull(),
    action: varchar("action", { length: 64 }).notNull(),
    entityId: varchar("entity_id", { length: 64 }),
    /** Date of the reservation an event is about, for the day-plan filter. */
    entityDate: varchar("entity_date", { length: 10 }),
    /** Permission a subscriber needs to receive the event. */
    permission: varchar("permission", { length: 64 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("realtime_events_restaurant_idx").on(t.restaurantId, t.id),
    index("realtime_events_created_idx").on(t.createdAt),
  ],
);

// ─── Push notifications for the staff app (migration 0047) ──────────

export const staffPushTokens = pgTable(
  "staff_push_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => staffDevices.id, { onDelete: "cascade" }),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    platform: varchar("platform", { length: 16 }).notNull().default("android"),
    appVersion: varchar("app_version", { length: 20 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    lastSentAt: timestamp("last_sent_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("staff_push_tokens_device_idx").on(t.deviceId),
    uniqueIndex("staff_push_tokens_token_idx").on(t.token),
    index("staff_push_tokens_restaurant_idx").on(t.restaurantId),
  ],
);

export const staffPushPreferences = pgTable("staff_push_preferences", {
  deviceId: uuid("device_id")
    .primaryKey()
    .references(() => staffDevices.id, { onDelete: "cascade" }),
  newReservation: boolean("new_reservation").notNull().default(true),
  cancellation: boolean("cancellation").notNull().default(true),
  guestArrival: boolean("guest_arrival").notNull().default(true),
  quietOutsideHours: boolean("quiet_outside_hours").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const pushOutbox = pgTable(
  "push_outbox",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    /** reservation.created | reservation.cancelled | reservation.arrived */
    kind: varchar("kind", { length: 32 }).notNull(),
    reservationId: uuid("reservation_id"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    /** The device that caused the event; it is not notified. */
    originDeviceId: uuid("origin_device_id"),
    /** pending | done | failed | expired */
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (t) => [
    index("push_outbox_pending_idx").on(t.nextAttemptAt).where(sql`${t.status} = 'pending'`),
    index("push_outbox_restaurant_idx").on(t.restaurantId),
    index("push_outbox_created_idx").on(t.createdAt),
  ],
);

export const pushDeliveries = pgTable(
  "push_deliveries",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    outboxId: bigint("outbox_id", { mode: "number" })
      .notNull()
      .references(() => pushOutbox.id, { onDelete: "cascade" }),
    deviceId: uuid("device_id").notNull(),
    /** fcm | fake */
    transport: varchar("transport", { length: 16 }).notNull(),
    /** pending | sent | failed | invalid_token | skipped */
    status: varchar("status", { length: 24 }).notNull(),
    reason: varchar("reason", { length: 64 }),
    title: varchar("title", { length: 200 }),
    body: text("body"),
    data: jsonb("data").$type<Record<string, string>>(),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("push_deliveries_outbox_device_idx").on(t.outboxId, t.deviceId),
    index("push_deliveries_device_idx").on(t.deviceId),
  ],
);

// ─── Loyalty idempotency keys (migration 0048) ────────────────────
// One row per (card, key) of a balance write. Claimed before the write and
// filled with the answer afterwards; see lib/loyalty/idempotency.ts.

export const loyaltyIdempotencyKeys = pgTable(
  "loyalty_idempotency_keys",
  {
    cardId: uuid("card_id")
      .notNull()
      .references(() => loyaltyCards.id, { onDelete: "cascade" }),
    key: varchar("key", { length: 255 }).notNull(),
    response: jsonb("response").$type<unknown>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ name: "loyalty_idempotency_keys_pk", columns: [t.cardId, t.key] }),
    index("loyalty_idempotency_keys_created_idx").on(t.createdAt),
  ],
);

// ─── Rate limit counters (migration 0049) ─────────────────────────
// One row per limiter key with the count of its current window; see
// rateLimitDb in lib/rate-limit.ts. The table is UNLOGGED in the database.

export const rateLimits = pgTable(
  "rate_limits",
  {
    key: varchar("key", { length: 255 }).primaryKey(),
    count: integer("count").notNull().default(0),
    resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("rate_limits_reset_idx").on(t.resetAt)],
);

// ─── Old slugs and closed days (migration 0050) ───────────────────
// A slug a restaurant used to have. Guest pages under it redirect to the
// current slug until `expiresAt`; until then nobody else can take it.
// See lib/slug-redirects.ts.

export const restaurantSlugRedirects = pgTable(
  "restaurant_slug_redirects",
  {
    oldSlug: varchar("old_slug", { length: 255 }).primaryKey(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("restaurant_slug_redirects_restaurant_idx").on(t.restaurantId)],
);

// Days whose opening differs from the week, from `startDate` to `endDate`,
// both included: closed (public holiday, company holiday), or open at the
// times in `hours`. See lib/opening-hours.ts.

export const restaurantClosures = pgTable(
  "restaurant_closures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    /** The opening times of these days; NULL: closed (0080). */
    hours: jsonb("hours").$type<SpecialHours[]>(),
    note: varchar("note", { length: 200 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("restaurant_closures_restaurant_idx").on(t.restaurantId, t.endDate),
    check("restaurant_closures_range", sql`${t.endDate} >= ${t.startDate}`),
  ],
);

// ─── Notifications to the restaurant by e-mail ────────────────────
//
// What a restaurant is told by mail when a guest books, cancels or signs up
// online (lib/events/mail). No settings row means the defaults.

export type NewReservationMailMode = "each" | "daily" | "off";

export const restaurantNotificationSettings = pgTable(
  "restaurant_notification_settings",
  {
    restaurantId: uuid("restaurant_id")
      .primaryKey()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    /** Up to three addresses. Empty: the restaurant's address, else its owners. */
    recipients: jsonb("recipients").$type<string[]>().notNull().default([]),
    /** A request that needs confirming. */
    newRequest: boolean("new_request").notNull().default(true),
    /** each | daily (one summary in the morning) | off */
    newReservation: varchar("new_reservation", { length: 8 })
      .$type<NewReservationMailMode>()
      .notNull()
      .default("each"),
    /** A guest cancelled or changed through the link in their mail. */
    guestCancellation: boolean("guest_cancellation").notNull().default(true),
    eventSignup: boolean("event_signup").notNull().default(true),
    activityBooking: boolean("activity_booking").notNull().default(true),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      "restaurant_notification_settings_new_reservation_check",
      sql`${t.newReservation} IN ('each', 'daily', 'off')`,
    ),
  ],
);

// One row per mail to a restaurant that is due. Written by the event
// pipeline in the transaction of the guest's action, sent after commit
// (lib/events/mail/drain.ts). The unique key makes each mail go out once.

export const restaurantMailOutbox = pgTable(
  "restaurant_mail_outbox",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    /** See RestaurantMailKind in lib/events/mail/kinds.ts. */
    kind: varchar("kind", { length: 40 }).notNull(),
    /** The reservation, sign-up or activity booking; null for the summary. */
    entityId: uuid("entity_id"),
    dedupeKey: varchar("dedupe_key", { length: 160 }).notNull(),
    /** Ids and dates only; names and contact data are read when the mail is sent. */
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    /** pending | sent | skipped | failed | expired */
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    /** Why nothing was sent: setting, locked, no_recipient, outdated, gone, empty */
    reason: varchar("reason", { length: 64 }),
    recipientCount: smallint("recipient_count"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("restaurant_mail_outbox_dedupe_idx").on(t.restaurantId, t.dedupeKey),
    index("restaurant_mail_outbox_pending_idx").on(t.nextAttemptAt).where(sql`${t.status} = 'pending'`),
    index("restaurant_mail_outbox_created_idx").on(t.createdAt),
  ],
);

// One row per mail to a guest that is due (lib/events/mail/guest-drain.ts).
// The same design as the outbox above, in a table of its own: the mails of a
// guest account belong to no restaurant, and an older server process that
// still drains the table above would settle a kind it does not know.

export const guestMailOutbox = pgTable(
  "guest_mail_outbox",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    /** Null for the mails about a guest account. */
    restaurantId: uuid("restaurant_id").references(() => restaurants.id, { onDelete: "cascade" }),
    /** See GUEST_MAIL_KINDS in lib/events/mail/guest-kinds.ts. */
    kind: varchar("kind", { length: 40 }).notNull(),
    /** A text (0087, lib/sms) is a row of its own next to the mail. */
    channel: varchar("channel", { length: 8 }).$type<"mail" | "sms">().notNull().default("mail"),
    /** Reservation, sign-up, activity booking, card or account; null when it is deleted already. */
    entityId: uuid("entity_id"),
    /** The visit the mail is about, "2026-12-24T19:00"; once sent, the one it named. */
    about: varchar("about", { length: 20 }),
    dedupeKey: varchar("dedupe_key", { length: 200 }).notNull(),
    /** Facts of something that is deleted, and small flags. Emptied when the row is settled. */
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    /** pending | sent | skipped | failed | expired */
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    /** skipped: outdated, told, gone, no_address, locked. failed: refused. pending: away (no mail server), broken (could not be built) */
    reason: varchar("reason", { length: 32 }),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    /** A worker has the row until then; runs out by itself after a crash. */
    claimedUntil: timestamp("claimed_until", { withTimezone: true }),
    /** From here on the mail is of no use and is given up. */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /** The mail server's answer without any address in it. */
    lastError: text("last_error"),
    /** Texts: the provider's id and its final word; unknown: none came in three days. */
    providerId: varchar("provider_id", { length: 64 }),
    delivery: varchar("delivery", { length: 12 }).$type<"delivered" | "undelivered" | "unknown">(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("guest_mail_outbox_dedupe_idx").on(t.dedupeKey),
    index("guest_mail_outbox_pending_idx").on(t.nextAttemptAt).where(sql`${t.status} = 'pending'`),
    index("guest_mail_outbox_entity_idx").on(t.entityId, t.id),
    index("guest_mail_outbox_restaurant_idx").on(t.restaurantId),
    index("guest_mail_outbox_created_idx").on(t.createdAt),
  ],
);

// ─── Import from another system (lib/import/job.ts) ─────────────────

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

export const dataImports = pgTable(
  "data_imports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    /** guests | reservations */
    kind: varchar("kind", { length: 16 }).notNull(),
    /** uploaded | running | done | failed | undoing | undone */
    status: varchar("status", { length: 16 }).notNull().default("uploaded"),
    /** The uploaded file; null as soon as the import is through. */
    file: bytea("file"),
    fileName: varchar("file_name", { length: 200 }).notNull(),
    /** What each column means (lib/import/columns.ts). */
    mapping: jsonb("mapping").$type<(string | null)[]>().notNull().default([]),
    /** How 03/04/2027 is meant, chosen in the check: dmy | mdy. Null: the file says it, or day first. */
    dateOrder: varchar("date_order", { length: 3 }).$type<"dmy" | "mdy">(),
    total: integer("total").notNull().default(0),
    done: integer("done").notNull().default(0),
    /** What was done, in numbers. */
    result: jsonb("result").$type<Record<string, number>>().notNull().default({}),
    /** The process that works on it writes this; an old one means it died. */
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("data_imports_restaurant_idx").on(t.restaurantId, t.createdAt),
    uniqueIndex("data_imports_running_idx").on(t.restaurantId).where(sql`${t.status} IN ('running', 'undoing')`),
  ],
);

/** What an import did, for undoing it. No guest data: ids, field names, hashes. */
export const dataImportChanges = pgTable(
  "data_import_changes",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    importId: uuid("import_id")
      .notNull()
      .references(() => dataImports.id, { onDelete: "cascade" }),
    /** guest | filled | reservation */
    kind: varchar("kind", { length: 16 }).notNull(),
    entityId: uuid("entity_id").notNull(),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [index("data_import_changes_import_idx").on(t.importId, t.id)],
);

// ─── What guests do themselves (migration 0084) ────────────────────

/** A change the guest asked for while no table was free (lib/guest-change). */
export const reservationChangeRequests = pgTable(
  "reservation_change_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    reservationId: uuid("reservation_id")
      .notNull()
      .references(() => reservations.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    time: time("time").notNull(),
    partySize: smallint("party_size").notNull(),
    /** open | accepted | declined | withdrawn | outdated */
    status: varchar("status", { length: 12 })
      .$type<"open" | "accepted" | "declined" | "withdrawn" | "outdated">()
      .notNull()
      .default("open"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("reservation_change_requests_open_idx").on(t.reservationId).where(sql`${t.status} = 'open'`),
    index("reservation_change_requests_restaurant_idx").on(t.restaurantId, t.status),
  ],
);

/** Somebody who takes a table on a full day if one becomes free (lib/waitlist). */
export const waitlistEntries = pgTable(
  "waitlist_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    /** The earliest and the latest start the guest would take. */
    timeFrom: time("time_from").notNull(),
    timeTo: time("time_to").notNull(),
    partySize: smallint("party_size").notNull(),
    firstName: varchar("first_name", { length: 100 }).notNull(),
    lastName: varchar("last_name", { length: 100 }).notNull(),
    email: varchar("email", { length: 255 }).notNull(),
    phone: varchar("phone", { length: 50 }).notNull().default(""),
    lang: varchar("lang", { length: 5 }),
    /** Kept for the reservation it may become (0087). */
    reviewNotice: varchar("review_notice", { length: 16 }),
    /** waiting | offered | booked */
    status: varchar("status", { length: 12 }).$type<"waiting" | "offered" | "booked">().notNull().default("waiting"),
    /** The offer, or the reservation it became. */
    reservationId: uuid("reservation_id").references(() => reservations.id, { onDelete: "set null" }),
    /** The start a table is free at, since the restaurant was told. */
    fitsAt: time("fits_at"),
    lastOfferEndedAt: timestamp("last_offer_ended_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("waitlist_entries_active_idx").on(t.restaurantId, t.date, t.email).where(sql`${t.status} <> 'booked'`),
    index("waitlist_entries_date_idx").on(t.date),
    index("waitlist_entries_reservation_idx").on(t.reservationId),
  ],
);

// ─── What restaurants write themselves (migration 0087) ────────────

/** The restaurant's own text in a mail to its guests (lib/events/mail/guest-texts). */
export const guestMailTexts = pgTable(
  "guest_mail_texts",
  {
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    mail: varchar("mail", { length: 16 }).$type<"confirmation" | "reminder" | "cancellation" | "review">().notNull(),
    lang: varchar("lang", { length: 2 }).$type<"de" | "en">().notNull(),
    /** Above and below the facts of the mail. */
    above: text("above").notNull().default(""),
    below: text("below").notNull().default(""),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "guest_mail_texts_pk", columns: [t.restaurantId, t.mail, t.lang] }),
    check("guest_mail_texts_mail", sql`${t.mail} IN ('confirmation', 'reminder', 'cancellation', 'review')`),
    check("guest_mail_texts_lang", sql`${t.lang} IN ('de', 'en')`),
  ],
);

/** The mail after a visit that asks for a review (lib/reviews). No row: off. */
export const reviewMailSettings = pgTable(
  "review_mail_settings",
  {
    restaurantId: uuid("restaurant_id")
      .primaryKey()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(false),
    url: varchar("url", { length: 500 }).notNull().default(""),
    sendAt: varchar("send_at", { length: 12 }).$type<"same_day" | "next_day" | "two_days">().notNull().default("next_day"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("review_mail_settings_send_at", sql`${t.sendAt} IN ('same_day', 'next_day', 'two_days')`)],
);

/** Which messages also go out as a text (lib/sms). No row: none. */
export const smsSettings = pgTable("sms_settings", {
  restaurantId: uuid("restaurant_id")
    .primaryKey()
    .references(() => restaurants.id, { onDelete: "cascade" }),
  confirmation: boolean("confirmation").notNull().default(false),
  reminder: boolean("reminder").notNull().default(false),
  changes: boolean("changes").notNull().default(false),
  /** What the phone shows; empty: made of the restaurant's name. */
  sender: varchar("sender", { length: 11 }).notNull().default(""),
  fromNumber: boolean("from_number").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── Payments by guests (0079, lib/payments) ────────────────────────

/** The Stripe account of an organisation that its guests pay to. */
export const paymentAccounts = pgTable(
  "payment_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").references(() => organisations.id, { onDelete: "set null" }),
    /** Empty until Stripe has answered the first request. */
    stripeAccountId: varchar("stripe_account_id", { length: 255 }),
    livemode: boolean("livemode").notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 64 }).notNull(),
    chargesEnabled: boolean("charges_enabled").notNull().default(false),
    /** Stripe's capability: active | pending | inactive */
    cardPayments: varchar("card_payments", { length: 16 }).notNull().default("inactive"),
    payoutsEnabled: boolean("payouts_enabled").notNull().default(false),
    detailsSubmitted: boolean("details_submitted").notNull().default(false),
    disabledReason: varchar("disabled_reason", { length: 64 }),
    /** What Stripe wants to know now, in its own words. */
    requirements: jsonb("requirements").$type<string[]>().notNull().default([]),
    /** Where payouts go: "DE•• 4321". */
    payoutTo: varchar("payout_to", { length: 40 }),
    /** Hosts Apple Pay and Google Pay are registered for. */
    domains: jsonb("domains").$type<string[]>().notNull().default([]),
    /** When its payouts were read (lib/payments/payouts.ts). */
    payoutsSyncedAt: timestamp("payouts_synced_at", { withTimezone: true }),
    /** When the state above was read from Stripe or came with an event. */
    syncedAt: timestamp("synced_at", { withTimezone: true }),
    /** Stripe did not answer for this account: the worker leaves it alone until then, longer each time. */
    awayUntil: timestamp("away_until", { withTimezone: true }),
    awayCount: smallint("away_count").notNull().default(0),
    disconnectedAt: timestamp("disconnected_at", { withTimezone: true }),
    /** Our access was taken away at Stripe and the owner started another one: this one only keeps its payments. */
    replacedAt: timestamp("replaced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("payment_accounts_org_idx").on(t.orgId, t.livemode).where(sql`${t.replacedAt} IS NULL`),
    uniqueIndex("payment_accounts_stripe_idx").on(t.stripeAccountId),
  ],
);

export type GuestPaymentStatus = "open" | "secured" | "paid" | "expired" | "cancelled" | "released" | "skipped";

/** One thing a guest pays or gives a card for. Changed under a lock on its row (lib/payments/settle.ts). */
export const guestPayments = pgTable(
  "guest_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id").references(() => restaurants.id, { onDelete: "set null" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => paymentAccounts.id, { onDelete: "restrict" }),
    kind: varchar("kind", { length: 16 }).$type<PaymentKind>().notNull(),
    /** What it is for: a reservation, an event sign-up or an activity booking (lib/payments/subjects.ts). */
    subjectType: varchar("subject_type", { length: 16 }).$type<PaymentSubject>().notNull(),
    subjectId: uuid("subject_id").notNull(),
    guestId: uuid("guest_id").references(() => guests.id, { onDelete: "set null" }),
    currency: varchar("currency", { length: 3 }).notNull().default("eur"),
    /** The most the guest agreed to, in cents. */
    amount: integer("amount").notNull(),
    /** Kept by triggers from the attempts and refunds: being taken or paid, paid, given back. */
    taken: integer("taken").notNull().default(0),
    paid: integer("paid").notNull().default(0),
    refunded: integer("refunded").notNull().default(0),
    /**
     * open: waits for the guest. secured: card on file. paid: money arrived.
     * expired, cancelled: ended before it was paid (money that comes later
     * goes back). released: the card was removed. skipped: the restaurant's
     * account could not take payments, the reservation went through without.
     */
    status: varchar("status", { length: 16 }).$type<GuestPaymentStatus>().notNull().default("open"),
    /** The table is held until then; Stripe is asked to end the payment. */
    holdUntil: timestamp("hold_until", { withTimezone: true }),
    /** From then on the table goes, whatever Stripe says. */
    giveUpAt: timestamp("give_up_at", { withTimezone: true }),
    overdueReportedAt: timestamp("overdue_reported_at", { withTimezone: true }),
    /** The restaurant said yes and the guest got a link: paid until `hold_until`, or the place is free again (0088). */
    invitedAt: timestamp("invited_at", { withTimezone: true }),
    /** The restaurant's account took nothing, so the guest could not pay (0088). */
    refusedAt: timestamp("refused_at", { withTimezone: true }),
    /** Of the random key the booking form sent: only the same browser gets the payment again. */
    browserKeyHash: varchar("browser_key_hash", { length: 64 }),
    /** One customer per payment, made before the first intent: a lost intent is found through it. */
    stripeCustomerId: varchar("stripe_customer_id", { length: 255 }),
    stripePaymentMethodId: varchar("stripe_payment_method_id", { length: 255 }),
    cardRemovedAt: timestamp("card_removed_at", { withTimezone: true }),
    /** Somebody is removing the card at Stripe (lib/payments/lease.ts). */
    leasedUntil: timestamp("leased_until", { withTimezone: true }),
    /** A card on file: a fee can be collected until then. */
    chargeableUntil: timestamp("chargeable_until", { withTimezone: true }),
    /** A deposit: taken off the bill, and by whom. */
    deductedAt: timestamp("deducted_at", { withTimezone: true }),
    deductedBy: uuid("deducted_by").references(() => users.id, { onDelete: "set null" }),
    /** Card saved or money arrived. */
    settledAt: timestamp("settled_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("guest_payments_live_idx")
      .on(t.subjectType, t.subjectId)
      .where(sql`${t.status} IN ('open', 'secured', 'paid')`),
    index("guest_payments_subject_idx").on(t.subjectType, t.subjectId),
    index("guest_payments_restaurant_idx").on(t.restaurantId, t.createdAt),
    index("guest_payments_account_idx").on(t.accountId, t.status),
    index("guest_payments_guest_idx").on(t.guestId),
    index("guest_payments_deducted_by_idx").on(t.deductedBy),
    index("guest_payments_open_idx").on(t.holdUntil).where(sql`${t.status} = 'open'`),
    check("guest_payments_kind", sql`${t.kind} IN ('card', 'deposit', 'ticket')`),
    check(
      "guest_payments_status",
      sql`${t.status} IN ('open', 'secured', 'paid', 'expired', 'cancelled', 'released', 'skipped')`,
    ),
    check(
      "guest_payments_taken",
      sql`${t.amount} > 0 AND ${t.taken} BETWEEN 0 AND ${t.amount}`,
    ),
    check("guest_payments_refunded", sql`${t.refunded} BETWEEN 0 AND ${t.paid}`),
  ],
);

/** What the guest accepted, word for word. Rows are only added. */
export const paymentTerms = pgTable(
  "payment_terms",
  {
    paymentId: uuid("payment_id")
      .notNull()
      .references(() => guestPayments.id, { onDelete: "cascade" }),
    version: smallint("version").notNull().default(1),
    terms: jsonb("terms").$type<AcceptedTerms>().notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: "payment_terms_pkey", columns: [t.paymentId, t.version] })],
);

/** A payout of a connected account to the restaurant's bank, as Stripe has it (0085). */
export const paymentPayouts = pgTable(
  "payment_payouts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => paymentAccounts.id, { onDelete: "cascade" }),
    stripePayoutId: varchar("stripe_payout_id", { length: 255 }).notNull(),
    amount: integer("amount").notNull(),
    /** Stripe's: pending | in_transit | paid | failed | canceled */
    status: varchar("status", { length: 16 }).notNull(),
    arrivesOn: date("arrives_on").notNull(),
    /** The payments in it know it. */
    paymentsRead: boolean("payments_read").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex("payment_payouts_stripe_idx").on(t.stripePayoutId),
    index("payment_payouts_account_idx").on(t.accountId, t.arrivesOn),
  ],
);

/** Every SetupIntent and PaymentIntent, written before Stripe is asked for it. */
export const paymentAttempts = pgTable(
  "payment_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    paymentId: uuid("payment_id")
      .notNull()
      .references(() => guestPayments.id, { onDelete: "cascade" }),
    /** setup: card on file. pay: the guest pays. collect: a fee from the card on file. */
    purpose: varchar("purpose", { length: 16 }).$type<"setup" | "pay" | "collect">().notNull(),
    amount: integer("amount").notNull().default(0),
    /** Our share of it, in cents. */
    fee: integer("fee").notNull().default(0),
    /** What went back of our share, as Stripe counts it; unread: something changed since it was read. */
    feeReturned: integer("fee_returned").notNull().default(0),
    feeUnread: boolean("fee_unread").notNull().default(false),
    /** What Stripe keeps of it; empty until it was read. */
    stripeFee: integer("stripe_fee"),
    /** The payout it went to the restaurant's bank with. */
    payoutId: uuid("payout_id").references(() => paymentPayouts.id, { onDelete: "set null" }),
    idempotencyKey: varchar("idempotency_key", { length: 64 }).notNull(),
    stripeIntentId: varchar("stripe_intent_id", { length: 255 }),
    /** creating: Stripe has not answered yet. failed: Stripe refused to make it. */
    state: varchar("state", { length: 16 })
      .$type<"creating" | "open" | "processing" | "succeeded" | "canceled" | "failed">()
      .notNull()
      .default("creating"),
    errorCode: varchar("error_code", { length: 64 }),
    /** Somebody is asking Stripe about it (lib/payments/lease.ts). */
    leasedUntil: timestamp("leased_until", { withTimezone: true }),
    /** A collection that waits for the guest is given up then. */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    /** The guest was sent the link to finish it: once. */
    guestAskedAt: timestamp("guest_asked_at", { withTimezone: true }),
    /** A collection nobody wants any more, for good: it is ended, and what it brings in goes back. */
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("payment_attempts_one_open_idx")
      .on(t.paymentId)
      .where(sql`${t.state} IN ('creating', 'open', 'processing')`),
    uniqueIndex("payment_attempts_key_idx").on(t.idempotencyKey),
    uniqueIndex("payment_attempts_intent_idx").on(t.stripeIntentId),
    index("payment_attempts_payment_idx").on(t.paymentId),
    index("payment_attempts_created_by_idx").on(t.createdBy),
    index("payment_attempts_payout_idx").on(t.payoutId),
    check("payment_attempts_purpose", sql`${t.purpose} IN ('setup', 'pay', 'collect')`),
    check(
      "payment_attempts_state",
      sql`${t.state} IN ('creating', 'open', 'processing', 'succeeded', 'canceled', 'failed')`,
    ),
    check(
      "payment_attempts_amount",
      sql`${t.fee} BETWEEN 0 AND ${t.amount} AND (${t.purpose} = 'setup') = (${t.amount} = 0)`,
    ),
  ],
);

/** What went back of our share, entry by entry as Stripe has them (0085): for the monthly statement. */
export const paymentFeeReturns = pgTable(
  "payment_fee_returns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    attemptId: uuid("attempt_id")
      .notNull()
      .references(() => paymentAttempts.id, { onDelete: "cascade" }),
    stripeId: varchar("stripe_id", { length: 255 }).notNull(),
    amount: integer("amount").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex("payment_fee_returns_stripe_idx").on(t.stripeId),
    index("payment_fee_returns_attempt_idx").on(t.attemptId),
  ],
);

export const paymentRefunds = pgTable(
  "payment_refunds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    paymentId: uuid("payment_id")
      .notNull()
      .references(() => guestPayments.id, { onDelete: "cascade" }),
    attemptId: uuid("attempt_id")
      .notNull()
      .references(() => paymentAttempts.id, { onDelete: "cascade" }),
    amount: integer("amount").notNull(),
    /** staff | cancelled | declined | late | corrected | stripe */
    reason: varchar("reason", { length: 24 }).notNull(),
    note: varchar("note", { length: 500 }),
    idempotencyKey: varchar("idempotency_key", { length: 64 }).notNull(),
    stripeRefundId: varchar("stripe_refund_id", { length: 255 }),
    /** requested: not with Stripe yet. While a dispute is open it stays there, the bank decides first. */
    state: varchar("state", { length: 16 })
      .$type<"requested" | "pending" | "succeeded" | "failed" | "canceled">()
      .notNull()
      .default("requested"),
    errorCode: varchar("error_code", { length: 64 }),
    /** Somebody is sending it (lib/payments/lease.ts). */
    leasedUntil: timestamp("leased_until", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("payment_refunds_key_idx").on(t.idempotencyKey),
    uniqueIndex("payment_refunds_stripe_idx").on(t.stripeRefundId),
    index("payment_refunds_payment_idx").on(t.paymentId),
    index("payment_refunds_attempt_idx").on(t.attemptId),
    index("payment_refunds_created_by_idx").on(t.createdBy),
    check("payment_refunds_amount", sql`${t.amount} > 0`),
    check("payment_refunds_state", sql`${t.state} IN ('requested', 'pending', 'succeeded', 'failed', 'canceled')`),
  ],
);

export const paymentDisputes = pgTable(
  "payment_disputes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    paymentId: uuid("payment_id")
      .notNull()
      .references(() => guestPayments.id, { onDelete: "cascade" }),
    attemptId: uuid("attempt_id")
      .notNull()
      .references(() => paymentAttempts.id, { onDelete: "cascade" }),
    stripeDisputeId: varchar("stripe_dispute_id", { length: 255 }).notNull(),
    amount: integer("amount").notNull(),
    reason: varchar("reason", { length: 64 }),
    /** Stripe's status: needs_response, under_review, won, lost, warning_… */
    state: varchar("state", { length: 32 }).notNull(),
    /** Evidence has to be there until then. */
    dueBy: timestamp("due_by", { withTimezone: true }),
    /** Lost: the restaurant has our share of it back. */
    feeSettled: boolean("fee_settled").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("payment_disputes_stripe_idx").on(t.stripeDisputeId),
    index("payment_disputes_payment_idx").on(t.paymentId),
    index("payment_disputes_attempt_idx").on(t.attemptId),
  ],
);

/** What the daily comparison with Stripe found (lib/payments/compare.ts). */
export const paymentDifferences = pgTable(
  "payment_differences",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => paymentAccounts.id, { onDelete: "cascade" }),
    /** The object at Stripe or here that differs. */
    about: varchar("about", { length: 255 }).notNull(),
    /** German, for the platform's billing page. */
    detail: varchar("detail", { length: 500 }).notNull(),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("payment_differences_open_idx")
      .on(t.accountId, t.about)
      .where(sql`${t.resolvedAt} IS NULL`),
  ],
);

/** What a restaurant is connected with (0090, lib/integrations/connections.ts). */
export const connections = pgTable(
  "connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    /** brevo | mailchimp | cleverreach | ga4 | matomo | meta */
    kind: varchar("kind", { length: 16 }).notNull(),
    /** The key the restaurant entered, sealed (lib/integrations/sealed.ts). */
    secret: text("secret"),
    settings: jsonb("settings").$type<Record<string, string>>().notNull().default({}),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    /** A German sentence for the page "Verbindungen". */
    lastError: text("last_error"),
    /** Newsletter services: up to when we know who unsubscribed there (0098, lib/integrations/unsubscribes.ts). */
    unsubscribesCheckedAt: timestamp("unsubscribes_checked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("connections_kind_idx").on(t.restaurantId, t.kind),
    uniqueIndex("connections_newsletter_idx")
      .on(t.restaurantId)
      .where(sql`${t.kind} IN ('brevo', 'mailchimp', 'cleverreach')`),
  ],
);

/** What is wanted for one address at the newsletter service, and whether it knows (0090, lib/integrations/newsletter.ts). */
export const newsletterContacts = pgTable(
  "newsletter_contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => connections.id, { onDelete: "cascade" }),
    guestId: uuid("guest_id").references(() => guests.id, { onDelete: "set null" }),
    email: varchar("email", { length: 255 }).notNull(),
    firstName: varchar("first_name", { length: 100 }).notNull().default(""),
    lastName: varchar("last_name", { length: 100 }).notNull().default(""),
    wanted: varchar("wanted", { length: 8 }).$type<"on" | "off" | "erased">().notNull(),
    status: varchar("status", { length: 8 }).$type<"pending" | "done" | "failed">().notNull().default("pending"),
    /** The list the address was put on; the chosen list can change later. */
    listId: varchar("list_id", { length: 64 }),
    /** Goes up with every change of `wanted`: an answer to an older wish settles nothing. */
    version: integer("version").notNull().default(1),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    leasedUntil: timestamp("leased_until", { withTimezone: true }),
    wantedAt: timestamp("wanted_at", { withTimezone: true }).notNull().defaultNow(),
    lastError: text("last_error"),
  },
  (t) => [
    uniqueIndex("newsletter_contacts_email_idx").on(t.connectionId, t.email),
    index("newsletter_contacts_guest_idx").on(t.guestId),
    index("newsletter_contacts_due_idx").on(t.nextAttemptAt).where(sql`${t.status} = 'pending'`),
  ],
);

// ─── Gift vouchers (0089, lib/vouchers) ─────────────────────────────

/** Whether a restaurant sells vouchers, and for how much. No row: off. */
export const voucherSettings = pgTable(
  "voucher_settings",
  {
    restaurantId: uuid("restaurant_id")
      .primaryKey()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(false),
    /** On offer, in cents. */
    amounts: jsonb("amounts").$type<number[]>().notNull().default([2500, 5000, 10000]),
    /** The limits of a free amount. */
    minCents: integer("min_cents").notNull().default(1000),
    maxCents: integer("max_cents").notNull().default(50000),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("voucher_settings_limits", sql`${t.minCents} >= 100 AND ${t.maxCents} BETWEEN ${t.minCents} AND 100000`)],
);

export const vouchers = pgTable(
  "vouchers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** It counts in every restaurant of the organisation. */
    orgId: uuid("org_id").references(() => organisations.id, { onDelete: "set null" }),
    /** Where it was sold. */
    restaurantId: uuid("restaurant_id").references(() => restaurants.id, { onDelete: "set null" }),
    /** What the guest shows, without the dashes (lib/vouchers/code.ts). */
    code: varchar("code", { length: 12 }).notNull(),
    /** Replaced ones, which no longer count. */
    oldCodes: jsonb("old_codes").$type<string[]>().notNull().default([]),
    /** Sold for, in cents. Never changes; what is left is in the entries. */
    value: integer("value").notNull(),
    /** pending: waits for the payment. cancelled: never paid. */
    status: varchar("status", { length: 12 }).$type<"pending" | "active" | "cancelled">().notNull().default("pending"),
    soldBy: varchar("sold_by", { length: 8 }).$type<"online" | "counter">().notNull(),
    /** Over the counter: how it was paid there. */
    paidWith: varchar("paid_with", { length: 8 }).$type<"cash" | "card">(),
    recipientName: varchar("recipient_name", { length: 100 }).notNull().default(""),
    message: varchar("message", { length: 300 }).notNull().default(""),
    /** The seller charged no VAT on the day of the sale (lib/payments/vat.ts). */
    smallBusiness: boolean("small_business").notNull().default(false),
    buyerEmail: varchar("buyer_email", { length: 255 }),
    /** Whom it is for, and the day they get it. */
    deliverTo: varchar("deliver_to", { length: 255 }),
    deliverOn: date("deliver_on"),
    /** Its mail was queued. What became of that is in the next two. */
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    giftSentAt: timestamp("gift_sent_at", { withTimezone: true }),
    giftFailedAt: timestamp("gift_failed_at", { withTimezone: true }),
    /** The buyer was told that it waits, because no restaurant is open. */
    waitToldAt: timestamp("wait_told_at", { withTimezone: true }),
    lang: varchar("lang", { length: 2 }).$type<"de" | "en">().notNull().default("de"),
    issuedAt: timestamp("issued_at", { withTimezone: true }),
    validUntil: date("valid_until"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("vouchers_code_idx").on(t.code),
    index("vouchers_org_idx").on(t.orgId, t.createdAt),
    index("vouchers_restaurant_idx").on(t.restaurantId, t.createdAt),
    index("vouchers_buyer_idx").on(sql`lower(${t.buyerEmail})`).where(sql`${t.buyerEmail} IS NOT NULL`),
    index("vouchers_due_idx")
      .on(t.deliverOn)
      .where(sql`${t.status} = 'active' AND ${t.deliverTo} IS NOT NULL AND ${t.deliveredAt} IS NULL`),
    index("vouchers_created_by_idx").on(t.createdBy),
    check("vouchers_value", sql`${t.value} > 0`),
    check("vouchers_status", sql`${t.status} IN ('pending', 'active', 'cancelled')`),
    check(
      "vouchers_sold",
      sql`(${t.soldBy} = 'online' AND ${t.paidWith} IS NULL) OR (${t.soldBy} = 'counter' AND ${t.paidWith} IS NOT NULL AND ${t.paidWith} IN ('cash', 'card'))`,
    ),
    check("vouchers_issued", sql`(${t.status} = 'active') = (${t.issuedAt} IS NOT NULL AND ${t.validUntil} IS NOT NULL)`),
  ],
);

/** What a buyer declared with "Vertrag widerrufen" (§ 356a BGB, lib/vouchers/withdrawal.ts). */
export const voucherWithdrawals = pgTable(
  "voucher_withdrawals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    /** The one it names, when it is one of ours. */
    voucherId: uuid("voucher_id").references(() => vouchers.id, { onDelete: "set null" }),
    name: varchar("name", { length: 100 }).notNull(),
    /** What the buyer wrote about the purchase; a code in it is shortened. */
    contract: varchar("contract", { length: 200 }).notNull(),
    email: varchar("email", { length: 255 }),
    lang: varchar("lang", { length: 2 }).$type<"de" | "en">().notNull().default("de"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    /** The same for every voucher one statement names; null: the row is the statement (0097). */
    declarationId: uuid("declaration_id"),
    /** No acknowledgement was sent: too many went to that address. */
    mailHeld: boolean("mail_held").notNull().default(false),
    /** Staff have dealt with it. */
    settledAt: timestamp("settled_at", { withTimezone: true }),
    settledBy: uuid("settled_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    index("voucher_withdrawals_restaurant_idx").on(t.restaurantId, t.receivedAt),
    index("voucher_withdrawals_voucher_idx").on(t.voucherId),
    index("voucher_withdrawals_declaration_idx").on(t.declarationId),
    index("voucher_withdrawals_settled_by_idx").on(t.settledBy),
  ],
);

/**
 * Every movement of a voucher, one row each, only added. `seq` and
 * `balance` are written by a trigger under the lock on the voucher; it
 * refuses an entry that leaves less than nothing or more than the value.
 */
export const voucherEntries = pgTable(
  "voucher_entries",
  {
    seq: bigserial("seq", { mode: "number" }).primaryKey(),
    voucherId: uuid("voucher_id")
      .notNull()
      .references(() => vouchers.id, { onDelete: "restrict" }),
    /** refund, dispute: money of the purchase went back, or came back after all. */
    kind: varchar("kind", { length: 12 }).$type<"issue" | "redeem" | "undo" | "refund" | "dispute">().notNull(),
    amount: integer("amount").notNull(),
    /** What was left after it. */
    balance: integer("balance").notNull().default(0),
    /** Where it was redeemed. */
    restaurantId: uuid("restaurant_id").references(() => restaurants.id, { onDelete: "set null" }),
    /** One press of a button: repeated, it answers with the first result. */
    actionId: uuid("action_id").notNull().defaultRandom(),
    undoes: bigint("undoes", { mode: "number" }).references((): AnyPgColumn => voucherEntries.seq, { onDelete: "restrict" }),
    note: varchar("note", { length: 300 }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    index("voucher_entries_voucher_idx").on(t.voucherId, t.seq),
    index("voucher_entries_restaurant_idx").on(t.restaurantId, t.createdAt),
    uniqueIndex("voucher_entries_action_idx").on(t.actionId),
    uniqueIndex("voucher_entries_undoes_idx").on(t.undoes),
    uniqueIndex("voucher_entries_issue_idx").on(t.voucherId).where(sql`${t.kind} = 'issue'`),
    index("voucher_entries_created_by_idx").on(t.createdBy),
    check(
      "voucher_entries_kind",
      sql`CASE ${t.kind} WHEN 'issue' THEN ${t.amount} > 0 WHEN 'redeem' THEN ${t.amount} < 0 WHEN 'undo' THEN ${t.amount} > 0 AND ${t.undoes} IS NOT NULL WHEN 'refund' THEN ${t.amount} <> 0 WHEN 'dispute' THEN ${t.amount} <> 0 ELSE false END`,
    ),
    check("voucher_entries_balance", sql`${t.balance} >= 0`),
  ],
);
