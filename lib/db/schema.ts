import {
  pgTable,
  pgEnum,
  uuid,
  varchar,
  text,
  boolean,
  integer,
  smallint,
  timestamp,
  date,
  time,
  jsonb,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";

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
]);

export const capacityUnitEnum = pgEnum("capacity_unit", ["covers", "tables"]);

export const userRoleEnum = pgEnum("user_role", [
  "platform_admin",
  "org_owner",
  "restaurant_owner",
  "manager",
  "host",
]);

// ─── Organisations ──────────────────────────────────────────────────

export const organisations = pgTable("organisations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: varchar("name", { length: 255 }).notNull(),
  plan: platformPlanEnum("plan").notNull().default("starter"),
  billingEmail: varchar("billing_email", { length: 255 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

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
    plan: platformPlanEnum("plan").notNull().default("starter"),
    status: restaurantStatusEnum("status").notNull().default("setup"),
    ownerEmail: varchar("owner_email", { length: 255 }).default(""),
    customDomain: varchar("custom_domain", { length: 255 }),
    stripeCustomerId: varchar("stripe_customer_id", { length: 255 }),
    stripeSubscriptionId: varchar("stripe_subscription_id", { length: 255 }),
    trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
    // Booking settings (flattened)
    minAdvanceHours: smallint("min_advance_hours").notNull().default(2),
    maxAdvanceDays: smallint("max_advance_days").notNull().default(60),
    slotIntervalMinutes: smallint("slot_interval_minutes").notNull().default(30),
    defaultTurnoverMinutes: smallint("default_turnover_minutes").notNull().default(90),
    turnoverByPartySize: jsonb("turnover_by_party_size").$type<Record<string, number>>().default({}),
    bufferMinutes: smallint("buffer_minutes").notNull().default(15),
    maxPartySize: smallint("max_party_size").notNull().default(8),
    requestModeAbovePartySize: smallint("request_mode_above_party_size"),
    confirmationMode: confirmationModeEnum("confirmation_mode").notNull().default("instant"),
    requireEmailVerification: boolean("require_email_verification").notNull().default(false),
    capacityUnit: capacityUnitEnum("capacity_unit").notNull().default("covers"),
    tableWarningMinutes: smallint("table_warning_minutes").notNull().default(30),
    floorPlanElements: jsonb("floor_plan_elements").$type<FloorPlanElement[]>().notNull().default([]),
    // Booking page customization
    bookingPageActive: boolean("booking_page_active").notNull().default(true),
    deactivationMessage: text("deactivation_message"),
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
    notesVisible: boolean("notes_visible").notNull().default(true),
    occasionVisible: boolean("occasion_visible").notNull().default(false),
    occasionOptions: jsonb("occasion_options").$type<string[]>(),
    customFields: jsonb("custom_fields").$type<{ label: string; type: string; required: boolean }[]>(),
    termsEnabled: boolean("terms_enabled").notNull().default(false),
    termsUrl: text("terms_url"),
    newsletterEnabled: boolean("newsletter_enabled").notNull().default(false),
    newsletterLabel: text("newsletter_label"),
    guestCountStyle: varchar("guest_count_style", { length: 10 }).default("buttons"),
    // Widgets & Social
    ogTitle: text("og_title"),
    ogDescription: text("og_description"),
    ogImageUrl: text("og_image_url"),
    // Timestamps
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("restaurants_slug_idx").on(t.slug),
    index("restaurants_org_idx").on(t.orgId),
    index("restaurants_status_idx").on(t.status),
  ]
);

// Per-edge seat layout for rectangular tables
export interface SeatLayout {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

// Floor plan element types (walls, dividers, labels) stored as JSONB
export interface FloorPlanElement {
  id: string;
  type: "wall" | "divider" | "label";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  label?: string;
}

export const restaurantsRelations = relations(restaurants, ({ one, many }) => ({
  organisation: one(organisations, {
    fields: [restaurants.orgId],
    references: [organisations.id],
  }),
  areas: many(areas),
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
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("areas_restaurant_idx").on(t.restaurantId),
  ]
);

export const areasRelations = relations(areas, ({ one, many }) => ({
  restaurant: one(restaurants, {
    fields: [areas.restaurantId],
    references: [restaurants.id],
  }),
  tables: many(tables),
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
    capacity: integer("capacity").notNull().default(60),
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
    noShowCount: integer("no_show_count").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("guests_restaurant_email_idx").on(t.restaurantId, t.email),
    index("guests_restaurant_idx").on(t.restaurantId),
  ]
);

export const guestsRelations = relations(guests, ({ one, many }) => ({
  restaurant: one(restaurants, {
    fields: [guests.restaurantId],
    references: [restaurants.id],
  }),
  reservations: many(reservations),
}));

// ─── Reservations ───────────────────────────────────────────────────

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
    occasion: varchar("occasion", { length: 100 }),
    notes: text("notes"),
    source: bookingSourceEnum("source").notNull().default("online"),
    reminderSentAt: timestamp("reminder_sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("reservations_restaurant_date_idx").on(t.restaurantId, t.date),
    index("reservations_guest_idx").on(t.guestId),
    index("reservations_table_idx").on(t.tableId),
    index("reservations_status_idx").on(t.status),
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
    role: userRoleEnum("role").notNull().default("host"),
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
    role: userRoleEnum("role").notNull().default("host"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("user_restaurants_pk").on(t.userId, t.restaurantId),
    index("user_restaurants_restaurant_idx").on(t.restaurantId),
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
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("password_reset_tokens_token_idx").on(t.token),
    index("password_reset_tokens_user_idx").on(t.userId),
  ]
);

export const passwordResetTokensRelations = relations(passwordResetTokens, ({ one }) => ({
  user: one(users, {
    fields: [passwordResetTokens.userId],
    references: [users.id],
  }),
}));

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

// ─── API Keys ──────────────────────────────────────────────────────

export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    key: varchar("key", { length: 64 }).notNull(),
    name: varchar("name", { length: 100 }).notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("api_keys_key_idx").on(t.key),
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

// ─── OAuth Clients ────────────────────────────────────────────────

export const oauthClients = pgTable(
  "oauth_clients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: varchar("client_id", { length: 50 }).notNull(),
    name: varchar("name", { length: 100 }).notNull(),
    redirectUris: jsonb("redirect_uris").$type<string[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("oauth_clients_client_id_idx").on(t.clientId),
  ]
);

export const oauthClientsRelations = relations(oauthClients, ({ many }) => ({
  tokens: many(oauthTokens),
}));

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
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("oauth_tokens_access_token_idx").on(t.accessToken),
    uniqueIndex("oauth_tokens_refresh_token_idx").on(t.refreshToken),
    index("oauth_tokens_user_idx").on(t.userId),
    index("oauth_tokens_client_idx").on(t.clientId),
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
