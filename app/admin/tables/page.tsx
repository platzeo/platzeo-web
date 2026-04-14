"use client";

import { useState, useRef, useEffect } from "react";
import { Plus, Pencil, Armchair, Trash2, ChevronDown, LayoutGrid, Map } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { TableModal } from "@/components/admin/table-modal";
import { AreaManagement } from "@/components/admin/area-management";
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
  const {
    tables,
    areas,
    modal,
    openTableForm,
    openDeleteTable,
    closeModal,
    deleteTable,
  } = useAdminStore();

  const [viewMode, setViewMode] = useState<ViewMode>("list");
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
            {/* View toggle */}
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
            <Button size="sm" variant="primary" onClick={() => openTableForm()}>
              <Plus className="w-3.5 h-3.5" />
              Tisch hinzufügen
            </Button>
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

        {/* ── Floor Plan view ─────────────────────────────────────── */}
        {viewMode === "floorplan" && (
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_300px] gap-6">
            <FloorPlanView
              onEditTable={openTableForm}
              onAddTable={() => openTableForm()}
            />
            <div>
              <AreaManagement />
            </div>
          </div>
        )}

        {/* ── List view ───────────────────────────────────────────── */}
        {viewMode === "list" && (
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_300px] gap-6">
            <div className="flex flex-col gap-6">
              {/* Area filter buttons */}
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

              {/* Table grid */}
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
                {filteredTables.map((table) => {
                  const hasCombinable = table.combinableWith.length > 0;
                  return (
                    <div
                      key={table.id}
                      className="bg-[var(--color-surface-container-lowest)] rounded-lg p-5 group hover:shadow-lg transition-shadow cursor-pointer relative"
                      style={{ boxShadow: "var(--shadow-ambient)" }}
                      onClick={() => openTableForm(table)}
                      title="Klicken zum Bearbeiten"
                    >
                      {/* Action buttons */}
                      <div className="absolute top-3 right-3 flex items-center gap-0.5 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            openTableForm(table);
                          }}
                          className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)]"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            openDeleteTable(table.id, table.name);
                          }}
                          className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--color-error)] hover:bg-[var(--color-error-container)]"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>

                      {/* Icon */}
                      <div className="w-10 h-10 rounded-md bg-[var(--color-surface-container-low)] flex items-center justify-center mb-3">
                        {table.shape === "round" ? (
                          <div className="w-6 h-6 rounded-full border-2 border-[var(--color-on-surface-variant)] opacity-50" />
                        ) : (
                          <Armchair className="w-5 h-5 text-[var(--color-on-surface-variant)]" />
                        )}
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

                      {/* Combinable with info */}
                      {hasCombinable && (
                        <p className="text-xs text-[var(--color-primary)] mt-1">
                          Kombinierbar mit{" "}
                          {table.combinableWith
                            .map((id) => tables.find((t) => t.id === id)?.name)
                            .filter(Boolean)
                            .join(", ")}
                        </p>
                      )}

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

                {/* Add table card */}
                <button
                  onClick={() => openTableForm()}
                  className="rounded-lg p-5 border-2 border-dashed border-[var(--color-outline-variant)] flex flex-col items-center justify-center gap-2 text-[var(--color-on-surface-variant)] hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] transition-colors min-h-[160px]"
                >
                  <Plus className="w-6 h-6" />
                  <span className="text-xs font-bold uppercase tracking-[0.05em]">Tisch hinzufügen</span>
                </button>
              </div>
            </div>

            {/* Area management sidebar */}
            <div>
              <AreaManagement />
            </div>
          </div>
        )}
      </main>

      {/* Table create/edit modal */}
      <TableModal
        open={modal.type === "table-form"}
        onClose={closeModal}
        table={modal.type === "table-form" ? modal.table : undefined}
      />

      {/* Delete confirmation modal */}
      <Modal
        open={modal.type === "delete-table"}
        onClose={closeModal}
        title="Tisch löschen"
      >
        <p className="text-sm text-[var(--color-on-surface)]">
          Möchten Sie den Tisch{" "}
          <strong>
            {modal.type === "delete-table" ? modal.tableName : ""}
          </strong>{" "}
          wirklich löschen? Diese Aktion kann nicht rückgängig gemacht werden.
        </p>
        <div className="flex justify-end gap-2 mt-5">
          <Button size="sm" variant="ghost" onClick={closeModal}>
            Abbrechen
          </Button>
          <Button
            size="sm"
            variant="destructive"
            onClick={() => {
              if (modal.type === "delete-table") {
                deleteTable(modal.tableId);
              }
            }}
          >
            Löschen
          </Button>
        </div>
      </Modal>
    </div>
  );
}
