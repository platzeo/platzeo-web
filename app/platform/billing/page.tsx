import { TrendingUp, CreditCard, DollarSign, Store } from "lucide-react";
import { StatCard } from "@/components/admin/stat-card";
import { platformRestaurants, platformStats, type PlatformPlan } from "@/lib/mock-platform-data";

const planConfig: Record<PlatformPlan, { label: string; price: number; class: string }> = {
  starter: { label: "Starter", price: 29,  class: "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)]" },
  pro:     { label: "Pro",     price: 79,  class: "bg-[var(--color-tertiary-container)] text-[var(--color-tertiary)]" },
  kette:   { label: "Kette",   price: 199, class: "bg-[var(--color-primary)]/10 text-[var(--color-primary)]" },
};

const planGroups = (["starter", "pro", "kette"] as PlatformPlan[]).map((plan) => {
  const rests = platformRestaurants.filter((r) => r.plan === plan && r.status === "active");
  return { plan, count: rests.length, mrr: rests.length * planConfig[plan].price };
});
const totalMrr = planGroups.reduce((s, g) => s + g.mrr, 0);

export default function BillingPage() {
  return (
    <div className="flex-1 flex flex-col">
      <header className="px-8 py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <h1 className="font-display text-xl font-semibold text-[var(--color-on-surface)]">Billing</h1>
        <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">Plattform-Umsatz und Abonnements</p>
      </header>

      <main className="flex-1 px-8 py-8 space-y-8">
        {/* Stats */}
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
          <StatCard label="MRR"              value={`€${totalMrr.toLocaleString("de")}`} sub="monatlich wiederkehrend" icon={DollarSign}  accent="primary" />
          <StatCard label="ARR (Hochrechnung)" value={`€${(totalMrr * 12).toLocaleString("de")}`} sub="annualisiert"   icon={TrendingUp} accent="primary" />
          <StatCard label="Zahlende Accounts"  value={platformStats.activeRestaurants}    sub="aktive Restaurants"     icon={Store}       accent="tertiary" />
          <StatCard label="Trials laufend"      value={platformStats.trialRestaurants}    sub="kostenlose Phase"       icon={CreditCard}  accent="warning" />
        </div>

        {/* Plan breakdown */}
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg overflow-hidden" style={{ boxShadow: "var(--shadow-ambient)" }}>
          <div className="px-6 py-4 border-b border-[var(--color-surface-container)]">
            <h2 className="font-display text-base font-semibold text-[var(--color-on-surface)]">Plan-Aufschlüsselung</h2>
          </div>
          <div className="divide-y divide-[var(--color-surface-container-low)]">
            {planGroups.map(({ plan, count, mrr }) => {
              const cfg = planConfig[plan];
              const pct = totalMrr > 0 ? Math.round((mrr / totalMrr) * 100) : 0;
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
                    <p className="font-display text-lg font-semibold text-[var(--color-on-surface)]">€{mrr.toLocaleString("de")}</p>
                    <p className="text-xs text-[var(--color-on-surface-variant)]">/ Monat</p>
                  </div>
                </div>
              );
            })}
            {/* Total */}
            <div className="px-6 py-4 flex items-center justify-between bg-[var(--color-surface-container-low)]">
              <span className="text-sm font-semibold text-[var(--color-on-surface)]">Gesamt MRR</span>
              <p className="font-display text-xl font-bold text-[var(--color-primary)]">€{totalMrr.toLocaleString("de")}</p>
            </div>
          </div>
        </div>

        {/* Per-restaurant billing table */}
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg overflow-hidden" style={{ boxShadow: "var(--shadow-ambient)" }}>
          <div className="px-6 py-4 border-b border-[var(--color-surface-container)]">
            <h2 className="font-display text-base font-semibold text-[var(--color-on-surface)]">Alle Abonnements</h2>
          </div>
          <div className="grid grid-cols-[1fr_100px_110px_130px] px-6 py-3 border-b border-[var(--color-surface-container)]">
            {["Restaurant", "Plan", "Betrag", "Status"].map((h) => (
              <span key={h} className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">{h}</span>
            ))}
          </div>
          {platformRestaurants.map((r) => {
            const cfg = planConfig[r.plan];
            const isPaying = r.status === "active";
            return (
              <div key={r.id} className="grid grid-cols-[1fr_100px_110px_130px] px-6 py-3.5 border-b border-[var(--color-surface-container-low)] last:border-0 hover:bg-[var(--color-surface-container-low)] transition-colors">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">{r.name}</p>
                  <p className="text-xs text-[var(--color-on-surface-variant)] truncate">{r.city}</p>
                </div>
                <div className="self-center">
                  <span className={`text-xs font-bold uppercase tracking-[0.05em] px-2 py-0.5 rounded-sm ${cfg.class}`}>{cfg.label}</span>
                </div>
                <p className="self-center text-sm font-medium text-[var(--color-on-surface)]">
                  {isPaying ? `€${cfg.price}/Mo.` : "-"}
                </p>
                <div className="self-center">
                  {r.status === "active" ? (
                    <span className="text-xs font-bold text-[var(--color-status-confirmed)] uppercase">Aktiv</span>
                  ) : r.status === "trial" ? (
                    <span className="text-xs font-bold text-[var(--color-status-pending)] uppercase">Trial bis {r.trialEndsAt}</span>
                  ) : r.status === "suspended" ? (
                    <span className="text-xs font-bold text-[var(--color-status-no-show)] uppercase">Gesperrt</span>
                  ) : (
                    <span className="text-xs text-[var(--color-outline)] italic">Einrichtung</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </main>
    </div>
  );
}
