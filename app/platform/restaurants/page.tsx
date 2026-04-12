import Link from "next/link";
import {
  Plus,
  Store,
  TrendingUp,
  CalendarDays,
  Clock,
  ExternalLink,
  Search,
} from "lucide-react";
import { StatCard } from "@/components/admin/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  platformRestaurants,
  platformStats,
  type PlatformPlan,
  type RestaurantStatus,
} from "@/lib/mock-platform-data";

/* ── helpers ── */
const planConfig: Record<PlatformPlan, { label: string; class: string }> = {
  starter: { label: "Starter", class: "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)]" },
  pro:     { label: "Pro",     class: "bg-[var(--color-tertiary-container)] text-[var(--color-tertiary)]" },
  kette:   { label: "Kette",   class: "bg-[var(--color-primary)]/10 text-[var(--color-primary)]" },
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
  return (
    <div className="flex-1 flex flex-col">
      {/* Header */}
      <header className="flex items-center justify-between px-8 py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <div>
          <h1 className="font-display text-xl font-semibold text-[var(--color-on-surface)]">Restaurants</h1>
          <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
            {platformStats.totalRestaurants} Restaurants auf der Plattform
          </p>
        </div>
        <Link href="/platform/restaurants/new">
          <Button size="sm" variant="primary">
            <Plus className="w-3.5 h-3.5" />
            Restaurant erstellen
          </Button>
        </Link>
      </header>

      <main className="flex-1 px-8 py-8 space-y-8">
        {/* Stats */}
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
          <StatCard label="Restaurants gesamt" value={platformStats.totalRestaurants}   sub="auf der Plattform"         icon={Store}        accent="primary" />
          <StatCard label="Aktive Restaurants"  value={platformStats.activeRestaurants}  sub="zahlen & aktiv nutzend"   icon={TrendingUp}   accent="primary" />
          <StatCard label="Trials laufend"      value={platformStats.trialRestaurants}   sub="in 14-Tage-Testphase"     icon={Clock}        accent="warning" />
          <StatCard label="Reservierungen/Monat" value={platformStats.totalReservationsThisMonth.toLocaleString("de")} sub="dieser Monat gesamt" icon={CalendarDays} accent="tertiary" />
        </div>

        {/* Table */}
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg overflow-hidden" style={{ boxShadow: "var(--shadow-ambient)" }}>
          {/* Table toolbar */}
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

          {/* Column headers */}
          <div className="grid grid-cols-[1fr_120px_100px_110px_130px_90px_56px] px-6 py-3 border-b border-[var(--color-surface-container)]">
            {["Restaurant", "Stadt", "Plan", "Status", "Organisation", "Res. / Mo.", ""].map((h) => (
              <span key={h} className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
                {h}
              </span>
            ))}
          </div>

          {/* Rows */}
          {platformRestaurants.map((r) => (
            <div
              key={r.id}
              className="grid grid-cols-[1fr_120px_100px_110px_130px_90px_56px] px-6 py-4 border-b border-[var(--color-surface-container-low)] last:border-0 hover:bg-[var(--color-surface-container-low)] transition-colors group"
            >
              {/* Name */}
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">{r.name}</p>
                  {r.customDomain && (
                    <Badge variant="muted">{r.customDomain}</Badge>
                  )}
                </div>
                <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5 truncate">
                  {r.slug}.platzeo.de
                </p>
              </div>

              {/* City */}
              <span className="self-center text-sm text-[var(--color-on-surface-variant)]">{r.city}</span>

              {/* Plan */}
              <div className="self-center"><PlanBadge plan={r.plan} /></div>

              {/* Status */}
              <div className="self-center"><StatusCell status={r.status} /></div>

              {/* Org */}
              <div className="self-center">
                {r.orgName ? (
                  <span className="text-xs text-[var(--color-on-surface-variant)] truncate block">{r.orgName}</span>
                ) : (
                  <span className="text-xs text-[var(--color-outline)] italic">Einzelbetrieb</span>
                )}
              </div>

              {/* Reservations */}
              <div className="self-center">
                <span className="font-display text-sm font-semibold text-[var(--color-on-surface)]">
                  {r.reservationsThisMonth.toLocaleString("de")}
                </span>
              </div>

              {/* Actions */}
              <div className="self-center flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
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

        <p className="text-xs text-[var(--color-on-surface-variant)]">
          {platformRestaurants.length} Restaurants
        </p>
      </main>
    </div>
  );
}
