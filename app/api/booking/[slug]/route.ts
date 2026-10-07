import { type NextRequest } from "next/server";
import { bookingErrorResponse } from "@/lib/booking-errors";
import { loadPublicRestaurant } from "@/lib/public-restaurant";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;

  const restaurant = await loadPublicRestaurant(slug);
  if (!restaurant) {
    return bookingErrorResponse("RESTAURANT_NOT_FOUND", 404, "de");
  }

  return Response.json(restaurant);
}
