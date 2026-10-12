/**
 * The query parameter the confirmation link adds to /my when it dropped the
 * password chosen before the address was proven (lib/guest-auth.ts,
 * markEmailProven). /my shows a notice once and removes it (S2LO-2).
 */
export const PASSWORD_DROPPED_KEY = "notice";
export const PASSWORD_DROPPED_VALUE = "password-dropped";
export const PASSWORD_DROPPED_PARAM = `${PASSWORD_DROPPED_KEY}=${PASSWORD_DROPPED_VALUE}`;
