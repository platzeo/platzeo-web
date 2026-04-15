"use client";

import { useState, useRef, useEffect } from "react";
import Link from "next/link";
import { Armchair, ChevronDown, LayoutGrid, Map, Settings } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Badge } from "@/components/ui/badge";
import { FloorPlanView } from "@/components/admin/floor-plan";
import { useAdminStore } from "@/lib/store";
import type { TableStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

const tableStatusConfig: Record<TableStatus, { label: string; dot: string }> = {
  free:        { label: "Frei",       dot: "bg-[var(--color-status-confirmed)]" },
  reserved:    { label: "Reserviert", dot: "bg-[var(--color-status-pending)]" },
  occupied:    { label: "Besetzt",    dot: "bg-[var(--color-status-seated)]" },
  maintenance: { label: "Gesperrt",   dot: "bg-[var(--color-status-cancelled)]" },
};

const ALL_STATUSES: TableStatus[] = ["free", "reserved", "occupied", "maintenance"];

type ViewMode = "list" | "floorplan";

function StatusDropdown({
  tableId,
  currentStatus,
}: {
  tableId: string;
  currentStatus: TableStatus;
}) {
  const { updateTableStatus } = useAdminStore();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [open]);

  const cfg = tableStatusConfig[currentStatus];

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open);
        }}
        className="flex items-center gap-1.5 px-2 py-1 rounded-md hover:bg-[var(--color-surface-container-low)] transition-colors"
      >
        <span className={cn("w-2 h-2 rounded-full", cfg.dot)} />
        <span className="text-xs text-[var(--color-on-surface-variant)]">{cfg.label}</span>
        <ChevronDown className="w-3 h-3 text-[var(--color-on-surface-variant)]" />
      </button>
      {open && (
        <div
          className="absolute left-0 top-full mt-1 z-20 bg-[var(--color-surface-container-lowest)] rounded-lg py-1 min-w-[140px]"
          style={{ boxShadow: "var(--shadow-ambient), 0 4px 16px rgba(0,0,0,0.12)" }}
        >
          {ALL_STATUSES.map((s) => {
            const sCfg = tableStatusConfig[s];
            return (
              <button
                key={s}
                onClick={(e) => {
                  e.stopPropagation();
                  updateTableStatus(tableId, s);
                  setOpen(false);
                }}
                className={cn(
                  "w-full flex items-center gap-2 px-3 py-2 text-xs hover:bg-[var(--color-surface-container-low)] transition-colors",
                  s === currentStatus && "bg-[var(--color-surface-container)]"
                )}
              >
                <span className={cn("w-2 h-2 rounded-full", sCfg.dot)} />
                <span className="text-[var(--color-on-surface)]">{sCfg.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function TablesPage() {
  const { tables, areas } = useAdminStore();

  const [viewMode, setViewMode] = useState<ViewMode>("floorplan");
  const [selectedArea, setSelectedArea] = useState<string>("all");

  const filteredTables = tables.filter(
    (t) => selectedArea === "all" || t.area === selectedArea
  );

  const areaFilters = ["all", ...areas.map((a) => a.name)];

  return (
    <div className="flex-1 flex flex-col">
      <AdminHeader
        title="Tische"
        subtitle={`${tables.length} Tische in ${areas.length} Bereichen`}
        action={
          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-lg bg-[var(--color-surface-container)] p-0.5">
              <button
                onClick={() => setViewMode("list")}
                className={cn(
                  "flex items-center gap-1.5 px-3 h-7 rounded-md text-xs font-bold uppercase tracking-[0.04em] transition-colors",
                  viewMode === "list"
                    ? "bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)] shadow-sm"
                    : "text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]"
                )}
              >
                <LayoutGrid className="w-3 h-3" />
                Liste
              </button>
              <button
                onClick={() => setViewMode("floorplan")}
                className={cn(
                  "flex items-center gap-1.5 px-3 h-7 rounded-md text-xs font-bold uppercase tracking-[0.04em] transition-colors",
                  viewMode === "floorplan"
                    ? "bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)] shadow-sm"
                    : "text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]"
                )}
              >
                <Map className="w-3 h-3" />
                Raumplan
              </button>
            </div>
            <Link
              href="/admin/settings/tables"
              className="flex items-center gap-1.5 px-3 h-7 rounded-md text-xs text-[var(--color-on-surface-variant)] bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)]"
              title="Tische bearbeiten"
            >
              <Settings className="w-3 h-3" />
              Verwalten
            </Link>
          </div>
        }
      />

      <main className="flex-1 px-4 sm:px-8 py-4 sm:py-6 flex flex-col gap-4 sm:gap-6">
        {/* Status summary */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {ALL_STATUSES.map((s) => {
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

        {viewMode === "floorplan" && (
          <FloorPlanView readOnly />
        )}

        {viewMode === "list" && (
          <div className="flex flex-col gap-6">
            <div className="flex items-center gap-1.5 flex-wrap">
              {areaFilters.map((area) => (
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

            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
              {filteredTables.map((table) => {
                const hasCombinable = table.combinableWith.length > 0;
                return (
                  <div
                    key={table.id}
                    className="bg-[var(--color-surface-container-lowest)] rounded-lg p-5 relative"
                    style={{ boxShadow: "var(--shadow-ambient)" }}
                  >
                    <div className="w-10 h-10 rounded-md bg-[var(--color-surface-container-low)] flex items-center justify-center mb-3">
                      {table.shape === "round" ? (
                        <div className="w-6 h-6 rounded-full border-2 border-[var(--color-on-surface-variant)] opacity-50" />
                      ) : (
                        <Armchair className="w-5 h-5 text-[var(--color-on-surface-variant)]" />
                      )}
                    </div>

                    <p className="font-display text-base font-semibold text-[var(--color-on-surface)] leading-tight">
                      {table.name}
                    </p>
                    <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">{table.area}</p>

                    <p className="text-xs text-[var(--color-on-surface-variant)] mt-2">
                      {table.minCapacity}–{table.maxCapacity} Personen
                    </p>

                    {hasCombinable && (
                      <p className="text-xs text-[var(--color-primary)] mt-1">
                        Kombinierbar mit{" "}
                        {table.combinableWith
                          .map((id) => tables.find((t) => t.id === id)?.name)
                          .filter(Boolean)
                          .join(", ")}
                      </p>
                    )}

                    {table.tags.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-2">
                        {table.tags.map((tag) => (
                          <Badge key={tag} variant="muted">
                            {tag}
                          </Badge>
                        ))}
                      </div>
                    )}

                    <div className="mt-3 pt-3 border-t border-[var(--color-surface-container)] flex items-center justify-between">
                      <StatusDropdown tableId={table.id} currentStatus={table.status} />
                      <div className="flex gap-1.5">
                        {table.isOnlineBookable && (
                          <Badge variant="primary">Online buchbar</Badge>
                        )}
                        {(table.isCombinable || hasCombinable) && (
                          <Badge variant="primary">Kombinierbar</Badge>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
