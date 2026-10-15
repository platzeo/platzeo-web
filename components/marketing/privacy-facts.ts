/**
 * The storage periods the privacy page (app/datenschutz/page.tsx) quotes,
 * in the units it quotes them in. No imports: the modules that enforce
 * these periods open a database connection, which a static page must not
 * pull in. tests/unit/marketing-site.test.ts compares every number here
 * with the constant the code enforces, so the page cannot drift from it.
 */

/** Activity log: entries about reservations, guests, events, activities, loyalty. */
export const AUDIT_GUEST_MONTHS = 12;
/** Activity log: settings, team, devices, integrations, billing, access rights. */
export const AUDIT_BUSINESS_MONTHS = 24;
/** Activity log: sign-ins and failed sign-in attempts. */
export const AUDIT_SIGNIN_DAYS = 90;
/** Log of webhook deliveries, including the bodies that were sent. */
export const WEBHOOK_LOG_DAYS = 30;
/** Push notifications waiting to be sent, and the record of sent ones. */
export const PUSH_LOG_DAYS = 7;
/** Events received from the payment provider. */
export const STRIPE_EVENT_DAYS = 90;
/** Session of a guest account and of the dashboard. */
export const SESSION_DAYS = 30;
/** Events of the booking form's usage statistics (lib/analytics/booking-events-retention.ts). */
export const BOOKING_EVENTS_MONTHS = 13;
