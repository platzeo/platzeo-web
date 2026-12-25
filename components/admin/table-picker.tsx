"use client";

import { useState, useEffect, useRef, useMemo } from "react";
import { Search, AlertTriangle, X, Clock, Link2, Star } from "lucide-react";
import { cn } from "@/lib/utils";
import { tableFit, tableFitNote } from "@/lib/table-fit";
import type { OnlineLimits } from "@/lib/staff-entry-warnings";

export interface TableAvailability {
  id: string;
  name: string;
  area: string;
  areaId: string | null;
  minCapacity: number;
  maxCapacity: number;
  status: string;
  shape: string;
  isCombinable: boolean;
  combinableWith: string[];
  tags: string[];
  isBooked: boolean;
  bookedTime: string | null;
  bookedPartySize: number | null;
  hasWarning: boolean;
  warningTime: string | null;
  warningPartySize: number | null;
  fitsPartySize: boolean;
}

export interface CombinationGroup {
  tableIds: string[];
  names: string[];
  areas: string[];
  tags: string[];
  combinedMinCapacity: number;
  combinedMaxCapacity: number;
  fitsPartySize: boolean;
  isBooked: boolean;
  bookedTableIds: string[];
  hasWarning: boolean;
  warningTableIds: string[];
  warningTime: string | null;
}

interface TablePickerProps {
  value: string;
  combinedTableIds: string[];
  onChange: (tableId: string, combinedTableIds: string[]) => void;
  date: string;
  time: string;
  partySize: number;
  /** The reservation being edited: its own slot does not count as taken. */
  excludeReservationId?: string;
  label?: string;
  /** What "no table chosen" is called: "Automatisch" in a new entry, "Kein Tisch" in an edit. */
  emptyLabel?: string;
  /** The limit for online arrivals at this time, for the hint of the form. */
  onStartLimit?: (limit: OnlineLimits["startLimit"]) => void;
}

const NOTHING = {
  tables: [] as TableAvailability[],
  combinations: [] as CombinationGroup[],
  warningMinutes: 30,
  /** The next time at which a table for the party is free, when none is now. */
  nextAvailableTime: null as string | null,
  startLimit: null as OnlineLimits["startLimit"],
};

/** Which tables are free for this day, time and party. What is known stays on screen while the next answer is on its way. */
export function useTableAvailability({
  active,
  date,
  time,
  partySize,
  excludeReservationId,
}: {
  active: boolean;
  date: string;
  time: string;
  partySize: number;
  excludeReservationId?: string;
}) {
  const [answer, setAnswer] = useState({ ...NOTHING, for: "" });
  const query =
    active && date && time
      ? `date=${date}&time=${time}&partySize=${partySize}${excludeReservationId ? `&exclude=${excludeReservationId}` : ""}`
      : "";

  useEffect(() => {
    if (!query) return;
    let cancelled = false;
    fetch(`/api/admin/tables/availability?${query}`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}))
      .then((data: Partial<typeof NOTHING>) => {
        if (cancelled) return;
        setAnswer({
          tables: data.tables ?? [],
          combinations: data.combinations ?? [],
          warningMinutes: data.warningMinutes ?? 30,
          nextAvailableTime: data.nextAvailableTime || null,
          startLimit: data.startLimit ?? null,
          for: query,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [query]);

  return { ...answer, loading: answer.for !== query };
}

export function TablePicker({
  value,
  combinedTableIds,
  onChange,
  date,
  time,
  partySize,
  excludeReservationId,
  label = "Tisch (optional)",
  emptyLabel = "Automatisch",
  onStartLimit,
}: TablePickerProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const { tables, combinations, warningMinutes, startLimit, loading } = useTableAvailability({
    active: true,
    date,
    time,
    partySize,
    excludeReservationId,
  });
  useEffect(() => {
    onStartLimit?.(startLimit);
  }, [onStartLimit, startLimit]);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Close on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }
    if (open) document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [open]);

  const selectedTable = tables.find((t) => t.id === value);
  const isComboSelected = combinedTableIds.length > 1;
  const selectedCombo = isComboSelected
    ? combinations.find(
        (c) =>
          c.tableIds.length === combinedTableIds.length &&
          c.tableIds.every((id) => combinedTableIds.includes(id)),
      )
    : null;

  // Categorize available tables + combos into: recommended, other, combos
  const { recommended, other, availableCombos } = useMemo(() => {
    function singleScore(t: TableAvailability): number {
      const fit = tableFit(t.minCapacity, t.maxCapacity, partySize);
      if (fit === "too_small") return 3;
      if (fit === "too_large") return 2;
      if (t.hasWarning) return 1;
      return 0;
    }

    function comboScore(c: CombinationGroup): number {
      const fit = tableFit(c.combinedMinCapacity, c.combinedMaxCapacity, partySize);
      if (fit === "too_small") return 3;
      if (fit === "too_large") return 2;
      if (c.hasWarning) return 1;
      return 0;
    }

    const q = search.toLowerCase().trim();

    // Filter available single tables (hide booked + maintenance)
    const available = tables.filter((t) => {
      if (t.status === "maintenance") return false;
      if (t.isBooked) return false;
      if (q && !t.name.toLowerCase().includes(q) && !t.area.toLowerCase().includes(q)) return false;
      return true;
    });

    // Recommended: the party is inside the table's own range, no warning
    const rec: TableAvailability[] = [];
    const oth: TableAvailability[] = [];

    for (const t of available) {
      if (t.fitsPartySize && !t.hasWarning) {
        rec.push(t);
      } else {
        oth.push(t);
      }
    }

    // Sort recommended: smallest capacity first (best fit)
    rec.sort((a, b) => a.maxCapacity - b.maxCapacity || a.name.localeCompare(b.name, "de"));

    // Sort other: warning tables first (still usable), then too large, then too small
    oth.sort((a, b) => {
      const sa = singleScore(a);
      const sb = singleScore(b);
      if (sa !== sb) return sa - sb;
      return a.name.localeCompare(b.name, "de");
    });

    // Filter available combos (hide fully booked)
    const combos = combinations.filter((c) => {
      if (c.isBooked) return false;
      if (
        q &&
        !c.names.some((n) => n.toLowerCase().includes(q)) &&
        !c.areas.some((a) => a.toLowerCase().includes(q))
      ) return false;
      return true;
    }).sort((a, b) => {
      const sa = comboScore(a);
      const sb = comboScore(b);
      if (sa !== sb) return sa - sb;
      return a.names.join(" + ").localeCompare(b.names.join(" + "), "de");
    });

    return { recommended: rec, other: oth, availableCombos: combos };
  }, [tables, combinations, search, partySize]);

  function handleSelectSingle(tableId: string) {
    onChange(tableId, tableId ? [tableId] : []);
    setOpen(false);
    setSearch("");
  }

  function handleSelectCombo(combo: CombinationGroup) {
    onChange(combo.tableIds[0], combo.tableIds);
    setOpen(false);
    setSearch("");
  }

  function getDisplayLabel(): string {
    if (!value) return emptyLabel;
    if (isComboSelected && selectedCombo) {
      return selectedCombo.names.join(" + ");
    }
    if (isComboSelected) {
      // A combination that is not offered (any more): name its tables.
      const names = combinedTableIds
        .map((id) => tables.find((t) => t.id === id)?.name)
        .filter(Boolean);
      if (names.length > 0) return names.join(" + ");
    }
    if (selectedTable) return selectedTable.area ? `${selectedTable.name} · ${selectedTable.area}` : selectedTable.name;
    return emptyLabel;
  }

  // Determine current selection status for the banner
  const selectionBooked = isComboSelected
    ? selectedCombo?.isBooked
    : selectedTable?.isBooked;
  const selectionWarning = isComboSelected
    ? selectedCombo?.hasWarning
    : selectedTable?.hasWarning;
  const selectionWarningTime = isComboSelected
    ? selectedCombo?.warningTime
    : selectedTable?.warningTime;
  const selectionBookedTime = isComboSelected
    ? null
    : selectedTable?.bookedTime;
  const selectionBookedPartySize = isComboSelected
    ? null
    : selectedTable?.bookedPartySize;

  const totalAvailable = recommended.length + other.length + availableCombos.length;

  return (
    <div className="flex flex-col gap-1" ref={containerRef}>
      <label className="text-sm font-medium text-[var(--color-on-surface-variant)]">
        {label}
      </label>

      {/* Trigger button */}
      <button
        type="button"
        onClick={() => {
          setOpen(!open);
          if (!open) setTimeout(() => inputRef.current?.focus(), 50);
        }}
        className={cn(
          "input-underline w-full min-h-11 py-2 text-sm pointer-coarse:text-base text-left flex items-center gap-2 bg-transparent",
          !value && "text-[var(--color-on-surface-variant)]",
          value && "text-[var(--color-on-surface)]",
        )}
      >
        {isComboSelected && (
          <Link2 className="w-3.5 h-3.5 text-[var(--color-primary)] flex-shrink-0" />
        )}
        <span className="flex-1 truncate">{getDisplayLabel()}</span>
        {value && selectionWarning && (
          <AlertTriangle className="w-3.5 h-3.5 text-[var(--color-warning,#e6a700)] flex-shrink-0" />
        )}
        {value && (
          <span
            role="button"
            tabIndex={0}
            onClick={(e) => {
              e.stopPropagation();
              onChange("", []);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                e.stopPropagation();
                onChange("", []);
              }
            }}
            className="inline-flex items-center justify-center p-0.5 pointer-coarse:p-4 pointer-coarse:-my-4 hover:bg-[var(--color-surface-container-high)] rounded cursor-pointer"
          >
            <X className="w-3 h-3 text-[var(--color-outline)]" />
          </span>
        )}
        <Search className="w-3.5 h-3.5 text-[var(--color-outline)] flex-shrink-0" />
      </button>

      {/* Warning banner for selected table/combo */}
      {value && selectionBooked && (
        <div className="flex items-start gap-1.5 text-xs text-[var(--color-error)] bg-[var(--color-error-container)] rounded px-2 py-1.5 mt-1">
          <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
          <span>
            {selectionBookedTime
              ? `Tisch ist um ${selectionBookedTime} Uhr belegt (${selectionBookedPartySize}P)`
              : isComboSelected
                ? "Ein oder mehrere Tische der Kombination sind bereits belegt"
                : "Der Tisch ist gerade nicht frei"}
          </span>
        </div>
      )}
      {value && !selectionBooked && selectionWarning && (
        <div className="flex items-start gap-1.5 text-xs text-[var(--color-warning,#7a5d00)] bg-[var(--color-warning-container,#fff3cd)] rounded px-2 py-1.5 mt-1">
          <Clock className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
          <span>
            Nächste Reservierung um {selectionWarningTime} Uhr &mdash; innerhalb
            von {warningMinutes} Min.
          </span>
        </div>
      )}

      {/* Dropdown */}
      {open && (
        <div className="relative z-50">
          <div className="absolute top-0 left-0 right-0 bg-[var(--color-surface-container-lowest)] border border-[var(--color-surface-container-high)] rounded-lg shadow-lg overflow-hidden max-h-72 flex flex-col">
            {/* Search input */}
            <div className="flex items-center gap-2 px-3 py-2 pointer-coarse:py-0 pointer-coarse:min-h-11 border-b border-[var(--color-surface-container)]">
              <Search className="w-3.5 h-3.5 text-[var(--color-outline)] flex-shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tisch suchen…"
                aria-label="Tisch suchen"
                className="flex-1 min-w-0 pointer-coarse:self-stretch pointer-coarse:min-h-11 text-base pointer-fine:text-sm bg-transparent outline-none text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)]"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="p-0.5"
                >
                  <X className="w-3 h-3 text-[var(--color-outline)]" />
                </button>
              )}
            </div>

            {/* Options list */}
            <div className="overflow-y-auto flex-1">
              {/* Auto option */}
              <button
                type="button"
                onClick={() => handleSelectSingle("")}
                className={cn(
                  "w-full text-left px-3 py-3 text-sm hover:bg-[var(--color-surface-container)] transition-colors flex items-center gap-2",
                  !value && "bg-[var(--color-surface-container)] font-medium",
                )}
              >
                <span className="text-[var(--color-on-surface-variant)]">
                  {emptyLabel}
                </span>
              </button>

              {loading && (
                <div className="px-3 py-4 text-xs text-[var(--color-outline)] text-center">
                  Laden…
                </div>
              )}

              {!loading && totalAvailable === 0 && search && (
                <div className="px-3 py-4 text-xs text-[var(--color-outline)] text-center">
                  Kein Tisch gefunden
                </div>
              )}

              {!loading && totalAvailable === 0 && !search && (
                <div className="px-3 py-4 text-xs text-[var(--color-outline)] text-center">
                  Keine verfügbaren Tische
                </div>
              )}

              {/* ── Recommended ── */}
              {!loading && recommended.length > 0 && (
                <>
                  <div className="px-3 pt-2 pb-1 flex items-center gap-1.5">
                    <Star className="w-3 h-3 text-[var(--color-primary)]" />
                    <span className="text-xs font-semibold text-[var(--color-primary)]">
                      Empfohlen
                    </span>
                  </div>
                  {recommended.map((t) => (
                    <TableRow
                      key={t.id}
                      table={t}
                      partySize={partySize}
                      isSelected={value === t.id && !isComboSelected}
                      onSelect={() => handleSelectSingle(t.id)}
                    />
                  ))}
                </>
              )}

              {/* ── Other available tables ── */}
              {!loading && other.length > 0 && (
                <>
                  <div className={cn("px-3 pt-2 pb-1", recommended.length > 0 && "border-t border-[var(--color-surface-container)] mt-1")}>
                    <span className="text-xs font-semibold text-[var(--color-on-surface-variant)]">
                      {recommended.length > 0 ? "Weitere Tische" : "Verfügbare Tische"}
                    </span>
                  </div>
                  {other.map((t) => (
                    <TableRow
                      key={t.id}
                      table={t}
                      partySize={partySize}
                      isSelected={value === t.id && !isComboSelected}
                      onSelect={() => handleSelectSingle(t.id)}
                    />
                  ))}
                </>
              )}

              {/* ── Combinations ── */}
              {!loading && availableCombos.length > 0 && (
                <>
                  <div className="px-3 pt-3 pb-1 border-t border-[var(--color-surface-container)] mt-1">
                    <span className="text-xs font-semibold text-[var(--color-on-surface-variant)]">
                      Kombinationen
                    </span>
                  </div>
                  {availableCombos.map((c) => {
                    const comboKey = [...c.tableIds].sort().join("+");
                    const isSelected =
                      isComboSelected &&
                      combinedTableIds.length === c.tableIds.length &&
                      c.tableIds.every((id) => combinedTableIds.includes(id));
                    const fit = tableFit(c.combinedMinCapacity, c.combinedMaxCapacity, partySize);
                    const fitNote = tableFitNote(fit, partySize);
                    return (
                      <button
                        key={comboKey}
                        type="button"
                        onClick={() => handleSelectCombo(c)}
                        className={cn(
                          "w-full text-left px-3 py-3 text-sm hover:bg-[var(--color-surface-container)] transition-colors",
                          isSelected && "bg-[var(--color-surface-container)] font-medium",
                        )}
                      >
                        <div className="flex items-center gap-2">
                          <Link2 className="w-3.5 h-3.5 text-[var(--color-primary)] flex-shrink-0" />
                          <span className="flex-1 truncate">
                            <span className="font-medium">
                              {c.names.join(" + ")}
                            </span>
                            {c.areas.length > 0 && (
                              <span className="text-[var(--color-on-surface-variant)]">
                                {" "} · {c.areas.join(", ")}
                              </span>
                            )}
                          </span>

                          {/* Combined capacity */}
                          <span
                            className={cn(
                              "text-xs flex-shrink-0",
                              fit === "too_small"
                                ? "text-[var(--color-error)]"
                                : fit === "too_large"
                                  ? "text-[var(--color-warning,#7a5d00)]"
                                  : "text-[var(--color-on-surface-variant)]",
                            )}
                          >
                            {c.combinedMinCapacity === c.combinedMaxCapacity
                              ? `${c.combinedMaxCapacity}P`
                              : `${c.combinedMinCapacity}–${c.combinedMaxCapacity}P`}
                          </span>

                          {/* Status indicators */}
                          {c.hasWarning && (
                            <AlertTriangle className="w-3.5 h-3.5 text-[var(--color-warning,#e6a700)] flex-shrink-0" />
                          )}
                          {!c.hasWarning && fit === "fits" && (
                            <span className="w-1.5 h-1.5 rounded-full bg-[var(--color-status-confirmed,#2e7d32)] flex-shrink-0" />
                          )}
                        </div>

                        {c.hasWarning && (
                          <p className="text-xs text-[var(--color-warning,#7a5d00)] mt-0.5 ml-5">
                            Nächste Res. um {c.warningTime}
                          </p>
                        )}
                        {fitNote && !c.hasWarning && (
                          <p
                            className={cn(
                              "text-xs mt-0.5 ml-5",
                              fit === "too_small" ? "text-[var(--color-error)]" : "text-[var(--color-warning,#7a5d00)]",
                            )}
                          >
                            {fitNote}
                          </p>
                        )}
                      </button>
                    );
                  })}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Renders a single table row in the dropdown */
function TableRow({
  table: t,
  partySize,
  isSelected,
  onSelect,
}: {
  table: TableAvailability;
  partySize: number;
  isSelected: boolean;
  onSelect: () => void;
}) {
  const fit = tableFit(t.minCapacity, t.maxCapacity, partySize);
  const fitNote = tableFitNote(fit, partySize);

  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "w-full text-left px-3 py-3 text-sm hover:bg-[var(--color-surface-container)] transition-colors",
        isSelected && "bg-[var(--color-surface-container)] font-medium",
      )}
    >
      <div className="flex items-center gap-2">
        <span className="flex-1 truncate">
          <span className="font-medium">{t.name}</span>
          {t.area && (
            <span className="text-[var(--color-on-surface-variant)]"> · {t.area}</span>
          )}
        </span>

        {/* Capacity */}
        <span
          className={cn(
            "text-xs flex-shrink-0",
            fit === "too_small"
              ? "text-[var(--color-error)]"
              : fit === "too_large"
                ? "text-[var(--color-warning,#7a5d00)]"
                : "text-[var(--color-on-surface-variant)]",
          )}
        >
          {t.minCapacity === t.maxCapacity
            ? `${t.maxCapacity}P`
            : `${t.minCapacity}–${t.maxCapacity}P`}
        </span>

        {/* Status indicators */}
        {t.hasWarning && (
          <AlertTriangle className="w-3.5 h-3.5 text-[var(--color-warning,#e6a700)] flex-shrink-0" />
        )}
        {!t.hasWarning && fit === "fits" && (
          <span className="w-1.5 h-1.5 rounded-full bg-[var(--color-status-confirmed,#2e7d32)] flex-shrink-0" />
        )}
      </div>

      {/* Subtitle hints */}
      {t.hasWarning && (
        <p className="text-xs text-[var(--color-warning,#7a5d00)] mt-0.5">
          Nächste Res. um {t.warningTime} ({t.warningPartySize}P)
        </p>
      )}
      {fitNote && !t.hasWarning && (
        <p
          className={cn(
            "text-xs mt-0.5",
            fit === "too_small" ? "text-[var(--color-error)]" : "text-[var(--color-warning,#7a5d00)]",
          )}
        >
          {fitNote}
        </p>
      )}
    </button>
  );
}
