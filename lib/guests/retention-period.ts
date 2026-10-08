/**
 * Months after the last visit or booking until a guest's personal data is
 * anonymised (decision B20). The one place this number lives: the nightly
 * job (lib/guests/retention.ts), the help article and the privacy page all
 * read it from here.
 *
 * No imports, so pages and the documentation seed can use it.
 */
export const GUEST_RETENTION_MONTHS = 36;
