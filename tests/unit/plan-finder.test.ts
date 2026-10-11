/**
 * The plan finder on /tarif-finder. Every number is taken from
 * lib/billing/plans.ts, never typed here: the advice has to stay right when
 * a price, a quota, a restaurant limit or the pack changes.
 */
import { describe, expect, it } from "vitest";
import { LOYALTY_ADDON, PLAN_LIST, RESERVATION_PACK } from "@/lib/billing/plans";
import {
  QUESTIONS,
  TOO_MANY_RESTAURANTS,
  explain,
  needsFrom,
  parseAnswers,
  priceOption,
  recommend,
  type FinderNeeds,
  type QuestionId,
} from "@/lib/billing/plan-finder";

const maxRestaurants = Math.max(...PLAN_LIST.map((p) => p.restaurantLimit));
const byPrice = [...PLAN_LIST].sort((a, b) => a.priceCents - b.priceCents);
const smallest = byPrice[0];

function needs(overrides: Partial<FinderNeeds> = {}): FinderNeeds {
  return {
    restaurants: 1,
    normalMonth: 0,
    busyMonth: 0,
    busyMonths: 0,
    loyalty: false,
    ...overrides,
  };
}

/** Every combination of answers the finder can be given. */
function allAnswers(): Record<QuestionId, string>[] {
  let combos: Record<string, string>[] = [{}];
  for (const q of QUESTIONS) {
    combos = combos.flatMap((c) => q.options.map((o) => ({ ...c, [q.id]: o.id })));
  }
  return combos as Record<QuestionId, string>[];
}

describe("the questions", () => {
  it("offer every restaurant count a plan allows, and one more", () => {
    const q = QUESTIONS.find((x) => x.id === "restaurants")!;
    expect(q.options.map((o) => o.id)).toEqual([
      ...Array.from({ length: maxRestaurants }, (_, i) => String(i + 1)),
      TOO_MANY_RESTAURANTS,
    ]);
  });

  it("fit on one phone screen", () => {
    for (const q of QUESTIONS) expect(q.options.length, q.id).toBeLessThanOrEqual(6);
  });

  it("name the loyalty add-on with its price", () => {
    const hint = QUESTIONS.find((x) => x.id === "treue")!.hint!;
    expect(hint).toContain(LOYALTY_ADDON.name);
    expect(hint).toContain(String(LOYALTY_ADDON.priceCents / 100));
  });

  it("read only known answers from the address bar", () => {
    const params = new URLSearchParams("restaurants=1&woche=999&treue=ja&fremd=1");
    expect(parseAnswers((k) => params.get(k))).toEqual({ restaurants: "1", treue: "ja" });
  });
});

describe("the advice", () => {
  it("is the cheapest plan over a year that allows the restaurants", () => {
    for (const answers of allAnswers()) {
      const n = needsFrom(answers);
      const { best } = recommend(n);
      if (n.restaurants == null) {
        expect(best).toBeNull();
        continue;
      }
      expect(best, JSON.stringify(answers)).not.toBeNull();
      expect(best!.plan.restaurantLimit).toBeGreaterThanOrEqual(n.restaurants);
      for (const plan of PLAN_LIST.filter((p) => p.restaurantLimit >= n.restaurants!)) {
        expect(best!.yearCents).toBeLessThanOrEqual(priceOption(plan, n).yearCents);
      }
    }
  });

  it("needs no packs when the quota of the smallest plan is enough", () => {
    const quota = smallest.reservationQuota ?? 0;
    const { best } = recommend(needs({ normalMonth: quota, busyMonth: quota }));
    expect(best!.plan.id).toBe(smallest.id);
    expect(best!.packsPerYear).toBe(0);
    expect(best!.normalMonthCents).toBe(smallest.priceCents);
  });

  it("counts packs of the configured size, one more per started pack", () => {
    const quota = smallest.reservationQuota;
    if (quota == null) return;
    const option = priceOption(smallest, needs({ normalMonth: quota + 1, busyMonth: quota + 1 }));
    expect(option.packsNormalMonth).toBe(1);
    expect(option.normalMonthCents).toBe(smallest.priceCents + RESERVATION_PACK.priceCents);
    const full = priceOption(
      smallest,
      needs({ normalMonth: quota + RESERVATION_PACK.size + 1, busyMonth: 0 }),
    );
    expect(full.packsNormalMonth).toBe(2);
  });

  it("buys packs for busy months only in those months", () => {
    const quota = smallest.reservationQuota;
    if (quota == null) return;
    const option = priceOption(
      smallest,
      needs({ normalMonth: quota, busyMonth: quota + 1, busyMonths: 3 }),
    );
    expect(option.packsNormalMonth).toBe(0);
    expect(option.packsPerYear).toBe(3);
  });

  it("adds the loyalty add-on to the month and the year", () => {
    const without = recommend(needs()).best!;
    const withLoyalty = recommend(needs({ loyalty: true })).best!;
    expect(withLoyalty.normalMonthCents - without.normalMonthCents).toBe(LOYALTY_ADDON.priceCents);
    expect(withLoyalty.yearCents - without.yearCents).toBe(LOYALTY_ADDON.priceCents * 12);
  });

  it("takes the plan without packs when the price is the same", () => {
    // A volume where a plan plus packs costs exactly what a bigger plan does.
    for (const small of PLAN_LIST) {
      const big = PLAN_LIST.find((p) => p.rank > small.rank && p.priceCents > small.priceCents);
      if (!big || small.reservationQuota == null) continue;
      const diff = big.priceCents - small.priceCents;
      if (diff % RESERVATION_PACK.priceCents !== 0) continue;
      const packs = diff / RESERVATION_PACK.priceCents;
      const volume = small.reservationQuota + packs * RESERVATION_PACK.size;
      if (big.reservationQuota != null && big.reservationQuota < volume) continue;
      const restaurants = Math.max(small.restaurantLimit, 1);
      const { best } = recommend(needs({ restaurants, normalMonth: volume, busyMonth: volume }));
      expect(best!.packsPerYear, `${small.id} vs ${big.id}`).toBe(0);
    }
  });

  it("says why when the restaurants rule out the cheaper plan", () => {
    const needsMore = byPrice.find((p) => p.restaurantLimit > smallest.restaurantLimit);
    if (!needsMore) return;
    const r = recommend(needs({ restaurants: smallest.restaurantLimit + 1 }));
    expect(r.ruledOutByRestaurants?.id).toBe(smallest.id);
    expect(explain(r).join(" ")).toContain(`mindestens ${r.best!.plan.name}`);
  });

  it("explains every result in the plan's own numbers", () => {
    for (const answers of allAnswers()) {
      const r = recommend(needsFrom(answers));
      if (!r.best) continue;
      const text = explain(r).join(" ");
      expect(text).toContain(String(r.needs.normalMonth));
      if (r.best.packsNormalMonth > 0) expect(text).toContain(String(r.best.plan.reservationQuota));
    }
  });
});
