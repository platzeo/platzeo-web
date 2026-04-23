"use client";

import { useState, useEffect } from "react";
import { TrendingUp, CreditCard, DollarSign, Store, Loader2, ExternalLink } from "lucide-react";
import { StatCard } from "@/components/admin/stat-card";
import { api } from "@/lib/api";

type PlatformPlan = "starter" | "pro" | "kette";

const planConfig: Record<PlatformPlan, { label: string; class: string }> = {
  starter: { label: "Starter", class: "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)]" },
  pro:     { label: "Pro",     class: "bg-[var(--color-tertiary-container)] text-[var(--color-tertiary)]" },
  kette:   { label: "Max",     class: "bg-[var(--color-primary)]/10 text-[var(--color-primary)]" },
};

const PLAN_ORDER: PlatformPlan[] = ["starter", "pro", "kette"];

export default function BillingPage() {
  const [billing, setBilling] = useState<any>(null);
  const [restaurants, setRestaurants] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const [b, r] = await Promise.all([
          api.platform.getBilling(),
          api.platform.getRestaurants(),
        ]);
        if (!cancelled) {
          setBilling(b);
          setRestaurants(r || []);
        }
      } catch (err: any) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, []);

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <p className="text-sm text-[var(--color-error)]">{error}</p>
      </div>
    );
  }

  const mrr = billing?.mrr ?? 0;
  const plans = billing?.plans ?? {};
  const totalActive = billing?.totalActiveRestaurants ?? 0;
  const trialCount = restaurants.filter((r) => r.status === "trial").length;
  const stripeSubs: any[] = billing?.stripeSubscriptions ?? [];

  // Build a map of Stripe subscription status by customer ID
  const stripeStatusByCustomer = new Map<string, { status: string; cancelAtPeriodEnd: boolean }>();
  for (const sub of stripeSubs) {
    stripeStatusByCustomer.set(sub.customerId, {
      status: sub.status,
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
    });
  }

  const planGroups = PLAN_ORDER.map((plan) => {
    const info = plans[plan];
    return {
      plan,
      count: info?.count ?? 0,
      revenue: info?.revenue ?? 0,
      pricePerUnit: info?.pricePerUnit ?? 0,
    };
  });

  return (
    <div className="flex-1 flex flex-col">
      <header className="pl-14 pr-4 md:px-8 py-4 sm:py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <h1 className="font-display text-lg sm:text-xl font-semibold text-[var(--color-on-surface)]">Billing</h1>
        <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">Plattform-Umsatz und Abonnements</p>
      </header>

      <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 space-y-6 sm:space-y-8">
        {/* Stats */}
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
          <StatCard label="MRR"                value={`\u20AC${mrr.toLocaleString("de")}`}             sub="monatlich wiederkehrend" icon={DollarSign}  accent="primary" />
          <StatCard label="ARR (Hochrechnung)" value={`\u20AC${(mrr * 12).toLocaleString("de")}`}     sub="annualisiert"            icon={TrendingUp}  accent="primary" />
          <StatCard label="Zahlende Accounts"  value={totalActive}                                     sub="aktive Restaurants"      icon={Store}       accent="tertiary" />
          <StatCard label="Trials laufend"     value={trialCount}                                      sub="kostenlose Phase"        icon={CreditCard}  accent="warning" />
        </div>

        {/* Plan breakdown */}
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg overflow-hidden" style={{ boxShadow: "var(--shadow-ambient)" }}>
          <div className="px-6 py-4 border-b border-[var(--color-surface-container)]">
            <h2 className="font-display text-base font-semibold text-[var(--color-on-surface)]">Plan-Aufschlüsselung</h2>
          </div>
          <div className="divide-y divide-[var(--color-surface-container-low)]">
            {planGroups.map(({ plan, count, revenue }) => {
              const cfg = planConfig[plan];
              const pct = mrr > 0 ? Math.round((revenue / mrr) * 100) : 0;
              return (
                <div key={plan} className="px-6 py-5 flex items-center gap-6">
                  <span className={`text-xs font-bold uppercase tracking-[0.05em] px-2 py-0.5 rounded-sm w-20 text-center ${cfg.class}`}>
                    {cfg.label}
                  </span>
                  <div className="flex-1">
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-sm text-[var(--color-on-surface-variant)]">{count} aktive Restaurants</span>
                      <span className="text-xs text-[var(--color-on-surface-variant)]">{pct}%</span>
                    </div>
                    <div className="h-1.5 bg-[var(--color-surface-container)] rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full gradient-primary"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                  <div className="text-right w-28">
                    <p className="font-display text-lg font-semibold text-[var(--color-on-surface)]">{`\u20AC${revenue.toLocaleString("de")}`}</p>
                    <p className="text-xs text-[var(--color-on-surface-variant)]">/ Monat</p>
                  </div>
                </div>
              );
            })}
            {/* Total */}
            <div className="px-6 py-4 flex items-center justify-between bg-[var(--color-surface-container-low)]">
              <span className="text-sm font-semibold text-[var(--color-on-surface)]">Gesamt MRR</span>
              <p className="font-display text-xl font-bold text-[var(--color-primary)]">{`\u20AC${mrr.toLocaleString("de")}`}</p>
            </div>
          </div>
        </div>

        {/* Per-restaurant billing table */}
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg overflow-hidden" style={{ boxShadow: "var(--shadow-ambient)" }}>
          <div className="px-6 py-4 border-b border-[var(--color-surface-container)]">
            <h2 className="font-display text-base font-semibold text-[var(--color-on-surface)]">Alle Abonnements</h2>
          </div>
          <div className="overflow-x-auto">
          <div className="grid grid-cols-[1fr_100px_110px_130px_40px] px-6 py-3 border-b border-[var(--color-surface-container)] min-w-[500px]">
            {["Restaurant", "Plan", "Betrag", "Status", ""].map((h) => (
              <span key={h} className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">{h}</span>
            ))}
          </div>
          {restaurants.map((r) => {
            const cfg = planConfig[r.plan as PlatformPlan] || planConfig.starter;
            const price = planGroups.find((g) => g.plan === r.plan)?.pricePerUnit ?? 0;
            const isPaying = r.status === "active";
            const stripeInfo = r.stripeCustomerId ? stripeStatusByCustomer.get(r.stripeCustomerId) : null;
            const isCancelling = stripeInfo?.cancelAtPeriodEnd;

            return (
              <div key={r.id} className="grid grid-cols-[1fr_100px_110px_130px_40px] px-6 py-3.5 border-b border-[var(--color-surface-container-low)] last:border-0 hover:bg-[var(--color-surface-container-low)] transition-colors min-w-[500px]">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">{r.name}</p>
                  <p className="text-xs text-[var(--color-on-surface-variant)] truncate">{r.city}</p>
                </div>
                <div className="self-center">
                  <span className={`text-xs font-bold uppercase tracking-[0.05em] px-2 py-0.5 rounded-sm ${cfg.class}`}>{cfg.label}</span>
                </div>
                <p className="self-center text-sm font-medium text-[var(--color-on-surface)]">
                  {isPaying ? `\u20AC${price}/Mo.` : "-"}
                </p>
                <div className="self-center">
                  {r.status === "active" ? (
                    <span className="text-xs font-bold text-[var(--color-status-confirmed)] uppercase">
                      {isCancelling ? "Kündigt" : "Aktiv"}
                    </span>
                  ) : r.status === "trial" ? (
                    <span className="text-xs font-bold text-[var(--color-status-pending)] uppercase">Trial</span>
                  ) : r.status === "suspended" ? (
                    <span className="text-xs font-bold text-[var(--color-status-no-show)] uppercase">Gesperrt</span>
                  ) : (
                    <span className="text-xs text-[var(--color-outline)] italic">Einrichtung</span>
                  )}
                </div>
                <div className="self-center">
                  {r.stripeCustomerId && (
                    <a
                      href={`https://dashboard.stripe.com/customers/${r.stripeCustomerId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[var(--color-on-surface-variant)] hover:text-[var(--color-primary)] transition-colors"
                      title="In Stripe öffnen"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
              </div>
            );
          })}
          </div>
        </div>
      </main>
    </div>
  );
}
