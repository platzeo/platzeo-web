"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Badge } from "@/components/ui/badge";
import { useAdminStore } from "@/lib/store";

export default function GuestsPage() {
  const { reservations, openReservationDetail } = useAdminStore();
  const [search, setSearch] = useState("");

  // Derive unique guests from live reservations (latest reservation wins)
  const guestMap = new Map<string, (typeof reservations)[0]["guest"]>();
  for (const r of reservations) {
    guestMap.set(r.guestId, r.guest);
  }
  const allGuests = Array.from(guestMap.values());

  const filtered = allGuests.filter(
    (g) =>
      search === "" ||
      `${g.firstName} ${g.lastName}`.toLowerCase().includes(search.toLowerCase()) ||
      g.email.toLowerCase().includes(search.toLowerCase()) ||
      g.phone.includes(search)
  );

  // Count reservations per guest
  function reservationCount(guestId: string) {
    return reservations.filter((r) => r.guestId === guestId && r.status !== "cancelled").length;
  }

  // Find latest reservation for a guest (to open detail on click)
  function latestReservationId(guestId: string): string | null {
    const guestRes = reservations
      .filter((r) => r.guestId === guestId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return guestRes[0]?.id ?? null;
  }

  return (
    <div className="flex-1 flex flex-col">
      <AdminHeader
        title="Gäste"
        subtitle={`${allGuests.length} Gäste im System`}
      />

      <main className="flex-1 px-8 py-6 flex flex-col gap-5">
        {/* Search */}
        <div
          className="flex items-center gap-2 bg-[var(--color-surface-container-lowest)] rounded-md px-3 h-9 border border-[var(--color-surface-container-high)] max-w-sm"
          style={{ boxShadow: "var(--shadow-ambient)" }}
        >
          <Search className="w-3.5 h-3.5 text-[var(--color-outline)] flex-shrink-0" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Name, E-Mail oder Telefon…"
            className="flex-1 text-sm bg-transparent outline-none text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)]"
          />
        </div>

        {/* Table */}
        <div
          className="bg-[var(--color-surface-container-lowest)] rounded-lg overflow-hidden"
          style={{ boxShadow: "var(--shadow-ambient)" }}
        >
          <div className="grid grid-cols-[1fr_180px_140px_80px_60px] px-6 py-3 border-b border-[var(--color-surface-container)]">
            {["Gast", "E-Mail", "Telefon", "No-Shows", "Res."].map((h) => (
              <span
                key={h}
                className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]"
              >
                {h}
              </span>
            ))}
          </div>

          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 gap-3">
              <span className="font-display text-3xl text-[var(--color-surface-container-highest)]">-</span>
              <p className="text-sm text-[var(--color-on-surface-variant)]">Keine Gäste gefunden</p>
            </div>
          ) : (
            filtered.map((guest) => {
              const latestId = latestReservationId(guest.id);
              return (
                <button
                  key={guest.id}
                  onClick={() => latestId && openReservationDetail(latestId)}
                  className="w-full grid grid-cols-[1fr_180px_140px_80px_60px] px-6 py-4 border-b border-[var(--color-surface-container-low)] last:border-0 hover:bg-[var(--color-surface-container-low)] transition-colors text-left"
                >
                  <div className="flex items-center gap-3 self-center">
                    <div className="w-8 h-8 rounded-full bg-[var(--color-primary)]/10 flex items-center justify-center flex-shrink-0">
                      <span className="text-xs font-bold text-[var(--color-primary)]">
                        {guest.firstName[0]}
                        {guest.lastName[0]}
                      </span>
                    </div>
                    <p className="text-sm font-medium text-[var(--color-on-surface)]">
                      {guest.firstName} {guest.lastName}
                    </p>
                  </div>
                  <p className="text-sm text-[var(--color-on-surface-variant)] self-center truncate">
                    {guest.email}
                  </p>
                  <p className="text-sm text-[var(--color-on-surface-variant)] self-center">
                    {guest.phone}
                  </p>
                  <div className="self-center">
                    {guest.noShowCount > 0 ? (
                      <Badge
                        variant="default"
                        className="bg-[var(--color-error-container)] text-[var(--color-error)]"
                      >
                        {guest.noShowCount}×
                      </Badge>
                    ) : (
                      <span className="text-xs text-[var(--color-outline)]">-</span>
                    )}
                  </div>
                  <div className="self-center">
                    <span className="font-display text-sm font-semibold text-[var(--color-on-surface)]">
                      {reservationCount(guest.id)}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        <p className="text-xs text-[var(--color-on-surface-variant)]">
          {filtered.length} Gast{filtered.length !== 1 ? "einträge" : ""}
        </p>
      </main>
    </div>
  );
}
