/**
 * The language of one booking.
 *
 * A restaurant has a booking language, but a guest can book in the other one
 * (`/embed?lang=en`, the language setting of the WordPress plugin). The form
 * sends its language, the booking keeps it (`lang` on a reservation, an event
 * sign-up and an activity booking), and everything the guest is told about
 * that booking later is in it: every mail, the errors of the pages a mail
 * links to, and the pages themselves (the links carry `lang`).
 *
 * A booking without a language (staff entered it, or it is older than the
 * column) follows the restaurant, as all of them did before.
 *
 * No imports on purpose: routes, the mail helpers and the cron all use it.
 */

export type GuestLang = "de" | "en";

/** "de" | "en" when the value is one of them, else null. */
export function storedGuestLang(value: unknown): GuestLang | null {
  return value === "de" || value === "en" ? value : null;
}

/**
 * The language for a booking: its own, else the restaurant's
 * (`restaurants.bookingLanguage`), else German.
 */
export function guestLangOf(
  booking: { lang?: string | null } | null | undefined,
  restaurantLanguage: string | null | undefined,
): GuestLang {
  return storedGuestLang(booking?.lang) ?? (restaurantLanguage === "en" ? "en" : "de");
}

/**
 * A link to a guest page (manage, verify) with the booking's language, so
 * the page opens in the language of the mail. Unchanged for a booking
 * without a language: the page then follows the restaurant.
 */
export function withGuestLang<T extends string | null | undefined>(
  url: T,
  booking: { lang?: string | null } | null | undefined,
): T {
  const lang = storedGuestLang(booking?.lang);
  if (!url || !lang) return url;
  return `${url}${url.includes("?") ? "&" : "?"}lang=${lang}` as T;
}
