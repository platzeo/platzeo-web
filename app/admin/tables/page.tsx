"use client";

import { useState } from "react";
import { Plus, Pencil, Armchair } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useAdminStore } from "@/lib/store";
import { mockAreas } from "@/lib/mock-data";
import type { TableStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

const tableStatusConfig: Record<TableStatus, { label: string; dot: string }> = {
  free:        { label: "Frei",       dot: "bg-[var(--color-status-confirmed)]" },
  reserved:    { label: "Reserviert", dot: "bg-[var(--color-status-pending)]" },
  occupied:    { label: "Besetzt",    dot: "bg-[var(--color-status-seated)]" },
  maintenance: { label: "Gesperrt",   dot: "bg-[var(--color-status-cancelled)]" },
};

// Cycles through meaningful statuses when toggled by staff
const STATUS_CYCLE: TableStatus[] = ["free", "reserved", "occupied", "maintenance"];

function nextStatus(current: TableStatus): TableStatus {
  const idx = STATUS_CYCLE.indexOf(current);
  return STATUS_CYCLE[(idx + 1) % STATUS_CYCLE.length];
}

export default function TablesPage() {
  const { tables, updateTableStatus } = useAdminStore();
  const [selectedArea, setSelectedArea] = useState<string>("all");

  const filteredTables = tables.filter(
    (t) => selectedArea === "all" || t.area === selectedArea
  );

  const areas = ["all", ...mockAreas.map((a) => a.name)];

  return (
    <div className="flex-1 flex flex-col">
      <AdminHeader
        title="Tische"
        subtitle={`${tables.length} Tische in ${mockAreas.length} Bereichen`}
        action={
          <Button size="sm" variant="primary">
            <Plus className="w-3.5 h-3.5" />
            Tisch hinzufügen
          </Button>
        }
      />

      <main className="flex-1 px-8 py-6 flex flex-col gap-6">
        {/* Status summary */}
        <div className="grid grid-cols-4 gap-3">
          {(["free", "reserved", "occupied", "maintenance"] as TableStatus[]).map((s) => {
            const cfg = tableStatusConfig[s];
            const count = tables.filter((t) => t.status === s).length;
            return (
              <div
                key={s}
                className="bg-[var(--color-surface-container-lowest)] rounded-lg px-4 py-3 flex items-center gap-3"
                style={{ boxShadow: "var(--shadow-ambient)" }}
              >
                <span className={cn("w-2.5 h-2.5 rounded-full flex-shrink-0", cfg.dot)} />
                <div>
                  <p className="font-display text-xl font-semibold text-[var(--color-on-surface)] leading-none">
                    {count}
                  </p>
                  <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
                    {cfg.label}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        {/* Area filter */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {areas.map((area) => (
            <button
              key={area}
              onClick={() => setSelectedArea(area)}
              className={cn(
                "px-3 h-7 rounded-full text-xs font-bold uppercase tracking-[0.04em] transition-colors",
                selectedArea === area
                  ? "bg-[var(--color-primary)] text-white"
                  : "bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]"
              )}
            >
              {area === "all" ? "Alle Bereiche" : area}
            </button>
          ))}
        </div>

        {/* Table grid */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
          {filteredTables.map((table) => {
            const statusCfg = tableStatusConfig[table.status];
            return (
              <div
                key={table.id}
                className="bg-[var(--color-surface-container-lowest)] rounded-lg p-5 group hover:shadow-lg transition-shadow cursor-pointer relative"
                style={{ boxShadow: "var(--shadow-ambient)" }}
                onClick={() => updateTableStatus(table.id, nextStatus(table.status))}
                title={`Klicken: Status weiterschalten (aktuell: ${statusCfg.label})`}
              >
                {/* Edit icon (visual affordance) */}
                <div className="absolute top-3 right-3 w-7 h-7 rounded-md flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)]">
                  <Pencil className="w-3 h-3" />
                </div>

                {/* Icon */}
                <div className="w-10 h-10 rounded-md bg-[var(--color-surface-container-low)] flex items-center justify-center mb-3">
                  <Armchair className="w-5 h-5 text-[var(--color-on-surface-variant)]" />
                </div>

                {/* Name */}
                <p className="font-display text-base font-semibold text-[var(--color-on-surface)] leading-tight">
                  {table.name}
                </p>
                <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">{table.area}</p>

                {/* Capacity */}
                <p className="text-xs text-[var(--color-on-surface-variant)] mt-2">
                  {table.minCapacity}–{table.maxCapacity} Personen
                </p>

                {/* Tags */}
                {table.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-2">
                    {table.tags.map((tag) => (
                      <Badge key={tag} variant="muted">
                        {tag}
                      </Badge>
                    ))}
                  </div>
                )}

                {/* Status ribbon at bottom */}
                <div className="mt-3 pt-3 border-t border-[var(--color-surface-container)] flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className={cn("w-2 h-2 rounded-full", statusCfg.dot)} />
                    <span className="text-xs text-[var(--color-on-surface-variant)]">
                      {statusCfg.label}
                    </span>
                  </div>
                  {table.isCombinable && (
                    <Badge variant="primary">Kombinierbar</Badge>
                  )}
                </div>
              </div>
            );
          })}

          {/* Add table card */}
          <button className="rounded-lg p-5 border-2 border-dashed border-[var(--color-outline-variant)] flex flex-col items-center justify-center gap-2 text-[var(--color-on-surface-variant)] hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] transition-colors min-h-[160px]">
            <Plus className="w-6 h-6" />
            <span className="text-xs font-bold uppercase tracking-[0.05em]">Tisch hinzufügen</span>
          </button>
        </div>

        <p className="text-xs text-[var(--color-on-surface-variant)]">
          Klicken Sie auf einen Tisch, um den Status weiterzuschalten.
        </p>
      </main>
    </div>
  );
}
