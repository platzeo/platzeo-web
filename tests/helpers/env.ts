/**
 * Addresses of the test environment. The values live in
 * scripts/test-env.mjs, shared with the scripts that start the test server.
 */
import {
  FAKE_DNS_PORT,
  FAKE_GLITCHTIP_PORT,
  FAKE_SEVEN_PORT,
  FAKE_SEVEN_SIGNING_KEY,
  FAKE_NEWSLETTER_PORT,
  FAKE_ZAMMAD_PORT,
  FAKE_ZAMMAD_TOKEN,
  MAILPIT_URL,
  TEST_DATABASE_URL,
  TEST_DB_NAME,
  TEST_HOST,
  TEST_MAIL_DOMAIN,
  TEST_ORIGIN,
  TEST_PORT,
} from "../../scripts/test-env.mjs";

export {
  FAKE_DNS_PORT,
  FAKE_GLITCHTIP_PORT,
  FAKE_SEVEN_PORT,
  FAKE_SEVEN_SIGNING_KEY,
  FAKE_NEWSLETTER_PORT,
  FAKE_ZAMMAD_PORT,
  FAKE_ZAMMAD_TOKEN,
  MAILPIT_URL,
  TEST_DATABASE_URL,
  TEST_DB_NAME,
  TEST_HOST,
  TEST_MAIL_DOMAIN,
  TEST_ORIGIN,
  TEST_PORT,
};

/** `<slug>.localhost:3200`, the Host header of a restaurant's own site. */
export function tenantHost(slug: string): string {
  return `${slug}.${TEST_HOST}`;
}

/** Tenant origin for a browser. Node cannot resolve `*.localhost`; from Node
 *  use `tenantRequest` in http.ts instead. */
export function tenantOrigin(slug: string): string {
  return `http://${tenantHost(slug)}`;
}

/** Absolute URL of a path on a restaurant's own site, for a browser. */
export function tenantUrl(slug: string, path = "/"): string {
  return `${tenantOrigin(slug)}${path}`;
}

let counter = 0;

/** Short id that is unique across workers and runs. */
export function uniqueId(): string {
  counter += 1;
  return `${Date.now().toString(36)}${process.pid.toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** A slug no other test uses, e.g. `bistro-m1abc…`. */
export function uniqueSlug(prefix = "t"): string {
  return `${prefix}-${uniqueId()}`;
}

/** An address in the test mail domain that no other test uses. */
export function uniqueEmail(prefix = "user"): string {
  return `${prefix}-${uniqueId()}@${TEST_MAIL_DOMAIN}`;
}
