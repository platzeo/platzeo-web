"use client";

import { useState, useEffect, useRef, useMemo } from "react";
import { Modal } from "@/components/ui/modal";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useAdminStore } from "@/lib/store";
import { generateTimeSlots } from "@/lib/utils";
import { todayStr } from "@/lib/dates";
import type { ReservationStatus } from "@/lib/types";
import { adminReservationSchema, zodFieldErrors } from "@/lib/validations";
import {
  Search, AlertTriangle, X, Clock, Link2, Star, Check, Info,
} from "lucide-react";
import { cn } from "@/lib/utils";

import type { TableAvailability, CombinationGroup } from "./table-picker";
import { TagFilter } from "./tag-filter";

const SOURCE_OPTIONS = [
  { value: "phone",  label: "Telefon" },
  { value: "walkin", label: "Walk-in" },
  { value: "online", label: "Online" },
];

const OCCASIONS = [
  { value: "",           label: "Kein besonderer Anlass" },
  { value: "Geburtstag", label: "Geburtstag" },
  { value: "Jubiläum",   label: "Jubiläum" },
  { value: "Business",   label: "Geschäftsessen" },
  { value: "Hochzeit",   label: "Hochzeit" },
  { value: "Sonstiges",  label: "Sonstiges" },
];

const STATUS_OPTIONS = [
  { value: "confirmed", label: "Bestätigt" },
  { value: "pending",   label: "Anfrage (unbestätigt)" },
  { value: "seated",    label: "Sofort platziert" },
];

function emptyForm(today: string) {
  return {
    date: today,
    time: "18:00",
    partySize: 2,
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    tableId: "",
    combinedTableIds: [] as string[],
    requiredTagIds: [] as string[],
    source: "phone" as const,
    occasion: "",
    notes: "",
    status: "confirmed" as ReservationStatus,
  };
}

function isOversized(maxCapacity: number, partySize: number): boolean {
  if (partySize <= 0) return false;
  return maxCapacity > partySize + 1;
}

export function NewReservationModal() {
  const { modal, closeModal, addReservation, restaurant } = useAdminStore();
  const open = modal.type === "new-reservation" && !modal.walkIn;

  // The restaurant's today, not the browser's.
  const today = todayStr();
  const slotInterval = restaurant?.slotIntervalMinutes ?? 30;
  const maxPartySize = restaurant?.maxPartySize ?? 8;
  const timeSlots = generateTimeSlots("10:00", "23:30", slotInterval);

  const [form, setForm] = useState(() => emptyForm(today));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Table availability state
  const [tables, setTables] = useState<TableAvailability[]>([]);
  const [combinations, setCombinations] = useState<CombinationGroup[]>([]);
  const [warningMinutes, setWarningMinutes] = useState(30);
  const [nextAvailableTime, setNextAvailableTime] = useState<string | null>(null);
  const [tableLoading, setTableLoading] = useState(false);
  const [tableSearch, setTableSearch] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  // Reset form each time the modal opens
  useEffect(() => {
    if (open) {
      setForm(emptyForm(today));
      setErrors({});
      setSubmitError(null);
      setTableSearch("");
    }
  }, [open, today]);

  // Fetch table availability when date/time/partySize change
  useEffect(() => {
    if (!open || !form.date || !form.time) return;

    let cancelled = false;
    setTableLoading(true);

    fetch(
      `/api/admin/tables/availability?date=${form.date}&time=${form.time}&partySize=${form.partySize}`,
      { credentials: "include" },
    )
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        setTables(data.tables || []);
        setCombinations(data.combinations || []);
        setWarningMinutes(data.warningMinutes ?? 30);
        setNextAvailableTime(data.nextAvailableTime || null);
      })
      .catch(() => {
        if (!cancelled) { setTables([]); setCombinations([]); }
      })
      .finally(() => {
        if (!cancelled) setTableLoading(false);
      });

    return () => { cancelled = true; };
  }, [open, form.date, form.time, form.partySize]);

  function set<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: "" }));
  }

  function selectTable(tableId: string, combined: string[]) {
    setForm((f) => ({ ...f, tableId: tableId, combinedTableIds: combined }));
  }

  function validateField(field: string) {
    const result = adminReservationSchema.safeParse(form);
    if (result.success) {
      setErrors((e) => { const n = { ...e }; delete n[field]; return n; });
    } else {
      const fieldError = result.error.issues.find((i) => i.path[0] === field);
      if (fieldError) {
        setErrors((e) => ({ ...e, [field]: fieldError.message }));
      } else {
        setErrors((e) => { const n = { ...e }; delete n[field]; return n; });
      }
    }
  }

  function validate(): boolean {
    const result = adminReservationSchema.safeParse(form);
    if (result.success) {
      setErrors({});
      return true;
    }
    setErrors(zodFieldErrors(result.error));
    return false;
  }

  async function handleSubmit() {
    if (!validate()) return;
    setSubmitError(null);
    try {
      await addReservation({
        ...form,
        tableId:  form.tableId  || undefined,
        combinedTableIds: form.combinedTableIds.length > 1 ? form.combinedTableIds : undefined,
        requiredTagIds: form.requiredTagIds.length > 0 ? form.requiredTagIds : undefined,
        occasion: form.occasion || undefined,
        notes:    form.notes    || undefined,
      });
    } catch (err: any) {
      setSubmitError(err.message || "Fehler beim Anlegen der Reservierung");
    }
  }

  // ── Table categorization ──────────────────────────────────────────
  const isComboSelected = form.combinedTableIds.length > 1;
  const selectedTable = tables.find((t) => t.id === form.tableId);
  const selectedCombo = isComboSelected
    ? combinations.find(
        (c) =>
          c.tableIds.length === form.combinedTableIds.length &&
          c.tableIds.every((id) => form.combinedTableIds.includes(id)),
      )
    : null;

  const { recommended, other, recommendedCombos, otherCombos } = useMemo(() => {
    const q = tableSearch.toLowerCase().trim();
    const required = form.requiredTagIds;
    const hasRequired = required.length > 0;
    const matchesTags = (tagIds: string[]) =>
      !hasRequired || required.every((id) => tagIds.includes(id));

    const available = tables.filter((t) => {
      if (t.status === "maintenance" || t.isBooked) return false;
      if (q && !t.name.toLowerCase().includes(q) && !t.area.toLowerCase().includes(q)) return false;
      return true;
    });

    const rec: TableAvailability[] = [];
    const oth: TableAvailability[] = [];

    for (const t of available) {
      const tagOk = matchesTags(t.tags || []);
      const fitsWell = t.fitsPartySize && !isOversized(t.maxCapacity, form.partySize) && !t.hasWarning;
      if (tagOk && fitsWell) {
        rec.push(t);
      } else {
        oth.push(t);
      }
    }

    rec.sort((a, b) => a.maxCapacity - b.maxCapacity || a.name.localeCompare(b.name, "de"));
    oth.sort((a, b) => {
      const sa = scoreTableWithTags(a, required);
      const sb = scoreTableWithTags(b, required);
      if (sa !== sb) return sa - sb;
      return a.name.localeCompare(b.name, "de");
    });

    const availCombos = combinations.filter((c) => {
      if (c.isBooked) return false;
      if (q && !c.names.some((n) => n.toLowerCase().includes(q)) && !c.areas.some((a) => a.toLowerCase().includes(q))) return false;
      return true;
    });

    const recC: CombinationGroup[] = [];
    const othC: CombinationGroup[] = [];

    for (const c of availCombos) {
      const tagOk = matchesTags(c.tags || []);
      const fitsWell = c.fitsPartySize && !isOversized(c.combinedMaxCapacity, form.partySize) && !c.hasWarning;
      if (tagOk && fitsWell) {
        recC.push(c);
      } else {
        othC.push(c);
      }
    }

    recC.sort((a, b) => a.combinedMaxCapacity - b.combinedMaxCapacity || a.names.join(" + ").localeCompare(b.names.join(" + "), "de"));
    othC.sort((a, b) => {
      const sa = scoreComboWithTags(a, required);
      const sb = scoreComboWithTags(b, required);
      if (sa !== sb) return sa - sb;
      return a.names.join(" + ").localeCompare(b.names.join(" + "), "de");
    });

    return { recommended: rec, other: oth, recommendedCombos: recC, otherCombos: othC };
  }, [tables, combinations, tableSearch, form.partySize, form.requiredTagIds]);

  function scoreTableWithTags(t: TableAvailability, required: string[]): number {
    // Penalize missing required tags heaviest so tag-matching fallbacks still
    // win over tag-missing ones.
    const tagMiss = required.length > 0 && !required.every((id) => (t.tags || []).includes(id));
    let s = tagMiss ? 4 : 0;
    if (!t.fitsPartySize) s += 3;
    else if (isOversized(t.maxCapacity, form.partySize)) s += 2;
    else if (t.hasWarning) s += 1;
    return s;
  }

  function scoreComboWithTags(c: CombinationGroup, required: string[]): number {
    const tagMiss = required.length > 0 && !required.every((id) => (c.tags || []).includes(id));
    let s = tagMiss ? 4 : 0;
    if (!c.fitsPartySize) s += 3;
    else if (isOversized(c.combinedMaxCapacity, form.partySize)) s += 2;
    else if (c.hasWarning) s += 1;
    return s;
  }

  const totalAvailable = recommended.length + other.length + recommendedCombos.length + otherCombos.length;
  const hasRecommended = recommended.length + recommendedCombos.length > 0;
  const noneFitPartySize = form.partySize > 0 && totalAvailable > 0 &&
    [...recommended, ...other].every((t) => !t.fitsPartySize) &&
    [...recommendedCombos, ...otherCombos].every((c) => !c.fitsPartySize);
  const hasTagRequirement = form.requiredTagIds.length > 0;
  const noTagMatch = hasTagRequirement && !hasRecommended && totalAvailable > 0;

  // Selection warning state
  const selectionWarning = isComboSelected ? selectedCombo?.hasWarning : selectedTable?.hasWarning;
  const selectionWarningTime = isComboSelected ? selectedCombo?.warningTime : selectedTable?.warningTime;

  return (
    <Modal open={open} onClose={closeModal} title="Neue Reservierung anlegen" className="max-w-3xl">
      <div className="flex flex-col md:flex-row gap-6 max-h-[80vh] md:h-[520px]">
        {/* ── Left: Form fields ───────────────────────────────────── */}
        <div className="flex-1 min-w-0 flex flex-col gap-4 overflow-y-auto">
          {/* Date, Time, Party size - compact row */}
          <div className="grid grid-cols-2 sm:grid-cols-[1fr_1fr_auto] gap-3 items-end">
            <Input
              label="Datum *"
              type="date"
              value={form.date}
              min={today}
              onChange={(e) => set("date", e.target.value)}
              error={errors.date}
            />
            <Select
              label="Uhrzeit *"
              value={form.time}
              onChange={(e) => set("time", e.target.value)}
              options={timeSlots.map((s) => ({ value: s, label: s }))}
              error={errors.time}
            />
            <div className="flex flex-col gap-1">
              <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
                Personen
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => set("partySize", Math.max(1, form.partySize - 1))}
                  className="w-8 h-8 rounded-md bg-[var(--color-surface-container)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)] transition-colors text-base font-medium leading-none flex items-center justify-center"
                >
                  −
                </button>
                <span className="w-6 text-center font-display font-semibold text-base text-[var(--color-on-surface)]">
                  {form.partySize}
                </span>
                <button
                  type="button"
                  onClick={() => set("partySize", Math.min(maxPartySize, form.partySize + 1))}
                  className="w-8 h-8 rounded-md bg-[var(--color-surface-container)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)] transition-colors text-base font-medium leading-none flex items-center justify-center"
                >
                  +
                </button>
              </div>
            </div>
          </div>

          {/* Guest info */}
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Vorname *"
              value={form.firstName}
              onChange={(e) => set("firstName", e.target.value)}
              onBlur={() => validateField("firstName")}
              placeholder="Maria"
              error={errors.firstName}
            />
            <Input
              label="Nachname *"
              value={form.lastName}
              onChange={(e) => set("lastName", e.target.value)}
              onBlur={() => validateField("lastName")}
              placeholder="Müller"
              error={errors.lastName}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="E-Mail *"
              type="email"
              value={form.email}
              onChange={(e) => set("email", e.target.value)}
              onBlur={() => validateField("email")}
              placeholder="maria@example.de"
              error={errors.email}
            />
            <Input
              label="Telefon *"
              type="tel"
              value={form.phone}
              onChange={(e) => set("phone", e.target.value)}
              onBlur={() => validateField("phone")}
              placeholder="+49 151 …"
              error={errors.phone}
            />
          </div>

          {/* Source, Status, Occasion - compact */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <Select
              label="Kanal"
              value={form.source}
              onChange={(e) => set("source", e.target.value as typeof form.source)}
              options={SOURCE_OPTIONS}
            />
            <Select
              label="Status"
              value={form.status}
              onChange={(e) => set("status", e.target.value as ReservationStatus)}
              options={STATUS_OPTIONS}
            />
            <Select
              label="Anlass"
              value={form.occasion}
              onChange={(e) => set("occasion", e.target.value)}
              options={OCCASIONS}
            />
          </div>

          {/* Notes */}
          <div className="flex flex-col gap-1">
            <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
              Notizen
            </label>
            <textarea
              value={form.notes}
              onChange={(e) => set("notes", e.target.value)}
              placeholder="Allergien, besondere Wünsche…"
              rows={2}
              className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] resize-none"
            />
          </div>

          {/* Submit error */}
          {submitError && (
            <p className="text-xs text-[var(--color-error)] bg-[var(--color-error-container)] rounded-md px-3 py-2">
              {submitError}
            </p>
          )}

          {/* Actions */}
          <div className="flex gap-3 pt-2 border-t border-[var(--color-surface-container)] mt-auto">
            <Button variant="secondary" onClick={closeModal} className="flex-1">
              Abbrechen
            </Button>
            <Button onClick={handleSubmit} className="flex-1">
              Reservierung anlegen
            </Button>
          </div>
        </div>

        {/* ── Right: Table selection panel ─────────────────────────── */}
        <div className="md:w-64 flex-shrink-0 flex flex-col overflow-hidden border-t md:border-t-0 md:border-l border-[var(--color-surface-container)] pt-4 md:pt-0 md:pl-6 max-h-[300px] md:max-h-none">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
              Tischauswahl
            </h3>
            {form.tableId && (
              <button
                type="button"
                onClick={() => selectTable("", [])}
                className="text-[10px] font-bold uppercase tracking-[0.05em] text-[var(--color-primary)] hover:underline"
              >
                Auto
              </button>
            )}
          </div>

          {/* Tag filter */}
          <div className="mb-3">
            <TagFilter
              selectedTagIds={form.requiredTagIds}
              onChange={(ids) => set("requiredTagIds", ids)}
              label="Muss-Tags"
              compact
            />
          </div>

          {/* Search */}
          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-md bg-[var(--color-surface-container)] mb-3">
            <Search className="w-3.5 h-3.5 text-[var(--color-outline)] flex-shrink-0" />
            <input
              ref={searchRef}
              type="text"
              value={tableSearch}
              onChange={(e) => setTableSearch(e.target.value)}
              placeholder="Suchen…"
              className="flex-1 text-xs bg-transparent outline-none text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)]"
            />
            {tableSearch && (
              <button type="button" onClick={() => setTableSearch("")} className="p-0.5">
                <X className="w-3 h-3 text-[var(--color-outline)]" />
              </button>
            )}
          </div>

          {/* No tag match banner */}
          {noTagMatch && (
            <div className="flex items-start gap-1.5 text-xs text-[var(--color-warning,#7a5d00)] bg-[var(--color-warning-container,#fff3cd)] rounded px-2 py-1.5 mb-3">
              <Info className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
              <span>Kein passender Tisch mit diesen Tags – nächste Alternativen unten.</span>
            </div>
          )}

          {/* Warning banner */}
          {form.tableId && selectionWarning && (
            <div className="flex items-start gap-1.5 text-xs text-[var(--color-warning,#7a5d00)] bg-[var(--color-warning-container,#fff3cd)] rounded px-2 py-1.5 mb-3">
              <Clock className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
              <span>Res. um {selectionWarningTime} - {warningMinutes} Min.</span>
            </div>
          )}

          {/* Table list */}
          <div className={cn("flex-1 overflow-y-auto -mr-2 pr-2 space-y-0.5", tableLoading && "opacity-50 pointer-events-none transition-opacity")}>
            {/* Auto option – hidden when no tables fit */}
            {totalAvailable > 0 && !noneFitPartySize && (
              <TableOption
                selected={!form.tableId}
                onClick={() => selectTable("", [])}
                label="Automatisch"
                sublabel="Bester verfügbarer Tisch"
              />
            )}

            {/* No tables at all */}
            {totalAvailable === 0 && !tableSearch && (
              <div className="py-5 px-2 text-center">
                <p className="text-xs text-[var(--color-on-surface-variant)]">
                  Keine verfügbaren Tische um {form.time} Uhr
                </p>
                {nextAvailableTime && (
                  <button
                    type="button"
                    onClick={() => set("time", nextAvailableTime!)}
                    className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--color-primary)]/10 text-[var(--color-primary)] text-xs font-medium hover:bg-[var(--color-primary)]/15 transition-colors"
                  >
                    <Clock className="w-3 h-3" />
                    {nextAvailableTime} Uhr verfügbar
                  </button>
                )}
                {!nextAvailableTime && (
                  <p className="text-[10px] text-[var(--color-outline)] mt-1">
                    Heute keine weiteren Tische frei
                  </p>
                )}
              </div>
            )}
            {totalAvailable === 0 && tableSearch && (
              <div className="py-6 text-xs text-[var(--color-outline)] text-center">
                Kein Tisch gefunden
              </div>
            )}

            {/* Tables exist but none fit the party size */}
            {noneFitPartySize && nextAvailableTime && !tableSearch && (
              <div className="py-3 px-2 text-center">
                <p className="text-xs text-[var(--color-on-surface-variant)]">
                  Kein passender Tisch für {form.partySize}P um {form.time} Uhr
                </p>
                <button
                  type="button"
                  onClick={() => set("time", nextAvailableTime!)}
                  className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--color-primary)]/10 text-[var(--color-primary)] text-xs font-medium hover:bg-[var(--color-primary)]/15 transition-colors"
                >
                  <Clock className="w-3 h-3" />
                  {nextAvailableTime} Uhr verfügbar
                </button>
              </div>
            )}

            {/* Recommended (single tables + combos) */}
            {hasRecommended && (
              <>
                <SectionLabel icon={<Star className="w-3 h-3" />} color="primary">
                  Empfohlen
                </SectionLabel>
                {recommended.map((t) => (
                  <TableOption
                    key={t.id}
                    selected={form.tableId === t.id && !isComboSelected}
                    onClick={() => selectTable(t.id, [t.id])}
                    label={t.name}
                    sublabel={t.area}
                    capacity={formatCapacity(t)}
                    indicator="green"
                  />
                ))}
                {recommendedCombos.map((c) => {
                  const comboKey = [...c.tableIds].sort().join("+");
                  const isSelected =
                    isComboSelected &&
                    form.combinedTableIds.length === c.tableIds.length &&
                    c.tableIds.every((id: string) => form.combinedTableIds.includes(id));
                  return (
                    <TableOption
                      key={comboKey}
                      selected={isSelected}
                      onClick={() => selectTable(c.tableIds[0], c.tableIds)}
                      label={c.names.join(" + ")}
                      comboNames={c.names}
                      sublabel={c.areas.join(", ")}
                      capacity={
                        c.combinedMinCapacity === c.combinedMaxCapacity
                          ? `${c.combinedMaxCapacity}P`
                          : `${c.combinedMinCapacity}–${c.combinedMaxCapacity}P`
                      }
                      indicator="green"
                    />
                  );
                })}
              </>
            )}

            {/* Other single tables */}
            {other.length > 0 && (
              <>
                <SectionLabel>
                  {hasRecommended ? "Weitere" : "Verfügbar"}
                </SectionLabel>
                {other.map((t) => {
                  const oversized = t.fitsPartySize && isOversized(t.maxCapacity, form.partySize);
                  return (
                    <TableOption
                      key={t.id}
                      selected={form.tableId === t.id && !isComboSelected}
                      onClick={() => selectTable(t.id, [t.id])}
                      label={t.name}
                      sublabel={t.area}
                      capacity={formatCapacity(t)}
                      indicator={t.hasWarning ? "warning" : oversized ? "yellow" : !t.fitsPartySize ? "red" : "green"}
                      hint={
                        t.hasWarning
                          ? `Res. ${t.warningTime} (${t.warningPartySize}P)`
                          : oversized
                            ? `Groß für ${form.partySize}P`
                            : !t.fitsPartySize
                              ? `Passt nicht`
                              : undefined
                      }
                    />
                  );
                })}
              </>
            )}

            {/* Other combinations */}
            {otherCombos.length > 0 && (
              <>
                <SectionLabel icon={<Link2 className="w-3 h-3" />}>
                  {hasRecommended ? "Weitere Kombinationen" : "Kombinationen"}
                </SectionLabel>
                {otherCombos.map((c) => {
                  const comboKey = [...c.tableIds].sort().join("+");
                  const isSelected =
                    isComboSelected &&
                    form.combinedTableIds.length === c.tableIds.length &&
                    c.tableIds.every((id: string) => form.combinedTableIds.includes(id));
                  const oversized = isOversized(c.combinedMaxCapacity, form.partySize);
                  return (
                    <TableOption
                      key={comboKey}
                      selected={isSelected}
                      onClick={() => selectTable(c.tableIds[0], c.tableIds)}
                      label={c.names.join(" + ")}
                      comboNames={c.names}
                      sublabel={c.areas.join(", ")}
                      capacity={
                        c.combinedMinCapacity === c.combinedMaxCapacity
                          ? `${c.combinedMaxCapacity}P`
                          : `${c.combinedMinCapacity}–${c.combinedMaxCapacity}P`
                      }
                      indicator={c.hasWarning ? "warning" : oversized ? "yellow" : !c.fitsPartySize ? "red" : "green"}
                      hint={
                        c.hasWarning
                          ? `Res. ${c.warningTime}`
                          : oversized
                            ? `Groß für ${form.partySize}P`
                            : undefined
                      }
                    />
                  );
                })}
              </>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}

// ── Helper components ──────────────────────────────────────────────

function formatCapacity(t: TableAvailability) {
  return t.minCapacity === t.maxCapacity
    ? `${t.maxCapacity}P`
    : `${t.minCapacity}–${t.maxCapacity}P`;
}

function SectionLabel({
  children,
  icon,
  color,
}: {
  children: React.ReactNode;
  icon?: React.ReactNode;
  color?: "primary";
}) {
  return (
    <div className="flex items-center gap-1.5 pt-3 pb-1 px-1">
      {icon && (
        <span className={cn(
          color === "primary" ? "text-[var(--color-primary)]" : "text-[var(--color-outline)]",
        )}>
          {icon}
        </span>
      )}
      <span className={cn(
        "text-[10px] font-bold uppercase tracking-[0.08em]",
        color === "primary" ? "text-[var(--color-primary)]" : "text-[var(--color-outline)]",
      )}>
        {children}
      </span>
    </div>
  );
}

function TableOption({
  selected,
  onClick,
  label,
  comboNames,
  sublabel,
  capacity,
  indicator,
  hint,
}: {
  selected: boolean;
  onClick: () => void;
  label: string;
  comboNames?: string[];
  sublabel?: string;
  capacity?: string;
  indicator?: "green" | "yellow" | "warning" | "red";
  hint?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "w-full text-left px-2.5 py-2 rounded-md text-xs transition-colors flex items-start gap-2 group",
        selected
          ? "bg-[var(--color-primary)]/8"
          : "hover:bg-[var(--color-surface-container)]",
      )}
    >
      {/* Selection indicator */}
      <div className={cn(
        "w-4 h-4 rounded-full border flex items-center justify-center flex-shrink-0 mt-0.5 transition-colors",
        selected
          ? "border-[var(--color-primary)] bg-[var(--color-primary)]"
          : "border-[var(--color-outline-variant)] group-hover:border-[var(--color-outline)]",
      )}>
        {selected && <Check className="w-2.5 h-2.5 text-white" />}
      </div>

      {/* Content */}
      <div className="flex-1 min-w-0">
        {comboNames ? (
          <div className="flex items-start gap-1.5">
            <Link2 className="w-3 h-3 text-[var(--color-primary)] flex-shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              {comboNames.map((name, i) => (
                <span key={i} className="font-medium text-[var(--color-on-surface)]">
                  {i > 0 && <span className="text-[var(--color-outline)] mx-0.5">+</span>}
                  {name}
                </span>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-1.5">
            <span className="font-medium truncate text-[var(--color-on-surface)]">
              {label}
            </span>
          </div>
        )}
        <div className="flex items-center gap-1.5 mt-0.5">
          {sublabel && (
            <p className="text-[var(--color-on-surface-variant)] truncate">
              {sublabel}
            </p>
          )}
          {capacity && (
            <span className={cn(
              "text-[10px] px-1.5 py-0 rounded-full font-medium whitespace-nowrap",
              indicator === "red"
                ? "bg-[var(--color-error-container)] text-[var(--color-error)]"
                : indicator === "yellow" || indicator === "warning"
                  ? "bg-[var(--color-warning-container,#fff3cd)] text-[var(--color-warning,#7a5d00)]"
                  : "bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)]",
            )}>
              {capacity}
            </span>
          )}
          {indicator === "green" && (
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--color-status-confirmed,#2e7d32)] flex-shrink-0" />
          )}
          {indicator === "warning" && (
            <AlertTriangle className="w-3 h-3 text-[var(--color-warning,#e6a700)] flex-shrink-0" />
          )}
        </div>
        {hint && (
          <p className={cn(
            "mt-0.5",
            indicator === "red" ? "text-[var(--color-error)]" : "text-[var(--color-warning,#7a5d00)]",
          )}>
            {hint}
          </p>
        )}
      </div>
    </button>
  );
}
