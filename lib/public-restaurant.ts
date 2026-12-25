import { cache } from "react";
import { and, eq, ne, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { areas, loyaltyPrograms, restaurants, shifts, tables } from "@/lib/db/schema";
import { filterOnlineTables, restaurantIsLive } from "@/lib/availability";
import { loadBookingGate } from "@/lib/billing/gate";
import { BOOKING_FIELD_LIMITS, withCustomFieldIds } from "@/lib/booking-fields";
import { newsletterOffered } from "@/lib/integrations/newsletter";
import { restaurantImagePath } from "@/lib/restaurant-image";
import { guestOrigin } from "@/lib/custom-domain/active";
import { loadReviewSettings } from "@/lib/reviews";
import { guestLegalLinks } from "@/lib/legal/links";
import { paymentAccountOf } from "@/lib/payments/account";
import { canCharge } from "@/lib/payments/account-state";
import { paymentsConfigured } from "@/lib/payments/config";

/**
 * Public, guest-visible view of a restaurant: what the booking page, the
 * embed and GET /api/booking/[slug] show. Tenant pages call this directly.
 * They used to fetch their own API over HTTP using the request's Host header,
 * which sent every page view back out through the reverse proxy and let a
 * client-controlled header choose the fetch target.
 */

const DAY_NAMES = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

export async function loadPublicRestaurant(slug: string) {
  const [restaurant] = await db
    .select({
      id: restaurants.id,
      slug: restaurants.slug,
      name: restaurants.name,
      description: restaurants.description,
      address: restaurants.address,
      city: restaurants.city,
      country: restaurants.country,
      phone: restaurants.phone,
      primaryColor: restaurants.primaryColor,
      logoUrl: restaurants.logoUrl,
      heroImageUrl: restaurants.heroImageUrl,
      minAdvanceHours: restaurants.minAdvanceHours,
      maxAdvanceDays: restaurants.maxAdvanceDays,
      slotIntervalMinutes: restaurants.slotIntervalMinutes,
      defaultTurnoverMinutes: restaurants.defaultTurnoverMinutes,
      minPartySize: restaurants.minPartySize,
      maxPartySize: restaurants.maxPartySize,
      waitlistEnabled: restaurants.waitlistEnabled,
      requestModeAbovePartySize: restaurants.requestModeAbovePartySize,
      confirmationMode: restaurants.confirmationMode,
      // Booking page customization
      bookingPageActive: restaurants.bookingPageActive,
      deactivationMessage: restaurants.deactivationMessage,
      // Design & Layout
      themeMode: restaurants.themeMode,
      fontFamily: restaurants.fontFamily,
      cornerRadius: restaurants.cornerRadius,
      buttonStyle: restaurants.buttonStyle,
      heroStyle: restaurants.heroStyle,
      customCss: restaurants.customCss,
      // Content & Text
      menuUrl: restaurants.menuUrl,
      pageTitle: restaurants.pageTitle,
      welcomeText: restaurants.welcomeText,
      formHeading: restaurants.formHeading,
      stepLabels: restaurants.stepLabels,
      confirmationMsg: restaurants.confirmationMsg,
      pendingMsg: restaurants.pendingMsg,
      footerText: restaurants.footerText,
      bookingLanguage: restaurants.bookingLanguage,
      // Form Fields
      phoneVisible: restaurants.phoneVisible,
      phoneRequired: restaurants.phoneRequired,
      notesVisible: restaurants.notesVisible,
      occasionVisible: restaurants.occasionVisible,
      occasionOptions: restaurants.occasionOptions,
      customFields: restaurants.customFields,
      termsEnabled: restaurants.termsEnabled,
      termsUrl: restaurants.termsUrl,
      impressumUrl: restaurants.impressumUrl,
      privacyUrl: restaurants.privacyUrl,
      // Only with a service that asks the guest to confirm.
      newsletterEnabled: newsletterOffered,
      newsletterLabel: restaurants.newsletterLabel,
      guestCountStyle: restaurants.guestCountStyle,
      timeSlotStyle: restaurants.timeSlotStyle,
      // Widgets & Social
      ogTitle: restaurants.ogTitle,
      ogDescription: restaurants.ogDescription,
      ogImageUrl: restaurants.ogImageUrl,
      // Only for `guarantee` below.
      orgId: restaurants.orgId,
      guaranteeMode: restaurants.guaranteeMode,
      guaranteeFrom: restaurants.guaranteeFromPartySize,
      guaranteeCents: restaurants.guaranteeCentsPerPerson,
      // Only for the legal links below (M-015); never part of the payload.
      impressum: restaurants.impressum,
      // Only for `areas` and `groupMax` below.
      areaChoiceEnabled: restaurants.areaChoiceEnabled,
      groupRequestsEnabled: restaurants.groupRequestsEnabled,
      // Only for the booking gate below; never part of the public payload.
      status: restaurants.status,
      overPlanLimit: restaurants.overPlanLimit,
    })
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);

  if (!restaurant) return null;

  // Can a guest book online right now? One answer for every reason a
  // restaurant may be closed (its own switch, a platform lock, a paused or
  // ended subscription, the restaurant limit, a used-up quota). The reason is
  // deliberately not part of the payload.
  const gate = await loadBookingGate(restaurant);
  const {
    status: _status,
    overPlanLimit: _overPlanLimit,
    impressum: _impressum,
    areaChoiceEnabled,
    orgId,
    guaranteeMode,
    guaranteeFrom,
    guaranteeCents,
    groupRequestsEnabled: _groupRequestsEnabled,
    ...publicFields
  } = restaurant;
  void _groupRequestsEnabled;
  void _status;
  void _overPlanLimit;
  void _impressum;
  const ownSwitchOff = restaurant.bookingPageActive === false;
  // A restaurant nobody has set up yet offers nothing, whatever the gate
  // says: it has no hours and no tables, and the form would only tell the
  // guest that no dates are free.
  const live = restaurantIsLive(restaurant);

  // What a guest may know about a shift: when it is. Capacity, ids and
  // timestamps of the row stay on the server.
  const restaurantShifts = await db
    .select({
      dayOfWeek: shifts.dayOfWeek,
      name: shifts.name,
      startTime: shifts.startTime,
      endTime: shifts.endTime,
      isActive: shifts.isActive,
    })
    .from(shifts)
    .where(eq(shifts.restaurantId, restaurant.id))
    .orderBy(shifts.dayOfWeek, shifts.startTime);

  type PublicShift = { dayOfWeek: number; name: string; startTime: string; endTime: string };
  const openingHours: Record<string, { open: boolean; shifts: PublicShift[] }> = {};
  for (const day of DAY_NAMES) {
    openingHours[day] = { open: false, shifts: [] };
  }
  for (const { isActive, ...shift } of restaurantShifts) {
    // A paused shift offers no slots; a day with only paused shifts is closed.
    if (!isActive) continue;
    const dayName = DAY_NAMES[shift.dayOfWeek];
    openingHours[dayName].open = true;
    openingHours[dayName].shifts.push(shift);
  }

  // Whether the form has to ask for a card or a deposit, and from which party
  // size on. The terms come with the date (/api/booking/[slug]/guarantee).
  const account = guaranteeMode !== "off" && paymentsConfigured() ? await paymentAccountOf(orgId) : null;

  return {
    ...publicFields,
    // Areas the guest can choose from; empty where there is no choice.
    areas: areaChoiceEnabled ? await areasToChoose(restaurant.id) : [],
    // The largest party that can send a request, null when none can.
    groupMax: await largestGroup(restaurant),
    // The booking form tells guests that they are asked for a review.
    asksForReview: (await loadReviewSettings(restaurant.id)).enabled,
    guarantee:
      guaranteeMode !== "off" && account && canCharge(account)
        ? { kind: guaranteeMode, fromPartySize: guaranteeFrom, centsPerPerson: guaranteeCents }
        : null,
    // The restaurant's own Impressum and privacy links, else the pages
    // Platzeo generates for it where they exist (lib/legal/links.ts). Every
    // guest page and the embed read the two links from here.
    ...guestLegalLinks(restaurant, await guestOrigin(restaurant.slug)),
    // Images of this app only. An address of another server that was stored
    // before the API refused it is "no image" for every guest page, the
    // Open Graph tags and the public API: a guest's browser never fetches
    // a restaurant's logo or hero from somewhere else.
    logoUrl: restaurantImagePath(restaurant.logoUrl, restaurant.id),
    heroImageUrl: restaurantImagePath(restaurant.heroImageUrl, restaurant.id),
    ogImageUrl: restaurantImagePath(restaurant.ogImageUrl, restaurant.id),
    // Every custom field with its stable id; clients send answers by id.
    customFields: restaurant.customFields ? withCustomFieldIds(restaurant.customFields) : null,
    /** Table reservations can be made online right now. */
    bookingOpen: live && gate.table.open,
    /** Event signups and resource bookings can be made online right now. */
    extrasBookingOpen: live && gate.extras.open,
    // Clients that predate `bookingOpen` (the WordPress plugin, older widget
    // builds) decide on this field, so it mirrors the gate.
    bookingPageActive: live && gate.table.open,
    // The restaurant's own message only fits its own switch.
    deactivationMessage: ownSwitchOff ? restaurant.deactivationMessage : null,
    openingHours,
  };
}

export type PublicRestaurant = NonNullable<Awaited<ReturnType<typeof loadPublicRestaurant>>>;

/** Per-request memoised variant for pages (generateMetadata + page body). */
export const getPublicRestaurant = cache(loadPublicRestaurant);

/**
 * The e-mail address for the "not bookable online" panel, and only for it:
 * a closed restaurant without a phone number shows its address there so the
 * panel is never empty (VB-005). This is the contact address the restaurant
 * entered in its profile; sign-up leaves it empty, so the login address of
 * whoever signed up is never shown (V2G-601). There is no fallback to an
 * owner's address. The public payload above stays without the
 * address (`/api/booking/<slug>` must not hand it out), so the booking page
 * and the embed ask here, on the server, in exactly that case.
 */
export async function closedPanelEmail(r: {
  id: string;
  phone?: string | null;
  bookingPageActive?: boolean | null;
  bookingOpen?: boolean | null;
}): Promise<string | null> {
  const closed = r.bookingPageActive === false || r.bookingOpen === false;
  if (!closed || (r.phone ?? "").trim()) return null;
  const [row] = await db.select({ email: restaurants.email }).from(restaurants).where(eq(restaurants.id, r.id)).limit(1);
  return row?.email?.trim() || null;
}

/** Public view of an active loyalty programme, or null when there is none. */
export async function loadPublicLoyaltyProgram(slug: string) {
  const [row] = await db
    .select({
      program: loyaltyPrograms,
      restaurantName: restaurants.name,
      restaurantId: restaurants.id,
      restaurantLogo: restaurants.logoUrl,
      restaurantPrimaryColor: restaurants.primaryColor,
    })
    .from(restaurants)
    .leftJoin(loyaltyPrograms, eq(loyaltyPrograms.restaurantId, restaurants.id))
    .where(eq(restaurants.slug, slug))
    .limit(1);

  if (!row?.program || !row.program.active) return null;

  return {
    active: true as const,
    mode: row.program.mode,
    stampsRequired: row.program.stampsRequired,
    rewardTitle: row.program.rewardTitle,
    rewardDescription: row.program.rewardDescription,
    terms: row.program.terms,
    primaryColor: row.program.primaryColor ?? row.restaurantPrimaryColor,
    logoUrl: row.program.logoUrl ?? restaurantImagePath(row.restaurantLogo, row.restaurantId),
    restaurantName: row.restaurantName,
    unitNameSingular: row.program.unitNameSingular,
    unitNamePlural: row.program.unitNamePlural,
    // Signup rules - mirrored by the public form and enforced by POST /cards
    signupPublic: row.program.signupPublic,
    signupRequirePhone: row.program.signupRequirePhone,
    signupRequireBirthday: row.program.signupRequireBirthday,
    signupConsentText: row.program.signupConsentText,
  };
}

export type PublicLoyaltyProgram = NonNullable<Awaited<ReturnType<typeof loadPublicLoyaltyProgram>>>;

/** Areas with a table guests can book. One alone is no choice. */
async function areasToChoose(restaurantId: string): Promise<{ id: string; name: string }[]> {
  const [allTables, allAreas] = await Promise.all([
    db.select().from(tables).where(eq(tables.restaurantId, restaurantId)),
    db.select().from(areas).where(eq(areas.restaurantId, restaurantId)).orderBy(areas.sortOrder, areas.name),
  ]);
  const online = filterOnlineTables(allTables, allAreas);
  const open = allAreas.filter((a) => online.some((t) => t.areaId === a.id)).map((a) => ({ id: a.id, name: a.name }));
  return open.length > 1 ? open : [];
}

/**
 * The largest party that can ask for a table online: as many as the house
 * has seats. null when the restaurant wants no such requests, or when
 * everybody it has seats for can book anyway.
 */
export async function largestGroup(restaurant: {
  id: string;
  maxPartySize: number;
  groupRequestsEnabled: boolean;
}): Promise<number | null> {
  if (!restaurant.groupRequestsEnabled) return null;
  const [row] = await db
    .select({ seats: sql<number>`coalesce(sum(${tables.maxCapacity}), 0)::int` })
    .from(tables)
    .where(and(eq(tables.restaurantId, restaurant.id), ne(tables.status, "maintenance")));
  const seats = Math.min(row?.seats ?? 0, BOOKING_FIELD_LIMITS.partySize);
  return seats > restaurant.maxPartySize ? seats : null;
}
