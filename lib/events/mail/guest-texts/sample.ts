/**
 * The mail as a guest would get it, for the preview and "Test an mich": the
 * same functions that build the real one, with a made-up guest.
 */
import { eq } from "drizzle-orm";
import { guestOrigin } from "@/lib/custom-domain/active";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { addDaysStr, todayStr } from "@/lib/dates";
import { bookingCancelledMail, bookingConfirmedMail, bookingReminderMail, type SendReservationEmailParams } from "@/lib/email";
import { reviewMail } from "@/lib/email/review";
import type { MailMessage } from "@/lib/email/transport";
import { formatRestaurantAddress } from "@/lib/restaurant-address";
import type { StoredOwnText } from "./store";

const DAYS_AHEAD = { confirmation: 7, reminder: 1, cancellation: 7, review: -1 } as const;

export async function sampleMail(restaurantId: string, text: StoredOwnText, to: string): Promise<MailMessage | null> {
  const [r] = await db.select().from(restaurants).where(eq(restaurants.id, restaurantId)).limit(1);
  if (!r) return null;
  // Every link leads to the restaurant's own page: there is no reservation behind it.
  const page = await guestOrigin(r.slug);
  const { mail, lang, above, below } = text;
  const params = {
    restaurantId,
    guestEmail: to,
    guestFirstName: "Anna",
    guestLastName: "Becker",
    restaurantName: r.name,
    restaurantAddress: formatRestaurantAddress(r.address, r.city),
    restaurantPhone: r.phone || "",
    restaurantEmail: r.email,
    date: addDaysStr(todayStr(), DAYS_AHEAD[mail]),
    time: "19:00",
    partySize: 4,
    lang,
    own: { above, below },
  } satisfies SendReservationEmailParams;
  switch (mail) {
    case "confirmation":
      return bookingConfirmedMail({ ...params, manageUrl: page, calendarLinks: { google: page, outlook: page, file: page } });
    case "reminder":
      return bookingReminderMail({ ...params, manageUrl: page, comingUrl: page });
    case "cancellation":
      return bookingCancelledMail(params);
    case "review":
      return reviewMail({
        ...params,
        to,
        guestName: "Anna Becker",
        restaurantPhone: r.phone,
        reviewUrl: page,
        endUrl: page,
      });
  }
}
