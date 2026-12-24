/** A restaurant's own name for its booking page, without DNS. */
import { CERTIFICATE_SECRET } from "../../scripts/test-env.mjs";
import { db, schema } from "./db";
import { TEST_PORT, uniqueId } from "./env";
import { request, type TestResponse } from "./http";

/** Names below this one lead a test browser to the test server (custom-domain.spec.ts). */
export const OWN_DOMAINS = "eigene.test";

export const ownDomain = () => `reservierung-${uniqueId()}.${OWN_DOMAINS}`;
export const ownHost = (name: string) => `${name}:${TEST_PORT}`;
export const ownUrl = (name: string, path = "/") => `http://${ownHost(name)}${path}`;

export function certificates(result?: Record<string, unknown>, secret = CERTIFICATE_SECRET): Promise<TestResponse> {
  return request("/api/custom-domains/certificates", { bearer: secret, ...(result ? { json: result } : {}) });
}

export const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

/** The name is active for the restaurant, as after its DNS entry and its certificate. */
export async function giveOwnDomain(restaurantId: string, name = ownDomain()): Promise<string> {
  await db
    .insert(schema.customDomains)
    .values({ name, restaurantId, targetCode: uniqueId().slice(-10), state: "certificate", nextCheckAt: new Date(Date.now() + 86_400_000) });
  const res = await certificates({ name, ok: true, expiresAt: inDays(90) });
  if (res.status !== 200) throw new Error(`The certificate route answered ${res.status}: ${res.body}`);
  return name;
}
