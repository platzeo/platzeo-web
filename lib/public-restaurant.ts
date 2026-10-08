import { cache } from "react";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { loyaltyPrograms, restaurants, shifts } from "@/lib/db/schema";
import { loadBookingGate } from "@/lib/billing/gate";
import { withCustomFieldIds } from "@/lib/booking-fields";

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
      email: restaurants.email,
      primaryColor: restaurants.primaryColor,
      logoUrl: restaurants.logoUrl,
      heroImageUrl: restaurants.heroImageUrl,
      minAdvanceHours: restaurants.minAdvanceHours,
      maxAdvanceDays: restaurants.maxAdvanceDays,
      slotIntervalMinutes: restaurants.slotIntervalMinutes,
      defaultTurnoverMinutes: restaurants.defaultTurnoverMinutes,
      maxPartySize: restaurants.maxPartySize,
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
      notesVisible: restaurants.notesVisible,
      occasionVisible: restaurants.occasionVisible,
      occasionOptions: restaurants.occasionOptions,
      customFields: restaurants.customFields,
      termsEnabled: restaurants.termsEnabled,
      termsUrl: restaurants.termsUrl,
      impressumUrl: restaurants.impressumUrl,
      privacyUrl: restaurants.privacyUrl,
      newsletterEnabled: restaurants.newsletterEnabled,
      newsletterLabel: restaurants.newsletterLabel,
      guestCountStyle: restaurants.guestCountStyle,
      timeSlotStyle: restaurants.timeSlotStyle,
      // Widgets & Social
      ogTitle: restaurants.ogTitle,
      ogDescription: restaurants.ogDescription,
      ogImageUrl: restaurants.ogImageUrl,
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
  const { status: _status, overPlanLimit: _overPlanLimit, ...publicFields } = restaurant;
  void _status;
  void _overPlanLimit;
  const ownSwitchOff = restaurant.bookingPageActive === false;

  const restaurantShifts = await db
    .select()
    .from(shifts)
    .where(eq(shifts.restaurantId, restaurant.id))
    .orderBy(shifts.dayOfWeek, shifts.startTime);

  const openingHours: Record<string, { open: boolean; shifts: typeof restaurantShifts }> = {};
  for (const day of DAY_NAMES) {
    openingHours[day] = { open: false, shifts: [] };
  }
  for (const shift of restaurantShifts) {
    // A paused shift offers no slots; a day with only paused shifts is closed.
    if (!shift.isActive) continue;
    const dayName = DAY_NAMES[shift.dayOfWeek];
    openingHours[dayName].open = true;
    openingHours[dayName].shifts.push(shift);
  }

  return {
    ...publicFields,
    // Every custom field with its stable id; clients send answers by id.
    customFields: restaurant.customFields ? withCustomFieldIds(restaurant.customFields) : null,
    /** Table reservations can be made online right now. */
    bookingOpen: gate.table.open,
    /** Event signups and resource bookings can be made online right now. */
    extrasBookingOpen: gate.extras.open,
    // Clients that predate `bookingOpen` (the WordPress plugin, older widget
    // builds) decide on this field, so it mirrors the gate.
    bookingPageActive: gate.table.open,
    // The restaurant's own message only fits its own switch.
    deactivationMessage: ownSwitchOff ? restaurant.deactivationMessage : null,
    openingHours,
  };
}

export type PublicRestaurant = NonNullable<Awaited<ReturnType<typeof loadPublicRestaurant>>>;

/** Per-request memoised variant for pages (generateMetadata + page body). */
export const getPublicRestaurant = cache(loadPublicRestaurant);

/** Public view of an active loyalty programme, or null when there is none. */
export async function loadPublicLoyaltyProgram(slug: string) {
  const [row] = await db
    .select({
      program: loyaltyPrograms,
      restaurantName: restaurants.name,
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
    logoUrl: row.program.logoUrl ?? row.restaurantLogo,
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
