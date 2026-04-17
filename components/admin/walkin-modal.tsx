"use client";

import { useState, useEffect, useMemo } from "react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { useAdminStore } from "@/lib/store";
import { localDateStr } from "@/lib/utils";
import { Link2, Users, Clock, AlertTriangle, Info } from "lucide-react";
import { cn } from "@/lib/utils";

import type { TableAvailability, CombinationGroup } from "./table-picker";
import { TagFilter } from "./tag-filter";

function currentTimeHHMM(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function isOversized(maxCapacity: number, partySize: number): boolean {
  if (partySize <= 0) return false;
  return maxCapacity > partySize + 1;
}

export function WalkInModal() {
  const { modal, closeModal, addReservation, restaurant } = useAdminStore();
  const open = modal.type === "new-reservation" && !!modal.walkIn;

  const today = localDateStr();
  const maxPartySize = restaurant?.maxPartySize ?? 10;

  const [partySize, setPartySize] = useState(2);
  const [displayedPartySize, setDisplayedPartySize] = useState(2);
  const [time, setTime] = useState(currentTimeHHMM());
  const [requiredTagIds, setRequiredTagIds] = useState<string[]>([]);
  const [tables, setTables] = useState<TableAvailability[]>([]);
  const [combinations, setCombinations] = useState<CombinationGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setPartySize(2);
      setDisplayedPartySize(2);
      setTables([]);
      setCombinations([]);
      setTime(currentTimeHHMM());
      setRequiredTagIds([]);
      setSubmitError(null);
      setSubmitting(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    setLoading(true);

    fetch(
      `/api/admin/tables/availability?date=${today}&time=${time}&partySize=${partySize}`,
      { credentials: "include" },
    )
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        setTables(data.tables || []);
        setCombinations(data.combinations || []);
        setDisplayedPartySize(partySize);
      })
      .catch(() => {
        if (!cancelled) { setTables([]); setCombinations([]); }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, [open, today, time, partySize]);

  const { recommended, recommendedCombos, fallback } = useMemo(() => {
    const availTables = tables.filter((t) => t.status !== "maintenance" && !t.isBooked);
    const availCombos = combinations.filter((c) => !c.isBooked);

    const hasRequired = requiredTagIds.length > 0;
    const matchesTags = (tagIds: string[]) =>
      !hasRequired || requiredTagIds.every((id) => tagIds.includes(id));

    const rec = availTables
      .filter((t) =>
        t.fitsPartySize &&
        !isOversized(t.maxCapacity, displayedPartySize) &&
        !t.hasWarning &&
        matchesTags(t.tags || []),
      )
      .sort((a, b) => a.maxCapacity - b.maxCapacity || a.name.localeCompare(b.name, "de"));

    const recC = availCombos
      .filter((c) =>
        c.fitsPartySize &&
        !isOversized(c.combinedMaxCapacity, displayedPartySize) &&
        !c.hasWarning &&
        matchesTags(c.tags || []),
      )
      .sort((a, b) => a.combinedMaxCapacity - b.combinedMaxCapacity);

    // Fallback: tables that fit (even if oversized / warning / missing required tags).
    // Sort so tag-matching ones still appear first before tag-missing ones.
    const fb = availTables
      .filter((t) => t.fitsPartySize && !rec.includes(t))
      .sort((a, b) => {
        const ta = matchesTags(a.tags || []) ? 0 : 1;
        const tb = matchesTags(b.tags || []) ? 0 : 1;
        if (ta !== tb) return ta - tb;
        return a.maxCapacity - b.maxCapacity;
      });

    return { recommended: rec, recommendedCombos: recC, fallback: fb };
  }, [tables, combinations, displayedPartySize, requiredTagIds]);

  const hasTagRequirement = requiredTagIds.length > 0;
  const noTagMatch = hasTagRequirement && recommended.length + recommendedCombos.length === 0 && fallback.length > 0;

  async function seat(tableId: string, combined: string[]) {
    if (submitting) return;
    setSubmitting(tableId);
    setSubmitError(null);
    try {
      await addReservation({
        date: today,
        time,
        partySize,
        firstName: "Walk-in",
        lastName: `${time} · ${partySize}P`,
        email: `${Date.now()}@walkin.platzeo.de`,
        phone: "",
        tableId,
        combinedTableIds: combined.length > 1 ? combined : undefined,
        requiredTagIds: requiredTagIds.length > 0 ? requiredTagIds : undefined,
        source: "walkin",
        status: "seated",
      });
    } catch (err: any) {
      setSubmitError(err.message || "Fehler beim Platzieren");
      setSubmitting(null);
    }
  }

  const partyOptions = Array.from({ length: maxPartySize }, (_, i) => i + 1);
  const hasAnyFit = recommended.length + recommendedCombos.length + fallback.length > 0;
  const hasPriorData = tables.length > 0 || combinations.length > 0;
  const showInitialLoading = loading && !hasPriorData;

  return (
    <Modal open={open} onClose={closeModal} title="Walk-in platzieren" className="max-w-2xl">
      <div className="flex flex-col gap-6">
        {/* Party size – big touch buttons */}
        <div>
          <div className="flex items-center gap-2 mb-3">
            <Users className="w-4 h-4 text-[var(--color-on-surface-variant)]" />
            <span className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
              Anzahl Personen
            </span>
          </div>
          <div className="grid grid-cols-5 sm:grid-cols-10 gap-2">
            {partyOptions.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setPartySize(n)}
                className={cn(
                  "h-14 rounded-lg font-display text-xl font-semibold transition-all",
                  partySize === n
                    ? "bg-[var(--color-primary)] text-white shadow-md scale-[1.02]"
                    : "bg-[var(--color-surface-container)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)]",
                )}
              >
                {n}
              </button>
            ))}
          </div>
        </div>

        {/* Time + Tag filter */}
        <div className="flex flex-col sm:flex-row sm:items-end gap-3 sm:gap-6">
          <div className="flex items-center gap-2 text-xs text-[var(--color-on-surface-variant)]">
            <Clock className="w-3.5 h-3.5" />
            <span>Platzieren um</span>
            <input
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="bg-transparent font-mono text-sm text-[var(--color-on-surface)] border-b border-[var(--color-surface-container-high)] focus:border-[var(--color-primary)] outline-none px-1"
            />
          </div>
          <div className="flex-1 min-w-0 sm:max-w-xs">
            <TagFilter
              selectedTagIds={requiredTagIds}
              onChange={setRequiredTagIds}
              label="Muss-Tags"
              compact
            />
          </div>
        </div>

        {/* Table cards */}
        <div>
          <div className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-2">
            Verfügbare Tische für {displayedPartySize} {displayedPartySize === 1 ? "Person" : "Personen"}
          </div>

          {showInitialLoading && (
            <div className="py-8 text-center text-xs text-[var(--color-outline)]">
              Lade Tische…
            </div>
          )}

          {!showInitialLoading && !hasAnyFit && !loading && (
            <div className="py-8 text-center">
              <p className="text-sm text-[var(--color-on-surface-variant)]">
                Kein passender Tisch verfügbar
              </p>
            </div>
          )}

          {!showInitialLoading && noTagMatch && (
            <div className="flex items-start gap-1.5 text-xs text-[var(--color-warning,#7a5d00)] bg-[var(--color-warning-container,#fff3cd)] rounded px-3 py-2 mb-2">
              <Info className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
              <span>Kein Tisch mit den gewählten Tags frei – nächste Alternativen unten.</span>
            </div>
          )}

          {!showInitialLoading && hasAnyFit && (
            <div
              className={cn(
                "grid grid-cols-2 sm:grid-cols-3 gap-3 transition-opacity duration-150",
                loading && "opacity-60",
              )}
              aria-busy={loading || undefined}
            >
              {recommended.map((t) => (
                <TableCard
                  key={t.id}
                  name={t.name}
                  area={t.area}
                  capacity={formatCap(t.minCapacity, t.maxCapacity)}
                  recommended
                  busy={submitting === t.id}
                  disabled={!!submitting || loading}
                  onClick={() => seat(t.id, [t.id])}
                />
              ))}
              {recommendedCombos.map((c) => {
                const key = [...c.tableIds].sort().join("+");
                return (
                  <TableCard
                    key={key}
                    name={c.names.join(" + ")}
                    area={c.areas.join(", ")}
                    capacity={formatCap(c.combinedMinCapacity, c.combinedMaxCapacity)}
                    recommended
                    combo
                    busy={submitting === c.tableIds[0]}
                    disabled={!!submitting || loading}
                    onClick={() => seat(c.tableIds[0], c.tableIds)}
                  />
                );
              })}
              {fallback.map((t) => {
                const oversized = isOversized(t.maxCapacity, displayedPartySize);
                const tagMiss =
                  hasTagRequirement &&
                  !requiredTagIds.every((id) => (t.tags || []).includes(id));
                return (
                  <TableCard
                    key={t.id}
                    name={t.name}
                    area={t.area}
                    capacity={formatCap(t.minCapacity, t.maxCapacity)}
                    hint={
                      tagMiss
                        ? "Ohne gewählte Tags"
                        : t.hasWarning
                          ? `Folge-Res. ${t.warningTime}`
                          : oversized
                            ? `Groß für ${displayedPartySize}P`
                            : undefined
                    }
                    warning={t.hasWarning || tagMiss}
                    busy={submitting === t.id}
                    disabled={!!submitting || loading}
                    onClick={() => seat(t.id, [t.id])}
                  />
                );
              })}
            </div>
          )}
        </div>

        {submitError && (
          <p className="text-xs text-[var(--color-error)] bg-[var(--color-error-container)] rounded-md px-3 py-2">
            {submitError}
          </p>
        )}

        <div className="flex justify-end">
          <Button variant="secondary" onClick={closeModal}>
            Abbrechen
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function formatCap(min: number, max: number): string {
  return min === max ? `${max}P` : `${min}–${max}P`;
}

function TableCard({
  name,
  area,
  capacity,
  recommended,
  combo,
  hint,
  warning,
  busy,
  disabled,
  onClick,
}: {
  name: string;
  area?: string;
  capacity: string;
  recommended?: boolean;
  combo?: boolean;
  hint?: string;
  warning?: boolean;
  busy?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "relative p-4 rounded-xl text-left transition-all flex flex-col gap-1 min-h-[96px]",
        "border-2",
        recommended
          ? "border-[var(--color-primary)] bg-[var(--color-primary)]/5 hover:bg-[var(--color-primary)]/10"
          : "border-[var(--color-surface-container-high)] bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)]",
        busy && "opacity-60",
        disabled && !busy && "opacity-40 pointer-events-none",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {combo && <Link2 className="w-3.5 h-3.5 text-[var(--color-primary)] flex-shrink-0" />}
          <span className="font-display text-lg font-semibold text-[var(--color-on-surface)] truncate">
            {name}
          </span>
        </div>
        <span className={cn(
          "text-xs font-bold px-2 py-0.5 rounded-full flex-shrink-0",
          recommended
            ? "bg-[var(--color-primary)] text-white"
            : "bg-[var(--color-surface-container-highest)] text-[var(--color-on-surface-variant)]",
        )}>
          {capacity}
        </span>
      </div>
      {area && (
        <p className="text-xs text-[var(--color-on-surface-variant)] truncate">
          {area}
        </p>
      )}
      {hint && (
        <div className="flex items-center gap-1 mt-1 text-[11px] text-[var(--color-warning,#7a5d00)]">
          {warning && <AlertTriangle className="w-3 h-3" />}
          <span>{hint}</span>
        </div>
      )}
      {busy && (
        <span className="absolute inset-0 flex items-center justify-center rounded-xl bg-[var(--color-surface-container-lowest)]/60 text-xs font-medium text-[var(--color-primary)]">
          Platzieren…
        </span>
      )}
    </button>
  );
}
