"use client";

import { useState, useRef, useEffect } from "react";
import Link from "next/link";
import { Armchair, ChevronDown, Globe, LayoutGrid, Link2, Map, Plus, Settings } from "lucide-react";
import { AdminHeader, QuickAddButton, QuickWalkInButton } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/components/access-provider";
import { adminErrorMessage } from "@/lib/admin-errors";
import { todayStr } from "@/lib/dates";
import { overtimeMinutes, seatedNow, seatedSinceLabel } from "@/lib/seated-now";
import { reservationTableIds } from "@/lib/table-state";
import { tableFreedNotice } from "@/lib/table-freed-notice";
import { guestName, personsLabel } from "@/components/admin/reservation-format";
import { FloorPlanView } from "@/components/admin/floor-plan";
import { TableInfoPanel } from "@/components/admin/table-info-panel";
import { TableModal } from "@/components/admin/table-modal";
import { ResourceInfoPanel } from "@/components/admin/resource-info-panel";
import { useAdminStore } from "@/lib/store";
import { useRealtimeStatus } from "@/lib/realtime-client";
import type { Table, TableStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

const STATUS_COLOR_VARS: Record<TableStatus, string> = {
  free: "var(--color-status-confirmed)",
  reserved: "var(--color-status-pending)",
  occupied: "var(--color-status-seated)",
  maintenance: "var(--color-error)",
};

function statusTint(status: TableStatus, pct = 18) {
  return `color-mix(in oklab, ${STATUS_COLOR_VARS[status]} ${pct}%, var(--color-surface-container-lowest))`;
}

const tableStatusConfig: Record<TableStatus, { label: string; dot: string }> = {
  free:        { label: "Frei",       dot: "bg-[var(--color-status-confirmed)]" },
  reserved:    { label: "Reserviert", dot: "bg-[var(--color-status-pending)]" },
  occupied:    { label: "Besetzt",    dot: "bg-[var(--color-status-seated)]" },
  maintenance: { label: "Gesperrt",   dot: "bg-[var(--color-error)]" },
};

const ALL_STATUSES: TableStatus[] = ["free", "reserved", "occupied", "maintenance"];

type ViewMode = "list" | "floorplan";

/**
 * A landscape tablet or a small laptop (1024 to 1366 wide, under about 860
 * high): with the plan on screen the status tiles fold into one compact row,
 * so the plan gets the height and its tables are drawn larger (AO2-01).
 */
// Written out in full: Tailwind finds classes only as whole words.
const COMPACT_TILES = {
  main: "[@media(min-width:1024px)_and_(max-width:1366px)_and_(max-height:860px)]:gap-3 [@media(min-width:1024px)_and_(max-width:1366px)_and_(max-height:860px)]:py-3",
  row: "[@media(min-width:1024px)_and_(max-width:1366px)_and_(max-height:860px)]:gap-2",
  tile: "[@media(min-width:1024px)_and_(max-width:1366px)_and_(max-height:860px)]:py-1.5 [@media(min-width:1024px)_and_(max-width:1366px)_and_(max-height:860px)]:gap-2",
  figures: "[@media(min-width:1024px)_and_(max-width:1366px)_and_(max-height:860px)]:flex [@media(min-width:1024px)_and_(max-width:1366px)_and_(max-height:860px)]:items-baseline [@media(min-width:1024px)_and_(max-width:1366px)_and_(max-height:860px)]:gap-1.5",
  count: "[@media(min-width:1024px)_and_(max-width:1366px)_and_(max-height:860px)]:text-base",
  label: "[@media(min-width:1024px)_and_(max-width:1366px)_and_(max-height:860px)]:mt-0",
} as const;

function StatusDropdown({
  tableId,
  tableName,
  currentStatus,
  freeHint,
}: {
  tableId: string;
  tableName: string;
  currentStatus: TableStatus;
  /**
   * What "Frei" does besides freeing the table, said in the menu before the
   * tap, as the table's panel says it (S2CK-02): the visit seated there is
   * completed. Null when nobody sits there.
   */
  freeHint?: string | null;
}) {
  const { updateTableStatus, showNotice } = useAdminStore();
  const { can } = useAccess();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    // Escape closes it and gives the focus back to its button, as in the
    // other menus of the admin (S3CD-01).
    function handleKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    }
    document.addEventListener("mousedown", handleClick);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleClick);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  const cfg = tableStatusConfig[currentStatus];

  // Without the permission the status is shown, not offered.
  if (!can("tables.set_status")) {
    return (
      <span className="flex items-center gap-1.5 px-2 py-1">
        <span className={cn("w-2 h-2 rounded-full", cfg.dot)} />
        <span className="text-xs text-[var(--color-on-surface-variant)]">{cfg.label}</span>
      </span>
    );
  }

  return (
    <div className="relative" ref={ref}>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Status: ${cfg.label}. Ändern`}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open);
        }}
        className="flex items-center gap-1.5 px-2 min-h-9 [@media(pointer:coarse)]:min-h-11 rounded-md hover:bg-[var(--color-surface-container-low)] transition-colors"
      >
        <span className={cn("w-2 h-2 rounded-full", cfg.dot)} />
        <span className="text-xs text-[var(--color-on-surface-variant)]">{cfg.label}</span>
        <ChevronDown className="w-3 h-3 text-[var(--color-on-surface-variant)]" />
      </button>
      {open && (
        <div
          role="menu"
          aria-label={`Status von ${tableName}`}
          className="absolute left-0 right-0 top-full mt-1 z-20 bg-[var(--color-surface-container-lowest)] rounded-lg py-1 min-w-[140px]"
          style={{ boxShadow: "var(--shadow-ambient), 0 4px 16px rgba(0,0,0,0.12)" }}
        >
          {ALL_STATUSES.map((s) => {
            const sCfg = tableStatusConfig[s];
            const hint = s === "free" && currentStatus !== "free" ? freeHint : null;
            return (
              <button
                key={s}
                type="button"
                role="menuitem"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen(false);
                  // Freeing a table closes the visit seated there: say so,
                  // as the table's panel does (finding S2PP-1).
                  updateTableStatus(tableId, s)
                    .then((visits) => {
                      const text = tableFreedNotice(tableName, visits);
                      if (text) showNotice({ text });
                    })
                    .catch((err) => showNotice({ tone: "error", text: adminErrorMessage(err) }));
                }}
                className={cn(
                  "w-full flex items-center gap-2 px-3 min-h-11 text-sm text-left hover:bg-[var(--color-surface-container-low)] transition-colors",
                  hint && "py-2",
                  s === currentStatus && "bg-[var(--color-surface-container)]"
                )}
              >
                <span className={cn("w-2 h-2 rounded-full flex-shrink-0", hint && "self-start mt-1.5", sCfg.dot)} />
                <span className="min-w-0">
                  <span className="block text-[var(--color-on-surface)]">{sCfg.label}</span>
                  {hint && (
                    <span className="block text-xs text-[var(--color-on-surface-variant)]">{hint}</span>
                  )}
                </span>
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
    tags,
    resources,
    reservations,
    stillSeated,
    reservationsError,
    refetchReservations,
    refetchTables,
    refetchResources,
    setSelectedDate,
    error,
    modal,
    openTableForm,
    closeModal,
  } = useAdminStore();
  const { can, canAny } = useAccess();
  const canManage = canAny(["tables.manage", "floorplan.edit"]);
  // A new table can be entered right here; placing it on the plan is the
  // editor's job ("Verwalten").
  const canAddTable = can("tables.manage");

  // Who sits where is a question about today, whatever day the reservation
  // list was last looking at.
  useEffect(() => {
    setSelectedDate(todayStr());
  }, [setSelectedDate]);
  const tagNameById: Record<string, string> = Object.fromEntries(
    tags.map((t) => [t.id, t.name]),
  );

  // Who sits at a table and for how long over the planned time, for the
  // cards of the list view. Follows the clock of the restaurant.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  // Seated is seated: the parties of today and the ones still at their
  // tables from the evening before (a service that runs past midnight).
  const seatedParties = seatedNow([...stillSeated, ...reservations], now);
  const [retrying, setRetrying] = useState(false);
  async function retryReservations() {
    if (retrying) return;
    setRetrying(true);
    try {
      await refetchReservations();
    } finally {
      setRetrying(false);
    }
  }

  const [viewMode, setViewMode] = useState<ViewMode>("floorplan");
  const [selectedArea, setSelectedArea] = useState<string>("all");
  const [infoTableId, setInfoTableId] = useState<string | null>(null);
  const infoTable = infoTableId
    ? tables.find((t) => t.id === infoTableId) ?? null
    : null;
  const setInfoTable = (t: Table | null) => setInfoTableId(t ? t.id : null);
  // An activity tapped on the plan: who has booked it today.
  const [infoResourceId, setInfoResourceId] = useState<string | null>(null);
  const infoResource = infoResourceId ? resources.find((r) => r.id === infoResourceId) ?? null : null;

  // Changes arrive over the event stream (lib/store.tsx). Only while it is
  // down: poll table + activity state every 10s while the page is visible.
  const realtime = useRealtimeStatus();
  useEffect(() => {
    if (realtime === "live") return;
    const tick = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      refetchTables();
      refetchResources();
    };
    const id = window.setInterval(tick, 10_000);
    return () => window.clearInterval(id);
  }, [refetchTables, refetchResources, realtime]);

  const filteredTables = tables.filter(
    (t) => selectedArea === "all" || t.area === selectedArea
  );

  const areaFilters = ["all", ...areas.map((a) => a.name)];

  return (
    <div className="flex-1 flex flex-col">
      <AdminHeader
        title="Tische"
        // Tables that did not load are not "0 Tische".
        subtitle={error ? undefined : `${tables.length} ${tables.length === 1 ? "Tisch" : "Tische"}${areas.length === 0 ? "" : ` in ${areas.length} ${areas.length === 1 ? "Bereich" : "Bereichen"}`}`}
        // Walk-in and reservation stay beside the title; on a phone the
        // view switch and "Verwalten" go into one menu, so the header keeps
        // one row (AR-05).
        action={
          <div className="flex items-center gap-2">
            <QuickWalkInButton />
            <QuickAddButton />
          </div>
        }
        more={{
          inline: (
            <>
              <div className="flex items-center rounded-lg bg-[var(--color-surface-container)] p-0.5">
                <button
                  type="button"
                  aria-pressed={viewMode === "list"}
                  onClick={() => setViewMode("list")}
                  className={cn(
                    "flex items-center gap-1.5 px-3 h-8 max-md:h-10 pointer-coarse:h-11 rounded-md text-sm font-medium transition-colors",
                    viewMode === "list"
                      ? "bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)] shadow-sm"
                      : "text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]"
                  )}
                >
                  <LayoutGrid className="w-3 h-3" />
                  Liste
                </button>
                <button
                  type="button"
                  aria-pressed={viewMode === "floorplan"}
                  onClick={() => setViewMode("floorplan")}
                  className={cn(
                    "flex items-center gap-1.5 px-3 h-8 max-md:h-10 pointer-coarse:h-11 rounded-md text-sm font-medium transition-colors",
                    viewMode === "floorplan"
                      ? "bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)] shadow-sm"
                      : "text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]"
                  )}
                >
                  <Map className="w-3 h-3" />
                  Raumplan
                </button>
              </div>
              {canManage && (
                <Link
                  href="/admin/settings/tables"
                  className="flex items-center gap-1.5 px-3 h-9 max-md:h-11 pointer-coarse:h-11 rounded-md text-sm text-[var(--color-on-surface-variant)] bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)]"
                  title="Tische und Raumplan bearbeiten"
                >
                  <Settings className="w-3.5 h-3.5" />
                  Verwalten
                </Link>
              )}
            </>
          ),
          items: [
            { key: "list", label: "Liste", checked: viewMode === "list", onSelect: () => setViewMode("list") },
            { key: "floorplan", label: "Raumplan", checked: viewMode === "floorplan", onSelect: () => setViewMode("floorplan") },
            ...(canManage
              ? [{ key: "manage", label: "Tische verwalten", icon: Settings, href: "/admin/settings/tables" }]
              : []),
          ],
        }}
      />

      {error ? (
        <div role="alert" className="flex-1 flex flex-col items-center justify-center gap-4 px-6 py-16 text-center">
          <p className="text-sm text-[var(--color-on-surface)] max-w-sm">{error}</p>
          <Button variant="secondary" className="h-11" onClick={() => window.location.reload()}>
            Seite neu laden
          </Button>
        </div>
      ) : (
      <main className={cn("flex-1 px-4 sm:px-8 py-4 sm:py-6 flex flex-col gap-4 sm:gap-6", viewMode === "floorplan" && COMPACT_TILES.main)}>
        {/* Status summary */}
        <div className={cn("grid grid-cols-2 sm:grid-cols-4 gap-3", viewMode === "floorplan" && COMPACT_TILES.row)}>
          {ALL_STATUSES.map((s) => {
            const cfg = tableStatusConfig[s];
            const count = tables.filter((t) => t.status === s).length;
            // An activity that is booked today or in use right now belongs
            // to what the room holds; the number stays that of the tables
            // (AR-09).
            const activities =
              s === "reserved" || s === "occupied"
                ? resources.filter((r) => r.floorStatus === s).length
                : 0;
            return (
              <div
                key={s}
                className={cn(
                  "bg-[var(--color-surface-container-lowest)] rounded-lg px-4 py-3 flex items-center gap-3",
                  viewMode === "floorplan" && COMPACT_TILES.tile,
                )}
                style={{ boxShadow: "var(--shadow-ambient)" }}
              >
                <span className={cn("w-2.5 h-2.5 rounded-full flex-shrink-0", cfg.dot)} />
                <div className={cn("min-w-0", viewMode === "floorplan" && COMPACT_TILES.figures)}>
                  <p
                    className={cn(
                      "font-display text-xl font-semibold text-[var(--color-on-surface)] leading-none",
                      viewMode === "floorplan" && COMPACT_TILES.count,
                    )}
                  >
                    {count}
                  </p>
                  <p className={cn("text-xs text-[var(--color-on-surface-variant)] mt-0.5", viewMode === "floorplan" && COMPACT_TILES.label)}>
                    {cfg.label}
                    {activities > 0 && (
                      <span data-testid={`tile-activities-${s}`}>
                        {" "}
                        · {activities} {activities === 1 ? "Aktivität" : "Aktivitäten"}
                      </span>
                    )}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        {/* Without the day's reservations nobody is named at a table and no
            next reservation is known: an occupied table then looks as if it
            had been marked by hand. */}
        {reservationsError && (
          <div
            role="alert"
            data-testid="tables-reservations-error"
            className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-[var(--color-on-surface)]"
          >
            <p className="min-w-0 flex-1 basis-64">
              <span className="font-semibold text-[var(--color-error)]">{reservationsError}</span>{" "}
              Wer an welchem Tisch sitzt und was als Nächstes reserviert ist, sehen Sie deshalb gerade nicht.
            </p>
            <Button variant="secondary" className="h-11" disabled={retrying} onClick={() => void retryReservations()}>
              Erneut versuchen
            </Button>
          </div>
        )}

        {tables.length === 0 && (
          <div className="flex flex-col items-start gap-3 py-2">
            <p className="text-sm text-[var(--color-on-surface)]">
              Es sind noch keine Tische angelegt.
              {canAddTable
                ? " Legen Sie den ersten Tisch an; auf dem Raumplan platzieren Sie ihn unter „Verwalten“."
                : " Tische legt eine Person mit der Berechtigung dafür an, zum Beispiel die Leitung."}
            </p>
            {canAddTable && (
              <Button className="h-11" onClick={() => openTableForm()}>
                <Plus className="w-4 h-4" />
                Ersten Tisch anlegen
              </Button>
            )}
          </div>
        )}

        {viewMode === "floorplan" && (
          <FloorPlanView
            readOnly
            onSelectTable={setInfoTable}
            onSelectResource={(r) => setInfoResourceId(r ? r.id : null)}
            selectedTableId={infoTableId}
          />
        )}

        {viewMode === "list" && (
          <div className="flex flex-col gap-6">
            <div className="flex items-center gap-1.5 flex-wrap">
              {areaFilters.map((area) => (
                <button
                  key={area}
                  onClick={() => setSelectedArea(area)}
                  type="button"
                  aria-pressed={selectedArea === area}
                  className={cn(
                    "px-3 min-h-9 [@media(pointer:coarse)]:min-h-11 rounded-md text-sm font-medium transition-colors",
                    selectedArea === area
                      ? "bg-[var(--color-primary)] text-white"
                      : "bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]"
                  )}
                >
                  {area === "all" ? "Alle Bereiche" : area}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
              {filteredTables.map((table) => {
                const hasCombinable = table.combinableWith.length > 0;
                const seated = seatedParties.filter((r) => reservationTableIds(r).includes(table.id));
                const party = seated[0];
                const over = party ? overtimeMinutes(party, now) : 0;
                const combinableNames = hasCombinable
                  ? table.combinableWith
                      .map((id) => tables.find((t) => t.id === id)?.name)
                      .filter(Boolean)
                      .join(", ")
                  : "";
                return (
                  <div
                    key={table.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setInfoTable(table)}
                    onKeyDown={(e) => {
                      // Only a key on the card itself: Enter or Space on the
                      // status button or a menu item inside bubbles up here and
                      // must do what that button does (S3CE-02).
                      if (e.target !== e.currentTarget) return;
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setInfoTable(table);
                      }
                    }}
                    className="rounded-lg p-3 relative cursor-pointer transition-shadow hover:shadow-md border text-left flex flex-col gap-2 min-w-0"
                    style={{
                      backgroundColor: statusTint(table.status),
                      borderColor: STATUS_COLOR_VARS[table.status],
                      boxShadow: "var(--shadow-ambient)",
                    }}
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      <div className="w-8 h-8 rounded-md bg-[var(--color-surface-container-low)] flex items-center justify-center shrink-0">
                        {table.shape === "round" ? (
                          <div className="w-4 h-4 rounded-full border-2 border-[var(--color-on-surface-variant)] opacity-50" />
                        ) : (
                          <Armchair className="w-4 h-4 text-[var(--color-on-surface-variant)]" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-display text-sm font-semibold text-[var(--color-on-surface)] leading-tight truncate">
                          {table.name}
                        </p>
                        <p className="text-xs text-[var(--color-on-surface-variant)] truncate">
                          {table.area}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {table.isOnlineBookable && (
                          <span
                            title="Online buchbar"
                            className="w-5 h-5 rounded-sm bg-[var(--color-primary)]/10 text-[var(--color-primary)] flex items-center justify-center"
                          >
                            <Globe className="w-3 h-3" />
                          </span>
                        )}
                        {(table.isCombinable || hasCombinable) && (
                          <span
                            title={combinableNames ? `Kombinierbar mit ${combinableNames}` : "Kombinierbar"}
                            className="w-5 h-5 rounded-sm bg-[var(--color-primary)]/10 text-[var(--color-primary)] flex items-center justify-center"
                          >
                            <Link2 className="w-3 h-3" />
                          </span>
                        )}
                      </div>
                    </div>

                    <p className="text-xs text-[var(--color-on-surface-variant)]">
                      {table.minCapacity}–{table.maxCapacity} Personen
                    </p>

                    {table.tags.some((id) => tagNameById[id]) && (
                      <p className="text-xs text-[var(--color-on-surface-variant)] break-words">
                        {table.tags.map((id) => tagNameById[id]).filter(Boolean).join(", ")}
                      </p>
                    )}

                    {party && (
                      <p className="text-xs text-[var(--color-on-surface)] break-words">
                        {guestName(party)}, {personsLabel(party.partySize)}, seit {seatedSinceLabel(party, now)}
                        {seated.length > 1 ? ` (und ${seated.length - 1} weitere)` : ""}
                      </p>
                    )}
                    {over > 0 && (
                      <p className="text-xs font-semibold text-[var(--color-error)]">
                        {over} Min. über der geplanten Zeit
                      </p>
                    )}

                    <div className="pt-2 border-t border-[var(--color-surface-container)]">
                      <StatusDropdown
                        tableId={table.id}
                        tableName={table.name}
                        currentStatus={table.status}
                        freeHint={
                          party
                            ? seated.length > 1
                              ? `Schließt die ${seated.length} Besuche ab, die gerade am Tisch sitzen.`
                              : guestName(party) === "Walk-in"
                              ? "Schließt den Walk-in-Besuch ab, der gerade am Tisch sitzt."
                              : `Schließt den Besuch von ${guestName(party)} ab, der gerade am Tisch sitzt.`
                            : reservationsError
                              ? "Schließt auch einen Besuch ab, der hier gerade sitzt. Bitte sehen Sie erst am Tisch nach."
                              : null
                        }
                      />
                    </div>
                  </div>
                );
              })}

              {canAddTable && tables.length > 0 && (
                <button
                  type="button"
                  onClick={() => openTableForm()}
                  className="rounded-lg p-3 border-2 border-dashed border-[var(--color-outline-variant)] flex flex-col items-center justify-center gap-1.5 text-[var(--color-on-surface-variant)] hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] transition-colors min-h-[104px]"
                >
                  <Plus className="w-5 h-5" />
                  <span className="text-sm font-medium">Neuer Tisch</span>
                </button>
              )}
            </div>
          </div>
        )}
      </main>
      )}

      {canAddTable && (
        <TableModal
          open={modal.type === "table-form"}
          onClose={closeModal}
          table={modal.type === "table-form" ? modal.table : undefined}
        />
      )}

      <TableInfoPanel table={infoTable} onClose={() => setInfoTable(null)} />
      <ResourceInfoPanel resource={infoResource} onClose={() => setInfoResourceId(null)} />
    </div>
  );
}
