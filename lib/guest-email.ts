/**
 * The e-mail check of the guest forms: the rule the server applies (zod's),
 * without loading zod and the schemas of the whole admin on the booking page.
 * tests/unit/guest-email.test.ts keeps the two the same.
 */
export const EMAIL_PATTERN =
  /^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/;

export const isEmail = (value: string) => value.length <= 254 && EMAIL_PATTERN.test(value);
