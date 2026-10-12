import { type NextRequest } from "next/server";
import { bookingErrorResponse, requestedBookingLang } from "@/lib/booking-errors";
import { loadPublicRestaurant } from "@/lib/public-restaurant";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;

  const restaurant = await loadPublicRestaurant(slug);
  if (!restaurant) {
    return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, requestedBookingLang(request) ?? "de");
  }

  return Response.json(restaurant);
}
