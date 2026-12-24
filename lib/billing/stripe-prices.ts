/**
 * Which Stripe price is which. Prices are created once by
 * `scripts/stripe-setup.mjs` with fixed lookup keys.
 *
 * Reading (webhook): a price in an event payload is recognised by its lookup
 * key, else by a price id pinned in the environment, else by its metadata.
 * No network call.
 *
 * Writing (checkout, plan change): the price id comes from the environment
 * when pinned there, otherwise from one `prices.list` call by lookup key,
 * cached for ten minutes.
 */
import type Stripe from "stripe";
import { LOYALTY_ADDON, PLAN_LIST, RESERVATION_PACK, SMS_PACK, isPlanId, type PlanId } from "./plans";

export type PriceRole =
  | { kind: "plan"; plan: PlanId }
  | { kind: "addon"; addon: "loyalty" }
  | { kind: "pack" };

export interface PriceLike {
  id?: string | null;
  lookup_key?: string | null;
  metadata?: Record<string, string> | null;
}

const PRICE_SOURCES: { lookupKey: string; env: string; role: PriceRole }[] = [
  ...PLAN_LIST.map((p) => ({
    lookupKey: p.lookupKey,
    env: p.priceEnv,
    role: { kind: "plan", plan: p.id } as PriceRole,
  })),
  { lookupKey: LOYALTY_ADDON.lookupKey, env: LOYALTY_ADDON.priceEnv, role: { kind: "addon", addon: "loyalty" } },
  { lookupKey: RESERVATION_PACK.lookupKey, env: RESERVATION_PACK.priceEnv, role: { kind: "pack" } },
  { lookupKey: SMS_PACK.lookupKey, env: SMS_PACK.priceEnv, role: { kind: "pack" } },
];

export const ALL_LOOKUP_KEYS = PRICE_SOURCES.map((s) => s.lookupKey);

/** What a price from an event payload stands for, or `null` when it is not ours. */
export function classifyPrice(price: PriceLike | null | undefined): PriceRole | null {
  if (!price) return null;
  if (price.lookup_key) {
    const byKey = PRICE_SOURCES.find((s) => s.lookupKey === price.lookup_key);
    if (byKey) return byKey.role;
  }
  if (price.id) {
    const byEnv = PRICE_SOURCES.find((s) => !!process.env[s.env] && process.env[s.env] === price.id);
    if (byEnv) return byEnv.role;
  }
  const meta = price.metadata ?? {};
  if (meta.kind === "plan" && isPlanId(meta.plan)) return { kind: "plan", plan: meta.plan };
  if (meta.kind === "addon" && meta.addon === "loyalty") return { kind: "addon", addon: "loyalty" };
  if (meta.kind === "pack") return { kind: "pack" };
  return null;
}

let cache: { at: number; ids: Map<string, string> } | null = null;
const CACHE_MS = 10 * 60_000;

/** For tests. */
export function clearPriceCache(): void {
  cache = null;
}

/** Stripe price id for one of our lookup keys. Throws when the price does not exist. */
export async function priceIdFor(stripe: Stripe, lookupKey: string): Promise<string> {
  const source = PRICE_SOURCES.find((s) => s.lookupKey === lookupKey);
  if (!source) throw new Error(`unknown price lookup key ${lookupKey}`);
  const pinned = process.env[source.env];
  if (pinned) return pinned;

  if (!cache || Date.now() - cache.at > CACHE_MS) {
    const list = await stripe.prices.list({ lookup_keys: ALL_LOOKUP_KEYS, active: true, limit: 20 });
    const ids = new Map<string, string>();
    for (const price of list.data) {
      if (price.lookup_key) ids.set(price.lookup_key, price.id);
    }
    cache = { at: Date.now(), ids };
  }
  const id = cache.ids.get(lookupKey);
  if (!id) {
    throw new Error(
      `Stripe has no active price with lookup key ${lookupKey}. Run scripts/stripe-setup.mjs or set ${source.env}.`,
    );
  }
  return id;
}
