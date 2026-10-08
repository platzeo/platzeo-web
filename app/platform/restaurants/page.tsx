"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import {
  Plus,
  Store,
  TrendingUp,
  CalendarDays,
  Clock,
  ExternalLink,
  Search,
  Loader2,
} from "lucide-react";
import { StatCard } from "@/components/admin/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { PLANS as PLAN_DEFS } from "@/lib/billing/plans";

type PlatformPlan = "starter" | "pro" | "kette";
type RestaurantStatus = "active" | "trial" | "suspended" | "setup";

const planConfig: Record<PlatformPlan, { label: string; class: string }> = {
  starter: { label: PLAN_DEFS.starter.name, class: "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)]" },
  pro:     { label: PLAN_DEFS.pro.name, class: "bg-[var(--color-tertiary-container)] text-[var(--color-tertiary)]" },
  kette:   { label: PLAN_DEFS.kette.name, class: "bg-[var(--color-primary)]/10 text-[var(--color-primary)]" },
};

const statusConfig: Record<RestaurantStatus, { label: string; dot: string }> = {
  active:    { label: "Aktiv",      dot: "bg-[var(--color-status-confirmed)]" },
  trial:     { label: "Trial",      dot: "bg-[var(--color-status-pending)]" },
  setup:     { label: "Einrichtung",dot: "bg-[var(--color-status-seated)]" },
  suspended: { label: "Gesperrt",   dot: "bg-[var(--color-status-no-show)]" },
};

function PlanBadge({ plan }: { plan: PlatformPlan }) {
  const cfg = planConfig[plan];
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-xs font-bold uppercase tracking-[0.05em] rounded-sm ${cfg.class}`}>
      {cfg.label}
    </span>
  );
}

function StatusCell({ status }: { status: RestaurantStatus }) {
  const cfg = statusConfig[status];
  return (
    <div className="flex items-center gap-2">
      <span className={`w-2 h-2 rounded-full flex-shrink-0 ${cfg.dot}`} />
      <span className="text-sm text-[var(--color-on-surface-variant)]">{cfg.label}</span>
    </div>
  );
}

export default function PlatformRestaurantsPage() {
  const [restaurants, setRestaurants] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const data = await api.platform.getRestaurants();
        if (!cancelled) setRestaurants(data || []);
      } catch (err: any) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, []);

  const stats = {
    totalRestaurants: restaurants.length,
    activeRestaurants: restaurants.filter((r) => r.status === "active").length,
    trialRestaurants: restaurants.filter((r) => r.status === "trial").length,
    totalReservations: restaurants.reduce((s, r) => s + (r.reservationCount || 0), 0),
  };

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

  return (
    <div className="flex-1 flex flex-col">
      {/* Header */}
      <header className="flex items-center justify-between pl-14 pr-4 md:px-8 py-4 sm:py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <div>
          <h1 className="font-display text-xl font-semibold text-[var(--color-on-surface)]">Restaurants</h1>
          <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
            {stats.totalRestaurants} Restaurants auf der Plattform
          </p>
        </div>
        <Link href="/platform/restaurants/new">
          <Button size="sm" variant="primary">
            <Plus className="w-3.5 h-3.5" />
            Restaurant erstellen
          </Button>
        </Link>
      </header>

      <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 space-y-6 sm:space-y-8">
        {/* Stats */}
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
          <StatCard label="Restaurants gesamt" value={stats.totalRestaurants}   sub="auf der Plattform"         icon={Store}        accent="primary" />
          <StatCard label="Aktive Restaurants"  value={stats.activeRestaurants}  sub="zahlen & aktiv nutzend"   icon={TrendingUp}   accent="primary" />
          <StatCard label="Trials laufend"      value={stats.trialRestaurants}   sub="in 14-Tage-Testphase"     icon={Clock}        accent="warning" />
          <StatCard label="Reservierungen gesamt" value={stats.totalReservations.toLocaleString("de")} sub="alle Restaurants" icon={CalendarDays} accent="tertiary" />
        </div>

        {/* Table */}
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg overflow-hidden" style={{ boxShadow: "var(--shadow-ambient)" }}>
          <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--color-surface-container)]">
            <h2 className="font-display text-base font-semibold text-[var(--color-on-surface)]">Alle Restaurants</h2>
            <div className="flex items-center gap-2 bg-[var(--color-surface-container-low)] rounded-md px-3 h-8 border border-[var(--color-surface-container-high)] w-56">
              <Search className="w-3.5 h-3.5 text-[var(--color-outline)] flex-shrink-0" />
              <input
                placeholder="Suchen…"
                className="flex-1 text-xs bg-transparent outline-none text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)]"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
          <div className="grid grid-cols-[1fr_120px_100px_110px_130px_90px_56px] px-6 py-3 border-b border-[var(--color-surface-container)] min-w-[700px]">
            {["Restaurant", "Stadt", "Plan", "Status", "Organisation", "Res.", ""].map((h) => (
              <span key={h} className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
                {h}
              </span>
            ))}
          </div>

          {restaurants.map((r) => (
            <div
              key={r.id}
              className="grid grid-cols-[1fr_120px_100px_110px_130px_90px_56px] px-6 py-4 border-b border-[var(--color-surface-container-low)] last:border-0 hover:bg-[var(--color-surface-container-low)] transition-colors group min-w-[700px]"
            >
              <div className="min-w-0 flex items-center gap-3">
                <div className="w-7 h-7 rounded-md bg-[var(--color-surface-container-high)] flex items-center justify-center flex-shrink-0 overflow-hidden">
                  {r.logoUrl ? (
                    <img src={r.logoUrl} alt={r.name} className="w-full h-full object-cover" />
                  ) : (
                    <Store className="w-3.5 h-3.5 text-[var(--color-outline)]" />
                  )}
                </div>
                <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">{r.name}</p>
                </div>
                <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5 truncate">
                  {r.slug}.platzeo.de
                </p>
                </div>
              </div>
              <span className="self-center text-sm text-[var(--color-on-surface-variant)]">{r.city}</span>
              <div className="self-center"><PlanBadge plan={r.plan} /></div>
              <div className="self-center"><StatusCell status={r.status} /></div>
              <div className="self-center">
                {r.orgName ? (
                  <span className="text-xs text-[var(--color-on-surface-variant)] truncate block">{r.orgName}</span>
                ) : (
                  <span className="text-xs text-[var(--color-outline)] italic">Einzelbetrieb</span>
                )}
              </div>
              <div className="self-center">
                <span className="font-display text-sm font-semibold text-[var(--color-on-surface)]">
                  {(r.reservationCount || 0).toLocaleString("de")}
                </span>
              </div>
              <div className="self-center flex items-center gap-1 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                <Link
                  href={`/platform/restaurants/${r.id}`}
                  className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors"
                  title="Details"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>
          ))}
          </div>
        </div>

        <p className="text-xs text-[var(--color-on-surface-variant)]">
          {restaurants.length} Restaurants
        </p>
      </main>
    </div>
  );
}
