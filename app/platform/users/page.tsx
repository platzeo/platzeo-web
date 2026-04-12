import { Plus, Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import { platformUsers } from "@/lib/mock-platform-data";

const roleConfig: Record<string, { label: string; class: string }> = {
  platform_admin:    { label: "Platform Admin",    class: "bg-[var(--color-primary)]/10 text-[var(--color-primary)]" },
  org_owner:         { label: "Org Owner",         class: "bg-[var(--color-tertiary-container)] text-[var(--color-tertiary)]" },
  restaurant_owner:  { label: "Restaurant Owner",  class: "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)]" },
  manager:           { label: "Manager",           class: "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)]" },
  host:              { label: "Host",              class: "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)]" },
};

function timeAgo(isoDate: string) {
  const diff = Date.now() - new Date(isoDate).getTime();
  const hours = Math.floor(diff / 3_600_000);
  if (hours < 1) return "Gerade eben";
  if (hours < 24) return `vor ${hours}h`;
  const days = Math.floor(hours / 24);
  return `vor ${days}d`;
}

export default function UsersPage() {
  return (
    <div className="flex-1 flex flex-col">
      <header className="flex items-center justify-between px-8 py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <div>
          <h1 className="font-display text-xl font-semibold text-[var(--color-on-surface)]">Nutzer</h1>
          <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">{platformUsers.length} Nutzer registriert</p>
        </div>
        <Button size="sm" variant="primary">
          <Plus className="w-3.5 h-3.5" />
          Nutzer einladen
        </Button>
      </header>

      <main className="flex-1 px-8 py-8">
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg overflow-hidden" style={{ boxShadow: "var(--shadow-ambient)" }}>
          {/* Column headers */}
          <div className="grid grid-cols-[1fr_180px_140px_100px_100px] px-6 py-3 border-b border-[var(--color-surface-container)]">
            {["Nutzer", "E-Mail", "Rolle", "Restaurants", "Letzter Login"].map((h) => (
              <span key={h} className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">{h}</span>
            ))}
          </div>

          {platformUsers.map((user) => {
            const role = roleConfig[user.role];
            return (
              <div
                key={user.id}
                className="grid grid-cols-[1fr_180px_140px_100px_100px] px-6 py-4 border-b border-[var(--color-surface-container-low)] last:border-0 hover:bg-[var(--color-surface-container-low)] transition-colors cursor-pointer"
              >
                {/* Name */}
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-full bg-[var(--color-primary)]/10 flex items-center justify-center flex-shrink-0">
                    <span className="text-xs font-bold text-[var(--color-primary)]">
                      {user.firstName[0]}{user.lastName[0]}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">
                      {user.firstName} {user.lastName}
                    </p>
                    <p className="text-xs text-[var(--color-on-surface-variant)]">
                      Seit {user.createdAt}
                    </p>
                  </div>
                </div>

                {/* Email */}
                <p className="self-center text-sm text-[var(--color-on-surface-variant)] truncate">{user.email}</p>

                {/* Role */}
                <div className="self-center">
                  <span className={`text-xs font-bold uppercase tracking-[0.05em] px-2 py-0.5 rounded-sm ${role.class}`}>
                    {role.label}
                  </span>
                </div>

                {/* Restaurant count */}
                <div className="self-center flex items-center gap-1.5 text-sm text-[var(--color-on-surface-variant)]">
                  <Store className="w-3.5 h-3.5" />
                  {user.restaurantCount}
                </div>

                {/* Last login */}
                <p className="self-center text-xs text-[var(--color-on-surface-variant)]">
                  {timeAgo(user.lastLoginAt)}
                </p>
              </div>
            );
          })}
        </div>
      </main>
    </div>
  );
}
