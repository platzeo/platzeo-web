"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus, Pencil, Armchair, Trash2, ChevronLeft, LayoutGrid, Map } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { TableModal } from "@/components/admin/table-modal";
import { AreaManagement } from "@/components/admin/area-management";
import { TagManagement } from "@/components/admin/tag-management";
import { FloorPlanView } from "@/components/admin/floor-plan";
import { useAdminStore } from "@/lib/store";
import { cn } from "@/lib/utils";

type ViewMode = "list" | "floorplan";

export default function TableEditorPage() {
  const {
    tables,
    areas,
    tags,
    modal,
    openTableForm,
    openDeleteTable,
    closeModal,
    deleteTable,
  } = useAdminStore();

  const tagNameById: Record<string, string> = Object.fromEntries(
    tags.map((t) => [t.id, t.name]),
  );

  const [viewMode, setViewMode] = useState<ViewMode>("floorplan");
  const [selectedArea, setSelectedArea] = useState<string>("all");

  const filteredTables = tables.filter(
    (t) => selectedArea === "all" || t.area === selectedArea
  );

  const areaFilters = ["all", ...areas.map((a) => a.name)];

  return (
    <div className="flex-1 flex flex-col">
      <AdminHeader
        title="Tische & Raumplan"
        subtitle={`${tables.length} Tische · ${areas.length} Bereiche`}
        action={
          // On a phone the two view buttons show their icon only: with their
          // words the row was wider than the screen and "+ Tisch" was cut off.
          <div className="flex items-center gap-2 flex-shrink-0">
            <div className="flex items-center rounded-lg bg-[var(--color-surface-container)] p-0.5">
              <button
                onClick={() => setViewMode("floorplan")}
                aria-label="Raumplan"
                aria-pressed={viewMode === "floorplan"}
                className={cn(
                  "flex items-center gap-1.5 px-3 h-9 sm:h-7 rounded-md text-xs font-medium transition-colors",
                  viewMode === "floorplan"
                    ? "bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)] shadow-sm"
                    : "text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]"
                )}
              >
                <Map className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                <span className="hidden sm:inline">Raumplan</span>
              </button>
              <button
                onClick={() => setViewMode("list")}
                aria-label="Liste"
                aria-pressed={viewMode === "list"}
                className={cn(
                  "flex items-center gap-1.5 px-3 h-9 sm:h-7 rounded-md text-xs font-medium transition-colors",
                  viewMode === "list"
                    ? "bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)] shadow-sm"
                    : "text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]"
                )}
              >
                <LayoutGrid className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                <span className="hidden sm:inline">Liste</span>
              </button>
            </div>
            <Button size="sm" variant="primary" onClick={() => openTableForm()}>
              <Plus className="w-3.5 h-3.5" />
              Tisch
            </Button>
          </div>
        }
      />

      <div className="px-4 sm:px-8 pt-3">
        <Link
          href="/admin/settings"
          className="inline-flex items-center gap-1 text-xs text-[var(--color-on-surface-variant)] hover:text-[var(--color-primary)] transition-colors"
        >
          <ChevronLeft className="w-3 h-3" />
          Einstellungen
        </Link>
      </div>

      <main className="flex-1 px-4 sm:px-8 py-4 sm:py-6 flex flex-col gap-4 sm:gap-6">
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6 items-start">
          <div className="min-w-0">
            {viewMode === "floorplan" ? (
              <FloorPlanView
                onEditTable={openTableForm}
                onAddTable={() => openTableForm()}
              />
            ) : (
              <div className="flex flex-col gap-4">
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

                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                  {filteredTables.map((table) => {
                    const hasCombinable = table.combinableWith.length > 0;
                    return (
                      <div
                        key={table.id}
                        className="bg-[var(--color-surface-container-lowest)] rounded-lg border border-[var(--color-surface-container)] p-4 cursor-pointer relative hover:border-[var(--color-outline-variant)] transition-colors group"
                        onClick={() => openTableForm(table)}
                        title="Klicken zum Bearbeiten"
                      >
                        <div className="absolute top-2.5 right-2.5 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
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

                        <div className="flex items-start gap-3">
                          <div className="w-9 h-9 rounded-md bg-[var(--color-surface-container-low)] flex items-center justify-center flex-shrink-0">
                            {table.shape === "round" ? (
                              <div className="w-5 h-5 rounded-full border-2 border-[var(--color-on-surface-variant)] opacity-50" />
                            ) : (
                              <Armchair className="w-4 h-4 text-[var(--color-on-surface-variant)]" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="font-display text-sm font-semibold text-[var(--color-on-surface)] leading-tight truncate">
                              {table.name}
                            </p>
                            <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5 truncate">
                              {table.area} · {table.minCapacity}–{table.maxCapacity}P
                            </p>
                          </div>
                        </div>

                        {(table.tags.length > 0 || table.isOnlineBookable || hasCombinable) && (
                          <div className="flex flex-wrap gap-1 mt-3">
                            {table.isOnlineBookable && (
                              <Badge variant="primary">Online</Badge>
                            )}
                            {(table.isCombinable || hasCombinable) && (
                              <Badge variant="primary">Kombi</Badge>
                            )}
                            {table.tags.map((id) => {
                              const name = tagNameById[id];
                              if (!name) return null;
                              return (
                                <Badge key={id} variant="muted">
                                  {name}
                                </Badge>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  <button
                    onClick={() => openTableForm()}
                    className="rounded-lg p-4 border-2 border-dashed border-[var(--color-outline-variant)] flex flex-col items-center justify-center gap-1.5 text-[var(--color-on-surface-variant)] hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] transition-colors min-h-[104px]"
                  >
                    <Plus className="w-5 h-5" />
                    <span className="text-xs font-bold uppercase tracking-[0.05em]">Neuer Tisch</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <aside className="lg:sticky lg:top-4 flex flex-col gap-4">
            <AreaManagement />
            <TagManagement />
          </aside>
        </div>
      </main>

      <TableModal
        open={modal.type === "table-form"}
        onClose={closeModal}
        table={modal.type === "table-form" ? modal.table : undefined}
      />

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
