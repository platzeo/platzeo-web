/**
 * The sentence a guest agreed to, as it stood next to the box (MF-13). It is
 * stored with the consent (guests.marketing_consent_text, loyalty_cards.
 * consent_text, migration 0069) because the restaurant can change its own
 * wording at any time, and the consent was given to the words shown then.
 *
 * Each function returns exactly what the form shows: the restaurant's own
 * text when it has one, otherwise the default sentence in the form's
 * language (components/booking/booking-form.tsx, components/loyalty/
 * loyalty-signup-form.tsx).
 */
import { getBookingStrings } from "@/lib/booking-i18n";
import { getLoyaltyStrings, type GuestLang } from "@/lib/loyalty/guest-i18n";

/** The newsletter box of the booking form. */
export function newsletterConsentText(newsletterLabel: string | null | undefined, lang: string | null | undefined): string {
  return newsletterLabel?.trim() ? newsletterLabel : getBookingStrings(lang).newsletterDefault;
}

/** The consent box of the public loyalty sign-up. */
export function loyaltyConsentText(signupConsentText: string | null | undefined, lang: GuestLang): string {
  return signupConsentText?.trim() || getLoyaltyStrings(lang).consentDefault;
}

/**
 * What staff confirm when they issue a card in the admin: the label of the
 * switch on the issue form (app/admin/loyalty/_components/issue-tab.tsx).
 */
export const STAFF_LOYALTY_CONSENT_TEXT = "Der Gast hat der Treuekarte zugestimmt.";
