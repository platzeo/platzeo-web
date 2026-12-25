"use client";

import { useState, useEffect, useMemo } from "react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { NumberInput } from "@/components/ui/number-input";
import { parseNumberInput } from "@/lib/number-input";
import { useAdminStore } from "@/lib/store";
import { adminErrorMessage } from "@/lib/admin-errors";
import { timeStrInTz, todayStr } from "@/lib/dates";
import { Link2, Users, Clock, AlertTriangle, Info } from "lucide-react";
import { cn } from "@/lib/utils";

import type { TableAvailability, CombinationGroup } from "./table-picker";
import { TagFilter } from "./tag-filter";

/** The time on the restaurant's clock, not on the browser's. */
function currentTimeHHMM(): string {
  return timeStrInTz(new Date());
}

export function WalkInModal() {
  const { modal, closeModal, addReservation, restaurant, showNotice } = useAdminStore();
  const open = modal.type === "new-reservation" && !!modal.walkIn;
  // Started from a table ("Walk-in platzieren" in its info panel): that
  // table comes first.
  const presetTableId = open && modal.type === "new-reservation" ? modal.tableId ?? "" : "";

  const today = todayStr();
  // The quick buttons cover the usual sizes; a larger group is typed in.
  // (`maxPartySize` is the limit for online bookings, not for the door.)
  const quickSizes = Math.min(12, Math.max(10, restaurant?.maxPartySize ?? 10));

  const [partySize, setPartySize] = useState(2);
  const [displayedPartySize, setDisplayedPartySize] = useState(2);
  // "Größere Gruppe" keeps what was typed (components/ui/number-input.tsx);
  // the party size follows it while the text is a number the field takes.
  const [groupText, setGroupText] = useState("");
  const [groupProblem, setGroupProblem] = useState<string | null>(null);
  const [time, setTime] = useState(currentTimeHHMM());
  const [requiredTagIds, setRequiredTagIds] = useState<string[]>([]);
  const [tables, setTables] = useState<TableAvailability[]>([]);
  const [combinations, setCombinations] = useState<CombinationGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      // A fresh form every time the dialog opens.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPartySize(2);
      setGroupText("");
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
    // The loading state of the request this effect starts.
    // eslint-disable-next-line react-hooks/set-state-in-effect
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

  const { recommended, recommendedCombos, fallback, larger } = useMemo(() => {
    const availTables = tables.filter((t) => t.status !== "maintenance" && !t.isBooked);
    const availCombos = combinations.filter((c) => !c.isBooked);

    const hasRequired = requiredTagIds.length > 0;
    const matchesTags = (tagIds: string[]) =>
      !hasRequired || requiredTagIds.every((id) => tagIds.includes(id));

    const rec = availTables
      .filter((t) =>
        t.fitsPartySize &&
        !t.hasWarning &&
        matchesTags(t.tags || []),
      )
      .sort((a, b) => a.maxCapacity - b.maxCapacity || a.name.localeCompare(b.name, "de"));

    const recC = availCombos
      .filter((c) =>
        c.fitsPartySize &&
        !c.hasWarning &&
        matchesTags(c.tags || []),
      )
      .sort((a, b) => a.combinedMaxCapacity - b.combinedMaxCapacity);

    // Fallback: tables that fit, with a reservation coming up or without the required tags.
    // Sort so tag-matching ones still appear first before tag-missing ones.
    const fb = availTables
      .filter((t) => t.fitsPartySize && !rec.includes(t))
      .sort((a, b) => {
        const ta = matchesTags(a.tags || []) ? 0 : 1;
        const tb = matchesTags(b.tags || []) ? 0 : 1;
        if (ta !== tb) return ta - tb;
        return a.maxCapacity - b.maxCapacity;
      });

    // Free tables that are meant for more people than this party. Offered
    // only when nothing fits: better a table for four than sending two
    // guests away (AO2-05).
    const big = availTables
      .filter((t) => !t.fitsPartySize && t.minCapacity > displayedPartySize && !t.hasWarning)
      .sort((a, b) => a.minCapacity - b.minCapacity || a.name.localeCompare(b.name, "de"));

    return { recommended: rec, recommendedCombos: recC, fallback: fb, larger: big };
  }, [tables, combinations, requiredTagIds, displayedPartySize]);

  const hasTagRequirement = requiredTagIds.length > 0;
  const noTagMatch = hasTagRequirement && recommended.length + recommendedCombos.length === 0 && fallback.length > 0;

  async function seat(tableId: string, combined: string[]) {
    if (submitting) return;
    if (groupProblem) {
      // The sentence stands at the field; nobody is seated with a refused number.
      setSubmitError(`Nicht gesetzt. Größere Gruppe: ${groupProblem}`);
      return;
    }
    setSubmitting(tableId);
    setSubmitError(null);
    try {
      // No guest data: the server books every walk-in on the restaurant's
      // one anonymous walk-in guest (lib/guest-placeholder.ts).
      await addReservation({
        date: today,
        time,
        partySize,
        firstName: "Walk-in",
        lastName: "",
        email: "",
        phone: "",
        tableId,
        combinedTableIds: combined.length > 1 ? combined : undefined,
        requiredTagIds: requiredTagIds.length > 0 ? requiredTagIds : undefined,
        source: "walkin",
        status: "seated",
      });
      closeModal();
      const names = (combined.length > 1 ? combined : [tableId])
        .map((id) => tables.find((t) => t.id === id)?.name)
        .filter(Boolean)
        .join(" + ");
      showNotice({
        text: `Walk-in mit ${partySize} ${partySize === 1 ? "Person" : "Personen"} an ${names ? `Tisch ${names}` : "den Tisch"} gesetzt.`,
      });
    } catch (err) {
      setSubmitError(adminErrorMessage(err, "Der Walk-in konnte nicht platziert werden."));
      setSubmitting(null);
    }
  }

  const partyOptions = Array.from({ length: quickSizes }, (_, i) => i + 1);

  // The table the dialog was opened for.
  const presetTable = presetTableId ? tables.find((t) => t.id === presetTableId) : undefined;
  const presetFree = !!presetTable && presetTable.status !== "maintenance" && !presetTable.isBooked;
  // It gets a card of its own at the top; the lists show the others.
  const others = <T extends { id: string }>(list: T[]) =>
    presetFree ? list.filter((t) => t.id !== presetTableId) : list;
  const presetFits = !!presetTable && presetTable.fitsPartySize;
  const hasAnyFit = recommended.length + recommendedCombos.length + fallback.length > 0;
  const hasPriorData = tables.length > 0 || combinations.length > 0;
  const showInitialLoading = loading && !hasPriorData;

  return (
    <Modal
      open={open}
      onClose={closeModal}
      title="Walk-in platzieren"
      className="max-w-2xl"
      // Above the button, on screen wherever the list of tables is scrolled to.
      error={submitError}
      footer={
        <div className="flex justify-end">
          <Button variant="secondary" onClick={closeModal} className="pointer-coarse:h-11">
            Abbrechen
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-6">
        {/* Party size – big touch buttons */}
        <div>
          <div className="flex items-center gap-2 mb-3">
            <Users className="w-4 h-4 text-[var(--color-on-surface-variant)]" />
            <span className="text-sm font-semibold text-[var(--color-on-surface)]">
              Anzahl Personen
            </span>
          </div>
          <div className="grid grid-cols-5 sm:grid-cols-10 gap-2">
            {partyOptions.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => {
                  setPartySize(n);
                  setGroupText("");
                }}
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
          <div className="flex items-center gap-2 mt-3 text-sm text-[var(--color-on-surface-variant)]">
            <label htmlFor="walkin-party-size">Größere Gruppe:</label>
            <NumberInput
              bare
              id="walkin-party-size"
              min={1}
              max={200}
              text={groupText}
              placeholder={String(quickSizes + 1)}
              onText={(text) => {
                setGroupText(text);
                const parsed = parseNumberInput(text, { min: 1, max: 200 });
                if (parsed.ok && parsed.value !== null) setPartySize(parsed.value);
              }}
              onProblem={setGroupProblem}
              aria-describedby={groupProblem ? "walkin-party-size-error" : undefined}
              className="input-underline w-20 h-11 text-center text-base font-display font-semibold text-[var(--color-on-surface)] bg-transparent"
            />
            <span>Personen</span>
          </div>
          {groupProblem && (
            <p id="walkin-party-size-error" className="text-xs text-[var(--color-error)] mt-1">
              {groupProblem}
            </p>
          )}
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
              aria-label="Uhrzeit"
              className="bg-transparent font-mono text-base text-[var(--color-on-surface)] border-b border-[var(--color-surface-container-high)] focus:border-[var(--color-primary)] outline-none px-1 min-h-11"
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
          <div className="text-sm font-semibold text-[var(--color-on-surface)] mb-2">
            Freie Tische für {displayedPartySize} {displayedPartySize === 1 ? "Person" : "Personen"}
          </div>

          {presetTable && !showInitialLoading && !presetFree && (
            <p className="text-sm text-[var(--color-warning,#7a5d00)] bg-[var(--color-warning-container,#fff3cd)] rounded px-3 py-2 mb-2">
              Tisch {presetTable.name} ist gerade nicht frei. Bitte einen anderen Tisch wählen.
            </p>
          )}
          {presetTable && !showInitialLoading && presetFree && (
            <div className="mb-3 grid grid-cols-2 sm:grid-cols-3 gap-3">
              <TableCard
                name={presetTable.name}
                area={presetTable.area}
                capacity={formatCap(presetTable.minCapacity, presetTable.maxCapacity)}
                hint={
                  presetFits
                    ? presetTable.hasWarning
                      ? `Ausgewählter Tisch · Folge-Res. ${presetTable.warningTime}`
                      : "Ausgewählter Tisch"
                    : `Nicht für ${displayedPartySize} ${displayedPartySize === 1 ? "Person" : "Personen"} vorgesehen`
                }
                warning={!presetFits || presetTable.hasWarning}
                recommended={presetFits}
                busy={submitting === presetTable.id}
                disabled={!!submitting || loading}
                onClick={() => seat(presetTable.id, [presetTable.id])}
              />
            </div>
          )}

          {showInitialLoading && (
            <div className="py-8 text-center text-xs text-[var(--color-outline)]">
              Lade Tische…
            </div>
          )}

          {!showInitialLoading && !hasAnyFit && !loading && others(larger).length === 0 && (
            <div className="py-8 text-center">
              <p className="text-sm text-[var(--color-on-surface-variant)]">
                Gerade ist kein passender Tisch frei.
              </p>
            </div>
          )}

          {!showInitialLoading && !hasAnyFit && !loading && others(larger).length > 0 && (
            <div>
              <p className="text-sm text-[var(--color-on-surface-variant)] mb-3">
                Gerade ist kein passender Tisch frei. Diese größeren Tische sind frei:
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {others(larger).map((t) => (
                  <TableCard
                    key={t.id}
                    name={t.name}
                    area={t.area}
                    capacity={formatCap(t.minCapacity, t.maxCapacity)}
                    hint="Größer als nötig"
                    warning
                    busy={submitting === t.id}
                    disabled={!!submitting}
                    onClick={() => seat(t.id, [t.id])}
                  />
                ))}
              </div>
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
              {others(recommended).map((t) => (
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
              {others(fallback).map((t) => {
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
          "text-sm font-semibold flex-shrink-0",
          recommended ? "text-[var(--color-primary)]" : "text-[var(--color-on-surface-variant)]",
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
