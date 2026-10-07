import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { restaurants, shifts } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { bookingErrorResponse } from "@/lib/booking-errors";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;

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
    })
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);

  if (!restaurant) {
    return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, "de");
  }

  // Fetch shifts grouped by day
  const restaurantShifts = await db
    .select()
    .from(shifts)
    .where(eq(shifts.restaurantId, restaurant.id))
    .orderBy(shifts.dayOfWeek, shifts.startTime);

  const dayNames = [
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday",
  ];

  const openingHours: Record<string, { open: boolean; shifts: typeof restaurantShifts }> = {};
  for (const day of dayNames) {
    openingHours[day] = { open: false, shifts: [] };
  }

  for (const shift of restaurantShifts) {
    const dayName = dayNames[shift.dayOfWeek];
    openingHours[dayName].open = true;
    openingHours[dayName].shifts.push(shift);
  }

  return Response.json({
    ...restaurant,
    openingHours,
  });
}
