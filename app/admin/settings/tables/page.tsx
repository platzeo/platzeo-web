"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CopyPlus, Plus, Pencil, Armchair, Trash2, ChevronLeft, LayoutGrid, Map } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { SeveralTablesModal } from "@/components/admin/several-tables-modal";
import { TableModal } from "@/components/admin/table-modal";
import { AreaManagement } from "@/components/admin/area-management";
import { TagManagement } from "@/components/admin/tag-management";
import { FloorPlanView } from "@/components/admin/floor-plan";
import { useAccess } from "@/components/access-provider";
import { useAdminStore } from "@/lib/store";
import { ApiError } from "@/lib/api";
import { adminErrorMessage } from "@/lib/admin-errors";
import { cn } from "@/lib/utils";

type ViewMode = "list" | "floorplan";

export default function TableEditorPage() {
  return (
    <Suspense>
      <TableEditor />
    </Suspense>
  );
}

function TableEditor() {
  const {
    tables,
    areas,
    tags,
    modal,
    openTableForm,
    openDeleteTable,
    closeModal,
    error: loadError,
  } = useAdminStore();

  // The page opens for somebody who may manage tables or edit the plan
  // (lib/permissions/navigation.ts). Each half is offered only to who may
  // use it; the server checks the same on every request.
  const { can } = useAccess();
  const canManage = can("tables.manage");
  const canEditPlan = can("floorplan.edit");

  const tagNameById: Record<string, string> = Object.fromEntries(
    tags.map((t) => [t.id, t.name]),
  );

  const [several, setSeveral] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>("floorplan");
  const [selectedArea, setSelectedArea] = useState<string>("all");

  const filteredTables = tables.filter(
    (t) => selectedArea === "all" || t.area === selectedArea
  );

  const areaFilters = ["all", ...areas.map((a) => a.name)];

  // The first-steps guide links here with ?new=1: the form for the first
  // table opens at once. The parameter is dropped so a reload does not open
  // it again.
  const router = useRouter();
  const wantsNew = useSearchParams().get("new") === "1";
  useEffect(() => {
    if (!wantsNew) return;
    if (canManage) openTableForm();
    router.replace("/admin/settings/tables", { scroll: false });
  }, [wantsNew, canManage, openTableForm, router]);

  return (
    <div className="flex-1 flex flex-col">
      <AdminHeader
        title="Tische & Raumplan"
        // Tables that did not load are not "0 Tische".
        subtitle={loadError ? undefined : `${tables.length} Tische · ${areas.length} Bereiche`}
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
                  "flex items-center justify-center gap-1.5 px-3 h-9 sm:pointer-fine:h-7 pointer-coarse:h-11 pointer-coarse:min-w-11 rounded-md text-xs font-medium transition-colors",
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
                  "flex items-center justify-center gap-1.5 px-3 h-9 sm:pointer-fine:h-7 pointer-coarse:h-11 pointer-coarse:min-w-11 rounded-md text-xs font-medium transition-colors",
                  viewMode === "list"
                    ? "bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)] shadow-sm"
                    : "text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]"
                )}
              >
                <LayoutGrid className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                <span className="hidden sm:inline">Liste</span>
              </button>
            </div>
            {canManage && (
              <Button
                size="sm"
                variant="secondary"
                aria-label="Mehrere Tische anlegen"
                className="h-9 sm:pointer-fine:h-8 pointer-coarse:h-11 pointer-coarse:min-w-11 whitespace-nowrap"
                onClick={() => setSeveral(true)}
              >
                <CopyPlus className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Mehrere</span>
              </Button>
            )}
            {canManage && (
              <Button size="sm" variant="primary" className="h-9 sm:pointer-fine:h-8 pointer-coarse:h-11 whitespace-nowrap" onClick={() => openTableForm()}>
                <Plus className="w-3.5 h-3.5" />
                Tisch
              </Button>
            )}
          </div>
        }
      />

      <div className="px-4 sm:px-8 pt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
        <Link
          href="/admin/settings"
          className="inline-flex items-center gap-1 pointer-coarse:min-h-11 text-xs text-[var(--color-on-surface-variant)] hover:text-[var(--color-primary)] transition-colors"
        >
          <ChevronLeft className="w-3 h-3" />
          Einstellungen
        </Link>
        {(!canManage || !canEditPlan) && (
          <p className="text-xs text-[var(--color-on-surface-variant)]">
            {!canManage && !canEditPlan
              ? "Ihre Rolle darf Tische und Raumplan ansehen, aber nicht ändern."
              : !canManage
                ? "Ihre Rolle darf den Raumplan bearbeiten. Tische, Bereiche und Tags anlegen oder ändern darf sie nicht."
                : "Ihre Rolle darf Tische, Bereiche und Tags verwalten. Den Raumplan (Positionen, Wände) ändern darf sie nicht."}
          </p>
        )}
      </div>

      {loadError ? (
        <div role="alert" className="flex-1 flex flex-col items-center justify-center gap-4 px-6 py-16 text-center">
          <p className="text-sm text-[var(--color-on-surface)] max-w-sm">{loadError}</p>
          <Button variant="secondary" className="h-11" onClick={() => window.location.reload()}>
            Seite neu laden
          </Button>
        </div>
      ) : (
      <main className="flex-1 px-4 sm:px-8 py-4 sm:py-6 flex flex-col gap-4 sm:gap-6">
        {/* Areas and tags stand next to the plan only where it keeps enough
            room for itself; on a tablet they follow below it. */}
        <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-6 items-start">
          <div className="min-w-0">
            {viewMode === "floorplan" ? (
              <FloorPlanView
                onEditTable={canManage ? openTableForm : undefined}
                onAddTable={canManage ? () => openTableForm() : undefined}
                onDeleteTable={canManage ? (t) => openDeleteTable(t.id, t.name) : undefined}
              />
            ) : (
              <div className="flex flex-col gap-4">
                <div className="flex items-center gap-1.5 flex-wrap pointer-coarse:gap-y-2.5">
                  {areaFilters.map((area) => (
                    <button
                      key={area}
                      onClick={() => setSelectedArea(area)}
                      type="button"
                      aria-pressed={selectedArea === area}
                      // The same plain buttons as the area filter on "Tische".
                      className={cn(
                        "px-3 min-h-9 pointer-coarse:min-h-11 rounded-md text-sm font-medium transition-colors",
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
                        className={cn(
                          "bg-[var(--color-surface-container-lowest)] rounded-lg border border-[var(--color-surface-container)] p-4 relative transition-colors group",
                          canManage && "cursor-pointer hover:border-[var(--color-outline-variant)]",
                        )}
                        onClick={canManage ? () => openTableForm(table) : undefined}
                        title={canManage ? "Klicken zum Bearbeiten" : undefined}
                      >
                        {/* Shown on hover with a mouse, always for a finger. */}
                        {canManage && (
                          <div className="absolute top-2.5 right-2.5 pointer-coarse:top-1 pointer-coarse:right-1 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100 transition-opacity">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                openTableForm(table);
                              }}
                              aria-label={`${table.name} bearbeiten`}
                              className="w-7 h-7 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)]"
                            >
                              <Pencil className="w-3 h-3 pointer-coarse:w-4 pointer-coarse:h-4" />
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                openDeleteTable(table.id, table.name);
                              }}
                              aria-label={`${table.name} löschen`}
                              className="w-7 h-7 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md flex items-center justify-center text-[var(--color-error)] hover:bg-[var(--color-error-container)]"
                            >
                              <Trash2 className="w-3 h-3 pointer-coarse:w-4 pointer-coarse:h-4" />
                            </button>
                          </div>
                        )}

                        <div className="flex items-start gap-3">
                          <div className="w-9 h-9 rounded-md bg-[var(--color-surface-container-low)] flex items-center justify-center flex-shrink-0">
                            {table.shape === "round" ? (
                              <div className="w-5 h-5 rounded-full border-2 border-[var(--color-on-surface-variant)] opacity-50" />
                            ) : (
                              <Armchair className="w-4 h-4 text-[var(--color-on-surface-variant)]" />
                            )}
                          </div>
                          <div className={cn("min-w-0 flex-1", canManage && "pointer-coarse:pr-20")}>
                            <p className="font-display text-sm font-semibold text-[var(--color-on-surface)] leading-tight truncate">
                              {table.name}
                            </p>
                            <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5 truncate">
                              {table.area}
                            </p>
                          </div>
                        </div>

                        {/* Plain text, as on the "Tische" page: no pills. The
                            capacity stands here, where the buttons of a touch
                            screen do not cut it off. */}
                        <p className="text-xs text-[var(--color-on-surface-variant)] mt-3">
                          {[
                            `${table.minCapacity}–${table.maxCapacity} Personen`,
                            table.isOnlineBookable ? "Online buchbar" : null,
                            table.isCombinable || hasCombinable ? "Kombinierbar" : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                        {table.tags.some((id) => tagNameById[id]) && (
                          <p className="text-xs text-[var(--color-on-surface-variant)] mt-1 break-words">
                            {table.tags.map((id) => tagNameById[id]).filter(Boolean).join(", ")}
                          </p>
                        )}
                      </div>
                    );
                  })}

                  {canManage && (
                    <button
                      onClick={() => openTableForm()}
                      className="rounded-lg p-4 border-2 border-dashed border-[var(--color-outline-variant)] flex flex-col items-center justify-center gap-1.5 text-[var(--color-on-surface-variant)] hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] transition-colors min-h-[104px]"
                    >
                      <Plus className="w-5 h-5" />
                      <span className="text-sm font-medium">Neuer Tisch</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          <aside className="xl:sticky xl:top-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-1 gap-4 items-start">
            <AreaManagement />
            <TagManagement />
          </aside>
        </div>
      </main>
      )}

      {several && <SeveralTablesModal onClose={() => setSeveral(false)} />}
      <TableModal
        open={modal.type === "table-form"}
        onClose={closeModal}
        table={modal.type === "table-form" ? modal.table : undefined}
      />

      {modal.type === "delete-table" && (
        <DeleteTableDialog
          key={modal.tableId}
          tableId={modal.tableId}
          tableName={modal.tableName}
          onClose={closeModal}
        />
      )}
    </div>
  );
}

// ── Delete a table ───────────────────────────────────────────────────
// The server refuses while reservations from today on still use the table
// (409, `TABLE_HAS_RESERVATIONS`) and names them. They are listed here, and
// deleting anyway is a second, explicit step.

type AffectedReservation = {
  id: string;
  date: string;
  time: string;
  partySize: number;
  status: string;
  guestName: string;
};

const RESERVATION_STATUS_LABELS: Record<string, string> = {
  pending: "angefragt",
  confirmed: "bestätigt",
  seated: "am Tisch",
};

/** "2026-10-08" → "Do., 08.10." (a calendar date, no time zone involved). */
function shortDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return date;
  return new Intl.DateTimeFormat("de-DE", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d, 12)));
}

function DeleteTableDialog({
  tableId,
  tableName,
  onClose,
}: {
  tableId: string;
  tableName: string;
  onClose: () => void;
}) {
  const { deleteTable } = useAdminStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<{
    message: string;
    reservations: AffectedReservation[];
  } | null>(null);

  async function run(force: boolean) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      // Closes the dialog when it worked.
      await deleteTable(tableId, force ? { force: true } : undefined);
    } catch (err) {
      if (err instanceof ApiError && err.code === "TABLE_HAS_RESERVATIONS") {
        const list: unknown = err.body.reservations;
        setBlocked({
          message: err.message,
          reservations: Array.isArray(list) ? (list as AffectedReservation[]) : [],
        });
      } else {
        setError(adminErrorMessage(err, "Der Tisch konnte nicht gelöscht werden. Bitte versuchen Sie es erneut."));
      }
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Tisch löschen"
      // Above the buttons: the list of reservations can be longer than a phone screen.
      error={error}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={onClose} className="pointer-coarse:h-11">
            Abbrechen
          </Button>
          <Button
            size="sm"
            variant="destructive"
            disabled={busy}
            onClick={() => run(blocked !== null)}
            className="pointer-coarse:h-11"
          >
            {busy ? "Löschen…" : blocked ? "Trotzdem löschen" : "Löschen"}
          </Button>
        </div>
      }
    >
      {blocked ? (
        <div className="flex flex-col gap-3 text-sm text-[var(--color-on-surface)]">
          <p>
            <strong>{tableName}</strong> wurde nicht gelöscht. {blocked.message}
          </p>
          {blocked.reservations.length > 0 && (
            <ul className="flex flex-col divide-y divide-[var(--color-surface-container)] border-y border-[var(--color-surface-container)]">
              {blocked.reservations.map((r) => (
                <li key={r.id} className="py-2 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                  <span className="tabular-nums font-medium whitespace-nowrap">
                    {shortDate(r.date)} · {r.time} Uhr
                  </span>
                  <span className="flex-1 min-w-[8rem] break-words">
                    {r.guestName || "Ohne Namen"}, {r.partySize} {r.partySize === 1 ? "Person" : "Personen"}
                  </span>
                  <span className="text-xs text-[var(--color-on-surface-variant)]">
                    {RESERVATION_STATUS_LABELS[r.status] ?? r.status}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-[var(--color-on-surface-variant)]">
            Wenn Sie den Tisch trotzdem löschen, bleiben diese Reservierungen bestehen, haben
            aber keinen Tisch mehr. Weisen Sie ihnen danach in der Reservierung einen anderen
            Tisch zu. Das Löschen kann nicht rückgängig gemacht werden.
          </p>
        </div>
      ) : (
        <p className="text-sm text-[var(--color-on-surface)]">
          Möchten Sie den Tisch <strong>{tableName}</strong> wirklich löschen? Diese Aktion kann
          nicht rückgängig gemacht werden.
        </p>
      )}
    </Modal>
  );
}
