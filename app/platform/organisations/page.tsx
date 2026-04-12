import { Building2, Plus, Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import { platformOrgs, platformRestaurants, type PlatformPlan } from "@/lib/mock-platform-data";

const planConfig: Record<PlatformPlan, { label: string; class: string }> = {
  starter: { label: "Starter", class: "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)]" },
  pro:     { label: "Pro",     class: "bg-[var(--color-tertiary-container)] text-[var(--color-tertiary)]" },
  kette:   { label: "Kette",   class: "bg-[var(--color-primary)]/10 text-[var(--color-primary)]" },
};

export default function OrganisationsPage() {
  return (
    <div className="flex-1 flex flex-col">
      <header className="flex items-center justify-between px-8 py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <div>
          <h1 className="font-display text-xl font-semibold text-[var(--color-on-surface)]">Organisationen</h1>
          <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">{platformOrgs.length} Org-Accounts</p>
        </div>
        <Button size="sm" variant="primary">
          <Plus className="w-3.5 h-3.5" />
          Organisation erstellen
        </Button>
      </header>

      <main className="flex-1 px-8 py-8">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {platformOrgs.map((org) => {
            const restaurants = platformRestaurants.filter((r) => r.orgId === org.id);
            const totalRes = restaurants.reduce((s, r) => s + r.reservationsThisMonth, 0);
            const cfg = planConfig[org.plan];
            return (
              <div
                key={org.id}
                className="bg-[var(--color-surface-container-lowest)] rounded-lg overflow-hidden cursor-pointer hover:shadow-lg transition-shadow"
                style={{ boxShadow: "var(--shadow-ambient)" }}
              >
                {/* Card header */}
                <div className="px-6 pt-5 pb-4 border-b border-[var(--color-surface-container)]">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-lg bg-[var(--color-surface-container-low)] flex items-center justify-center flex-shrink-0">
                        <Building2 className="w-5 h-5 text-[var(--color-on-surface-variant)]" />
                      </div>
                      <div>
                        <p className="font-display text-base font-semibold text-[var(--color-on-surface)]">{org.name}</p>
                        <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">{org.billingEmail}</p>
                      </div>
                    </div>
                    <span className={`text-xs font-bold uppercase tracking-[0.05em] px-2 py-0.5 rounded-sm flex-shrink-0 ${cfg.class}`}>
                      {cfg.label}
                    </span>
                  </div>
                </div>

                {/* Stats */}
                <div className="px-6 py-4 grid grid-cols-3 gap-4 border-b border-[var(--color-surface-container-low)]">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">Restaurants</p>
                    <p className="font-display text-xl font-semibold text-[var(--color-on-surface)] mt-0.5">{org.restaurantCount}</p>
                  </div>
                  <div>
                    <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">Res. / Monat</p>
                    <p className="font-display text-xl font-semibold text-[var(--color-on-surface)] mt-0.5">{totalRes}</p>
                  </div>
                  <div>
                    <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">Erstellt</p>
                    <p className="text-sm text-[var(--color-on-surface)] mt-1">{org.createdAt}</p>
                  </div>
                </div>

                {/* Restaurant list */}
                <div className="px-6 py-3 space-y-1">
                  {restaurants.map((r) => (
                    <div key={r.id} className="flex items-center gap-2.5 py-1.5">
                      <Store className="w-3.5 h-3.5 text-[var(--color-outline)] flex-shrink-0" />
                      <p className="text-sm text-[var(--color-on-surface)] flex-1 truncate">{r.name}</p>
                      <span className="text-xs text-[var(--color-on-surface-variant)]">{r.city}</span>
                      <span
                        className={`w-2 h-2 rounded-full flex-shrink-0 ${r.status === "active" ? "bg-[var(--color-status-confirmed)]" : r.status === "suspended" ? "bg-[var(--color-status-no-show)]" : "bg-[var(--color-status-pending)]"}`}
                      />
                    </div>
                  ))}
                </div>
              </div>
            );
          })}

          {/* Add org card */}
          <button className="rounded-lg p-8 border-2 border-dashed border-[var(--color-outline-variant)] flex flex-col items-center justify-center gap-2 text-[var(--color-on-surface-variant)] hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] transition-colors min-h-[200px]">
            <Plus className="w-6 h-6" />
            <span className="text-sm font-bold uppercase tracking-[0.05em]">Organisation hinzufügen</span>
          </button>
        </div>
      </main>
    </div>
  );
}
