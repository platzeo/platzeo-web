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
/** An address (as a hash) an account signed in from (KNOWN_ADDRESS_MS in lib/api-rate-limit.ts). */
export const KNOWN_ADDRESS_DAYS = 90;
/** That a mail went out or did not, for guests and restaurants. */
export const MAIL_LOG_DAYS = 30;
/** Links, invitations and sessions after they were used or ran out. */
export const ACCOUNT_LINK_DAYS = 30;
/** A sign-up whose address was never confirmed. */
export const UNCONFIRMED_DAYS = 7;
/** What an import did, for undoing it. */
export const IMPORT_UNDO_DAYS = 7;
/** A guest is asked for a review once in this many days. */
export const REVIEW_PAUSE_DAYS = 90;
/** What it takes to empty the wallet passes of a deleted loyalty card. */
export const WALLET_PASS_DAYS = 30;
/** The web server's log. Set on the server: no test can see it. */
export const SERVER_LOG_DAYS = 30;
/** Error reports. Set in the error tracker: no test can see it. */
export const ERROR_REPORT_DAYS = 90;
