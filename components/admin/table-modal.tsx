"use client";

import { useState, useEffect, useId, useMemo, useRef } from "react";
import { Plus, Search, X, BookmarkPlus, Bookmark, Check } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useAdminStore } from "@/lib/store";
import { useAccess } from "@/components/access-provider";
import { ApiError } from "@/lib/api";
import { adminErrorMessage } from "@/lib/admin-errors";
import { revealFirstInvalid } from "@/components/admin/error-line";
import type { Table, SeatLayout, TablePreset } from "@/lib/types";
import { tableSchema, zodFieldErrors } from "@/lib/validations";
import { NumberInput, useNumberProblems } from "@/components/ui/number-input";
import { cn } from "@/lib/utils";

// ── Defaults for size presets ────────────────────────────────────────

const SIZE_DEFAULTS: Record<
  string,
  Record<string, { w: number; h: number }>
> = {
  rect: { sm: { w: 7, h: 5 }, md: { w: 10, h: 7 }, lg: { w: 14, h: 9 } },
  round: { sm: { w: 5, h: 5 }, md: { w: 7, h: 7 }, lg: { w: 10, h: 10 } },
};

// ── Visual table preview with seats ──────────────────────────────────

const SIZE_LABELS: Record<string, string> = { sm: "S", md: "M", lg: "L" };

function TablePreview({
  shape,
  seatLayout,
  totalSeats,
  size,
  dims,
}: {
  shape: "rect" | "round";
  seatLayout: SeatLayout;
  totalSeats: number;
  size: string;
  dims: { w: number; h: number };
}) {
  const isRound = shape === "round";
  // Preview box: fixed 160×120
  const boxW = 160;
  const boxH = 120;
  // Scale table size proportionally from dims (range ~3-30)
  // Map to pixel range: min 30px, max ~110px width, fitting within the box
  const scale = 4;
  const tW = Math.max(30, Math.min(110, dims.w * scale));
  const tH = Math.max(24, Math.min(90, dims.h * scale));
  const cx = boxW / 2;
  const cy = boxH / 2;
  const pad = 10;
  const seatR = 5;

  const seats: { x: number; y: number }[] = [];

  if (isRound) {
    const r = tW / 2 + pad;
    for (let i = 0; i < totalSeats; i++) {
      const angle = (2 * Math.PI * i) / totalSeats - Math.PI / 2;
      seats.push({ x: cx + Math.cos(angle) * r, y: cy + Math.sin(angle) * r });
    }
  } else {
    const left = cx - tW / 2;
    const top = cy - tH / 2;
    // Top
    for (let i = 0; i < seatLayout.top; i++) {
      seats.push({
        x: left + (tW / (seatLayout.top + 1)) * (i + 1),
        y: top - pad,
      });
    }
    // Bottom
    for (let i = 0; i < seatLayout.bottom; i++) {
      seats.push({
        x: left + (tW / (seatLayout.bottom + 1)) * (i + 1),
        y: top + tH + pad,
      });
    }
    // Left
    for (let i = 0; i < seatLayout.left; i++) {
      seats.push({
        x: left - pad,
        y: top + (tH / (seatLayout.left + 1)) * (i + 1),
      });
    }
    // Right
    for (let i = 0; i < seatLayout.right; i++) {
      seats.push({
        x: left + tW + pad,
        y: top + (tH / (seatLayout.right + 1)) * (i + 1),
      });
    }
  }

  return (
    <svg width={boxW} height={boxH} className="mx-auto">
      {/* Seats */}
      {seats.map((s, i) => (
        <circle
          key={i}
          cx={s.x}
          cy={s.y}
          r={seatR}
          fill="var(--color-outline-variant)"
          opacity={0.5}
        />
      ))}
      {/* Table body */}
      {isRound ? (
        <circle
          cx={cx}
          cy={cy}
          r={tW / 2}
          fill="var(--color-surface-container)"
          stroke="var(--color-outline-variant)"
          strokeWidth={2}
        />
      ) : (
        <rect
          x={cx - tW / 2}
          y={cy - tH / 2}
          width={tW}
          height={tH}
          rx={4}
          fill="var(--color-surface-container)"
          stroke="var(--color-outline-variant)"
          strokeWidth={2}
        />
      )}
      {/* Seat count */}
      <text
        x={cx}
        y={cy - 4}
        textAnchor="middle"
        dominantBaseline="middle"
        fill="var(--color-on-surface-variant)"
        fontSize={14}
        fontWeight={600}
      >
        {totalSeats}P
      </text>
      {/* Size label */}
      <text
        x={cx}
        y={cy + 12}
        textAnchor="middle"
        dominantBaseline="middle"
        fill="var(--color-on-surface-variant)"
        fontSize={10}
        opacity={0.7}
      >
        {SIZE_LABELS[size] ?? size.toUpperCase()} · {dims.w}×{dims.h}
      </text>
    </svg>
  );
}

// ── Edge seat input ──────────────────────────────────────────────────

function EdgeInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs text-[var(--color-on-surface-variant)] w-14 shrink-0">
        {label}
      </span>
      <button
        type="button"
        onClick={() => onChange(Math.max(0, value - 1))}
        aria-label={`${label}: ein Platz weniger`}
        className="w-6 h-6 pointer-coarse:w-11 pointer-coarse:h-11 rounded flex items-center justify-center bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)] text-sm font-bold transition-colors"
      >
        -
      </button>
      <span className="w-5 text-center text-sm font-semibold text-[var(--color-on-surface)] tabular-nums">
        {value}
      </span>
      <button
        type="button"
        onClick={() => onChange(Math.min(20, value + 1))}
        aria-label={`${label}: ein Platz mehr`}
        className="w-6 h-6 pointer-coarse:w-11 pointer-coarse:h-11 rounded flex items-center justify-center bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)] text-sm font-bold transition-colors"
      >
        +
      </button>
    </div>
  );
}

// ── Error line of a field ────────────────────────────────────────────
// The line is always there, empty or not. An error that appears or goes
// away when a field loses the focus then moves nothing, and the button the
// pointer is on its way to stays where it was.

/** No table seats more; larger numbers are typing slips. */
const MAX_TABLE_SEATS = 999;

function FieldError({ id, message }: { id?: string; message?: string }) {
  return (
    <p id={id} role={message ? "alert" : undefined} className="min-h-4 text-xs leading-4 text-[var(--color-error)]">
      {message}
    </p>
  );
}

// ── Main component ───────────────────────────────────────────────────

interface TableModalProps {
  open: boolean;
  onClose: () => void;
  table?: Table;
}

export function TableModal({ open, onClose, table }: TableModalProps) {
  const {
    areas,
    tables,
    tags,
    createTable,
    updateTable,
    createTag,
    tablePresets,
    saveTablePreset,
    deleteTablePreset,
  } = useAdminStore();
  // Presets are part of the floor plan (`floorplan.edit`); using one is not.
  const { can } = useAccess();
  const canEditPresets = can("floorplan.edit");
  const formId = useId();
  const capacityErrorId = useId();
  const nameErrorId = useId();

  const [name, setName] = useState("");
  const [areaId, setAreaId] = useState("");
  const [minCapacity, setMinCapacity] = useState(1);
  const [maxCapacity, setMaxCapacity] = useState(2);
  const [isOnlineBookable, setIsOnlineBookable] = useState(true);
  const [isCombinable, setIsCombinable] = useState(false);
  const [shape, setShape] = useState<"rect" | "round">("rect");
  const [size, setSize] = useState<"sm" | "md" | "lg">("md");
  const [floorWidth, setFloorWidth] = useState<number | null>(null);
  const [floorHeight, setFloorHeight] = useState<number | null>(null);
  const [seatLayout, setSeatLayout] = useState<SeatLayout>({
    top: 1,
    bottom: 1,
    left: 0,
    right: 0,
  });
  const [useSeatLayout, setUseSeatLayout] = useState(false);
  const [combinableWith, setCombinableWith] = useState<string[]>([]);
  const [combiSeatsLost, setCombiSeatsLost] = useState<Record<string, number>>({});
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // What the server said when it refused the whole form.
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // "Als Vorlage speichern": the name is typed into a field of the form.
  const [presetName, setPresetName] = useState<string | null>(null);
  const [presetToDelete, setPresetToDelete] = useState<string | null>(null);
  // The form as it was opened, to know whether something was typed.
  const [pristine, setPristine] = useState<string | null>(null);
  // Which saved preset the current form was last filled from (for highlight).
  const [appliedPresetId, setAppliedPresetId] = useState<string | null>(null);

  // Effective dimensions
  const effectiveDims = useMemo(() => {
    if (floorWidth != null && floorHeight != null)
      return { w: floorWidth, h: floorHeight };
    return SIZE_DEFAULTS[shape]?.[size] ?? { w: 10, h: 7 };
  }, [shape, size, floorWidth, floorHeight]);

  const totalSeats = useMemo(
    () =>
      useSeatLayout
        ? seatLayout.top + seatLayout.bottom + seatLayout.left + seatLayout.right
        : maxCapacity,
    [useSeatLayout, seatLayout, maxCapacity],
  );

  // Pre-fill when editing
  useEffect(() => {
    if (!open) return;
    if (table) {
      setName(table.name);
      const area = areas.find((a) => a.name === table.area);
      setAreaId(area?.id || "");
      setMinCapacity(table.minCapacity);
      setMaxCapacity(table.maxCapacity);
      setIsOnlineBookable(table.isOnlineBookable);
      setIsCombinable(table.isCombinable);
      setShape(table.shape ?? "rect");
      setSize(table.size ?? "md");
      setFloorWidth(table.floorWidth ?? null);
      setFloorHeight(table.floorHeight ?? null);
      if (table.seatLayout) {
        setSeatLayout(table.seatLayout);
        setUseSeatLayout(true);
      } else {
        setSeatLayout({ top: 1, bottom: 1, left: 0, right: 0 });
        setUseSeatLayout(false);
      }
      setCombinableWith(table.combinableWith ?? []);
      setCombiSeatsLost(table.combiSeatsLost ?? {});
      setSelectedTagIds(table.tags ?? []);
    } else {
      setName("");
      setAreaId(areas[0]?.id || "");
      setMinCapacity(1);
      setMaxCapacity(2);
      setIsOnlineBookable(true);
      setIsCombinable(false);
      setShape("rect");
      setSize("md");
      setFloorWidth(null);
      setFloorHeight(null);
      setSeatLayout({ top: 1, bottom: 1, left: 0, right: 0 });
      setUseSeatLayout(false);
      setCombinableWith([]);
      setCombiSeatsLost({});
      setSelectedTagIds([]);
    }
    setErrors({});
    setFormError(null);
    setPresetName(null);
    setPresetToDelete(null);
    setPristine(null);
    setAppliedPresetId(null);
  }, [open, table, areas]);

  // Unsaved input: closing by Escape or a click next to the dialog asks first.
  const snapshot = JSON.stringify([
    name, areaId, minCapacity, maxCapacity, isOnlineBookable, isCombinable, shape, size,
    floorWidth, floorHeight, useSeatLayout ? seatLayout : null, combinableWith, combiSeatsLost, selectedTagIds,
  ]);
  if (open && pristine === null) setPristine(snapshot);
  // Number fields whose text is refused (components/ui/number-input.tsx):
  // the form keeps their last valid value and does not send meanwhile.
  const numbers = useNumberProblems();
  const dirty = open && pristine !== null && (pristine !== snapshot || numbers.invalid);

  function validateField(field: string) {
    const data = {
      name: name.trim(),
      areaId: areaId || null,
      minCapacity,
      maxCapacity,
      isOnlineBookable,
      isCombinable,
    };
    const result = tableSchema.safeParse(data);
    if (result.success) {
      setErrors((e) => { const n = { ...e }; delete n[field]; return n; });
    } else {
      const err = result.error.issues.find((i) => i.path[0] === field);
      if (err) {
        setErrors((e) => ({ ...e, [field]: err.message }));
      } else {
        setErrors((e) => { const n = { ...e }; delete n[field]; return n; });
      }
    }
  }

  // Min and max depend on each other: both are checked when either is left.
  function validateCapacity() {
    const result = tableSchema.safeParse({
      name: name.trim() || "x",
      areaId: areaId || null,
      minCapacity,
      maxCapacity,
      isOnlineBookable,
      isCombinable,
    });
    setErrors((e) => {
      const next = { ...e };
      delete next.minCapacity;
      delete next.maxCapacity;
      if (!result.success) {
        for (const issue of result.error.issues) {
          const key = issue.path[0];
          if ((key === "minCapacity" || key === "maxCapacity") && !next[key]) next[key] = issue.message;
        }
      }
      return next;
    });
  }

  function validate(): boolean {
    const data = {
      name: name.trim(),
      areaId: areaId || null,
      minCapacity,
      maxCapacity,
      isOnlineBookable,
      isCombinable,
    };
    const result = tableSchema.safeParse(data);
    if (result.success) {
      setErrors({});
      return true;
    }
    setErrors(zodFieldErrors(result.error));
    return false;
  }

  /** The field with the message may be a screen above the buttons. */
  function revealInvalid() {
    revealFirstInvalid(document.getElementById(formId));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (numbers.invalid) {
      // The sentence stands at the field.
      revealInvalid();
      return;
    }
    if (!validate()) {
      revealInvalid();
      return;
    }

    const data: Record<string, unknown> = {
      name: name.trim(),
      areaId: areaId || null,
      minCapacity,
      maxCapacity,
      isOnlineBookable,
      isCombinable: isCombinable || combinableWith.length > 0,
      shape,
      size,
      floorWidth: floorWidth,
      floorHeight: floorHeight,
      seatLayout: useSeatLayout ? seatLayout : null,
      combinableWith,
      combiSeatsLost: Object.fromEntries(
        Object.entries(combiSeatsLost).filter(([id]) => combinableWith.includes(id)),
      ),
      tags: selectedTagIds,
    };

    setSaving(true);
    setFormError(null);
    try {
      if (table) {
        await updateTable(table.id, data);
      } else {
        await createTable(data);
      }
    } catch (err) {
      // The server names the field when it can (a name that is taken, a
      // capacity that does not fit); anything else stands next to the button.
      const fields = err instanceof ApiError ? err.fieldErrors : undefined;
      const known = fields
        ? Object.fromEntries(
            Object.entries(fields).filter(([key]) => key === "name" || key === "minCapacity" || key === "maxCapacity"),
          )
        : {};
      if (Object.keys(known).length > 0) {
        setErrors(known);
        revealInvalid();
      } else setFormError(adminErrorMessage(err, "Der Tisch konnte nicht gespeichert werden. Bitte versuchen Sie es erneut."));
    } finally {
      setSaving(false);
    }
  }

  // Fill the form from a saved preset (everything except the table's own
  // name/area/tags — those are per-table, the preset is about shape & seats).
  function applyPreset(p: TablePreset) {
    setShape(p.shape);
    setSize(p.size);
    setFloorWidth(p.floorWidth);
    setFloorHeight(p.floorHeight);
    setMinCapacity(p.minCapacity);
    setMaxCapacity(p.maxCapacity);
    setIsOnlineBookable(p.isOnlineBookable);
    setIsCombinable(p.isCombinable);
    if (p.seatLayout) {
      setSeatLayout(p.seatLayout);
      setUseSeatLayout(true);
    } else {
      setUseSeatLayout(false);
    }
    setAppliedPresetId(p.id);
  }

  // Capture the current form's shape/dimensions/seats as a reusable preset.
  // The name is asked for in the form itself (Enter saves, Escape cancels).
  function startPresetName() {
    setPresetToDelete(null);
    setPresetName(name.trim() || `${maxCapacity}er ${shape === "round" ? "rund" : "eckig"}`);
  }

  async function handleSaveAsPreset() {
    const trimmed = (presetName ?? "").trim();
    if (!trimmed) return;
    setPresetName(null);
    const preset: TablePreset = {
      id: crypto.randomUUID(),
      name: trimmed.slice(0, 60),
      shape,
      size,
      floorWidth,
      floorHeight,
      seatLayout: useSeatLayout ? seatLayout : null,
      minCapacity,
      maxCapacity,
      isOnlineBookable,
      isCombinable: isCombinable || combinableWith.length > 0,
    };
    await saveTablePreset(preset);
    setAppliedPresetId(preset.id);
  }

  function toggleCombinableWith(id: string) {
    setCombinableWith((prev) => {
      if (prev.includes(id)) {
        setCombiSeatsLost((sl) => {
          const rest = { ...sl };
          delete rest[id];
          return rest;
        });
        return prev.filter((x) => x !== id);
      }
      return [...prev, id];
    });
  }

  const areaOptions = [
    { value: "", label: "- Kein Bereich -" },
    ...areas.filter((a) => a.isActive).map((a) => ({ value: a.id, label: a.name })),
  ];

  const combinableCandidates = tables.filter((t) => t.id !== table?.id);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={table ? "Tisch bearbeiten" : "Neuer Tisch"}
      className="max-w-3xl"
      dirty={dirty}
      footer={
        // Outside the scrolling form: nothing the form does moves these.
        <div className="flex items-center justify-end gap-2">
          <p role={formError ? "alert" : undefined} className="flex-1 min-w-0 text-xs leading-4 text-[var(--color-error)]">
            {formError}
          </p>
          <Button type="button" variant="ghost" size="sm" onClick={onClose} className="pointer-coarse:h-11">
            Abbrechen
          </Button>
          <Button type="submit" form={formId} size="sm" disabled={saving} className="pointer-coarse:h-11">
            {saving ? "Speichern…" : table ? "Speichern" : "Erstellen"}
          </Button>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} noValidate className="flex flex-col gap-5">
        {/* ── Saved table presets ─────────────────────────────────── */}
        <div className="rounded-lg bg-[var(--color-surface-container)] px-3 py-2.5">
          <div className="flex items-center justify-between gap-2 mb-2">
            <p className="text-sm font-semibold text-[var(--color-on-surface)]">
              Vorlagen
            </p>
            {canEditPresets && presetName === null && (
              <button
                type="button"
                onClick={startPresetName}
                className="flex items-center gap-1 text-[11px] pointer-coarse:text-xs pointer-coarse:min-h-11 font-medium text-[var(--color-primary)] hover:underline"
                title="Aktuelle Maße & Sitzplätze als Vorlage speichern"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                Als Vorlage speichern
              </button>
            )}
          </div>
          {presetName !== null && (
            <div className="flex items-center gap-1 mb-2">
              <input
                type="text"
                value={presetName}
                maxLength={60}
                autoFocus
                aria-label="Name der Vorlage"
                placeholder="Name der Vorlage"
                enterKeyHint="done"
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setPresetName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    // Not the table form: only the preset is saved.
                    e.preventDefault();
                    handleSaveAsPreset();
                  } else if (e.key === "Escape") {
                    // Not the dialog either: only this field closes.
                    e.preventDefault();
                    e.stopPropagation();
                    e.nativeEvent.stopImmediatePropagation();
                    setPresetName(null);
                  }
                }}
                className="flex-1 min-w-0 h-8 pointer-coarse:h-11 px-2 rounded-md text-sm pointer-coarse:text-base bg-[var(--color-surface-container-lowest)] border border-[var(--color-outline-variant)] focus:border-[var(--color-primary)] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleSaveAsPreset}
                disabled={presetName.trim() === ""}
                title="Vorlage speichern"
                aria-label="Vorlage speichern"
                className="w-8 h-8 pointer-coarse:w-11 pointer-coarse:h-11 flex-shrink-0 rounded-md flex items-center justify-center text-[var(--color-primary)] hover:bg-[var(--color-primary)]/10 disabled:opacity-40"
              >
                <Check className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setPresetName(null)}
                title="Abbrechen"
                aria-label="Abbrechen"
                className="w-8 h-8 pointer-coarse:w-11 pointer-coarse:h-11 flex-shrink-0 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
          {tablePresets.length === 0 ? (
            <p className="text-[11px] text-[var(--color-on-surface-variant)]">
              Noch keine Vorlagen. Stellen Sie Form, Größe und Sitzplätze ein
              und speichern Sie sie, um sie für weitere Tische zu verwenden.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {tablePresets.map((p) => {
                const active = appliedPresetId === p.id;
                const seats = p.seatLayout
                  ? p.seatLayout.top + p.seatLayout.bottom + p.seatLayout.left + p.seatLayout.right
                  : p.maxCapacity;
                return (
                  <span
                    key={p.id}
                    className={cn(
                      "inline-flex items-center rounded-full text-xs transition-colors",
                      active
                        ? "bg-[var(--color-primary)] text-white"
                        : "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-highest)]",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => applyPreset(p)}
                      className="flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 pointer-coarse:min-h-11"
                      title={`Vorlage „${p.name}“ anwenden`}
                    >
                      <Bookmark className="w-3 h-3 flex-shrink-0" />
                      <span className="font-medium">{p.name}</span>
                      <span className={cn("text-[10px]", active ? "text-white/70" : "text-[var(--color-on-surface-variant)]")}>
                        {p.shape === "round" ? "rund" : "eckig"} · {seats}P
                      </span>
                    </button>
                    {canEditPresets && presetToDelete !== p.id && (
                      <button
                        type="button"
                        onClick={() => setPresetToDelete(p.id)}
                        className={cn(
                          "flex items-center justify-center w-5 h-5 pointer-coarse:w-11 pointer-coarse:h-11 mr-1 rounded-full",
                          active ? "hover:bg-white/20" : "hover:bg-[var(--color-error-container)]",
                        )}
                        title="Vorlage löschen"
                        aria-label={`Vorlage ${p.name} löschen`}
                      >
                        <X className="w-2.5 h-2.5 pointer-coarse:w-4 pointer-coarse:h-4" />
                      </button>
                    )}
                    {/* Second step in place of a browser dialog. */}
                    {canEditPresets && presetToDelete === p.id && (
                      <span className="flex items-center gap-1 pr-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            deleteTablePreset(p.id);
                            if (appliedPresetId === p.id) setAppliedPresetId(null);
                            setPresetToDelete(null);
                          }}
                          className="px-2 py-0.5 pointer-coarse:min-h-11 rounded-full font-medium underline underline-offset-2"
                        >
                          Löschen
                        </button>
                        <button
                          type="button"
                          onClick={() => setPresetToDelete(null)}
                          className="px-2 py-0.5 pointer-coarse:min-h-11 rounded-full"
                        >
                          Behalten
                        </button>
                      </span>
                    )}
                  </span>
                );
              })}
            </div>
          )}
        </div>

        {/* Two-column layout */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* ── Left column: basic info ─────────────────────────────── */}
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <Input
                label="Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onBlur={() => validateField("name")}
                placeholder="z.B. Tisch 1"
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={nameErrorId}
                className={errors.name ? "border-b-[var(--color-error)]" : undefined}
                autoFocus
              />
              <FieldError id={nameErrorId} message={errors.name} />
            </div>

            <Select
              label="Bereich"
              value={areaId}
              onChange={(e) => setAreaId(e.target.value)}
              options={areaOptions}
            />

            <div className="flex flex-col gap-1">
              <div className="grid grid-cols-2 gap-4">
                <NumberInput
                  label="Min. Personen"
                  min={1}
                  max={MAX_TABLE_SEATS}
                  value={minCapacity || null}
                  onChange={(v) => setMinCapacity(v ?? 0)}
                  onProblem={numbers.report("minCapacity")}
                  onBlur={validateCapacity}
                  aria-invalid={errors.minCapacity ? true : undefined}
                  aria-describedby={capacityErrorId}
                  className={errors.minCapacity ? "border-b-[var(--color-error)]" : undefined}
                />
                <NumberInput
                  label="Max. Personen"
                  min={1}
                  max={MAX_TABLE_SEATS}
                  value={maxCapacity || null}
                  onChange={(v) => setMaxCapacity(v ?? 0)}
                  onProblem={numbers.report("maxCapacity")}
                  onBlur={validateCapacity}
                  aria-invalid={errors.maxCapacity ? true : undefined}
                  aria-describedby={capacityErrorId}
                  className={errors.maxCapacity ? "border-b-[var(--color-error)]" : undefined}
                />
              </div>
              <FieldError id={capacityErrorId} message={errors.minCapacity ?? errors.maxCapacity} />
            </div>

            {/* Shape selector */}
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-2">
                Tischform
              </p>
              <div className="flex gap-2">
                {(["rect", "round"] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => {
                      setShape(s);
                      setFloorWidth(null);
                      setFloorHeight(null);
                    }}
                    className={cn(
                      "flex-1 flex flex-col items-center gap-1.5 py-3 rounded-lg border transition-colors",
                      shape === s
                        ? "border-[var(--color-primary)] bg-[var(--color-surface-container-low)]"
                        : "border-transparent bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-low)]",
                    )}
                  >
                    {s === "rect" ? (
                      <div className="w-8 h-6 rounded-sm bg-[var(--color-on-surface-variant)] opacity-60" />
                    ) : (
                      <div className="w-7 h-7 rounded-full bg-[var(--color-on-surface-variant)] opacity-60" />
                    )}
                    <span className="text-xs text-[var(--color-on-surface-variant)]">
                      {s === "rect" ? "Eckig" : "Rund"}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Checkboxes */}
            <div className="flex flex-col gap-3">
              <label className="flex items-center gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isOnlineBookable}
                  onChange={(e) => setIsOnlineBookable(e.target.checked)}
                  className="w-4 h-4 accent-[var(--color-primary)]"
                />
                <span className="text-sm text-[var(--color-on-surface)]">Online buchbar</span>
              </label>
              <label className="flex items-center gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isCombinable || combinableWith.length > 0}
                  onChange={(e) => {
                    setIsCombinable(e.target.checked);
                    if (!e.target.checked) { setCombinableWith([]); setCombiSeatsLost({}); }
                  }}
                  className="w-4 h-4 accent-[var(--color-primary)]"
                />
                <span className="text-sm text-[var(--color-on-surface)]">Kombinierbar</span>
              </label>
            </div>

            {/* Combinable-with selection */}
            {(isCombinable || combinableWith.length > 0) &&
              combinableCandidates.length > 0 && (
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-2">
                    Kombinierbar mit
                  </p>
                  <div className="flex flex-col gap-1 max-h-48 overflow-y-auto rounded-lg bg-[var(--color-surface-container)] px-3 py-2">
                    {combinableCandidates.map((t) => {
                      const isLinked = combinableWith.includes(t.id);
                      return (
                        <div key={t.id} className="flex flex-col gap-1 py-1">
                          <label className="flex items-center gap-2.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={isLinked}
                              onChange={() => toggleCombinableWith(t.id)}
                              className="w-4 h-4 accent-[var(--color-primary)] flex-shrink-0"
                            />
                            <span className="text-sm text-[var(--color-on-surface)] flex-1">{t.name}</span>
                            {t.area && (
                              <span className="text-xs text-[var(--color-on-surface-variant)]">{t.area}</span>
                            )}
                          </label>
                          {isLinked && (
                            <div className="flex items-center gap-2 ml-6">
                              <span className="text-[11px] text-[var(--color-on-surface-variant)] whitespace-nowrap">
                                Plätze fallen weg:
                              </span>
                              <NumberInput
                                bare
                                required
                                min={0}
                                max={20}
                                value={combiSeatsLost[t.id] ?? 0}
                                onChange={(v) => setCombiSeatsLost((sl) => ({ ...sl, [t.id]: v }))}
                                onProblem={numbers.report(`lost-${t.id}`)}
                                aria-label={`Plätze, die mit ${t.name} wegfallen`}
                                aria-describedby={numbers.problems[`lost-${t.id}`] ? `lost-${t.id}-error` : undefined}
                                className="w-14 h-6 pointer-coarse:h-11 pointer-coarse:text-base rounded bg-[var(--color-surface-container-high)] border border-[var(--color-outline-variant)]/30 text-center text-xs text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary)]"
                              />
                            </div>
                          )}
                          {isLinked && numbers.problems[`lost-${t.id}`] && (
                            <p id={`lost-${t.id}-error`} className="ml-6 text-xs text-[var(--color-error)]">
                              {numbers.problems[`lost-${t.id}`]}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

            <TagPicker
              availableTags={tags}
              selectedIds={selectedTagIds}
              onChange={setSelectedTagIds}
              onCreate={async (name) => {
                const t = await createTag({ name });
                setSelectedTagIds((prev) => [...prev, t.id]);
              }}
            />
          </div>

          {/* ── Right column: floor plan appearance ──────────────────── */}
          <div className="flex flex-col gap-4">
            {/* Preview */}
            <div>
              <p className="text-sm font-semibold text-[var(--color-on-surface)] mb-2">
                Vorschau
              </p>
              <div className="rounded-lg bg-[var(--color-surface-container)] p-3 flex items-center justify-center">
                <TablePreview
                  shape={shape}
                  seatLayout={useSeatLayout ? seatLayout : autoSeatLayout(maxCapacity, shape)}
                  totalSeats={totalSeats}
                  size={size}
                  dims={effectiveDims}
                />
              </div>
            </div>

            {/* Size presets */}
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-2">
                Größe
              </p>
              <div className="flex gap-2">
                {(["sm", "md", "lg"] as const).map((s) => {
                  const dims = SIZE_DEFAULTS[shape]?.[s] ?? { w: 10, h: 7 };
                  return (
                    <button
                      key={s}
                      type="button"
                      onClick={() => {
                        setSize(s);
                        setFloorWidth(null);
                        setFloorHeight(null);
                      }}
                      className={cn(
                        "flex-1 flex flex-col items-center gap-0.5 py-2 rounded-lg border transition-colors",
                        size === s && floorWidth == null
                          ? "border-[var(--color-primary)] bg-[var(--color-surface-container-low)]"
                          : "border-transparent bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-low)]",
                      )}
                    >
                      <span className="text-xs font-bold text-[var(--color-on-surface)]">
                        {s.toUpperCase()}
                      </span>
                      <span className="text-[10px] text-[var(--color-on-surface-variant)]">
                        {dims.w}×{dims.h}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom dimensions */}
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-2">
                Eigene Größe
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] text-[var(--color-on-surface-variant)] mb-1 block">
                    Breite
                  </label>
                  <input
                    type="range"
                    min={3}
                    max={30}
                    value={floorWidth ?? effectiveDims.w}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setFloorWidth(v);
                      if (floorHeight == null) setFloorHeight(effectiveDims.h);
                    }}
                    className="w-full accent-[var(--color-primary)]"
                  />
                  <span className="text-xs text-[var(--color-on-surface-variant)] tabular-nums">
                    {floorWidth ?? effectiveDims.w}
                  </span>
                </div>
                <div>
                  <label className="text-[11px] text-[var(--color-on-surface-variant)] mb-1 block">
                    {shape === "round" ? "Höhe" : "Tiefe"}
                  </label>
                  <input
                    type="range"
                    min={3}
                    max={30}
                    value={floorHeight ?? effectiveDims.h}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setFloorHeight(v);
                      if (floorWidth == null) setFloorWidth(effectiveDims.w);
                    }}
                    className="w-full accent-[var(--color-primary)]"
                  />
                  <span className="text-xs text-[var(--color-on-surface-variant)] tabular-nums">
                    {floorHeight ?? effectiveDims.h}
                  </span>
                </div>
              </div>
              {floorWidth != null && (
                <button
                  type="button"
                  onClick={() => { setFloorWidth(null); setFloorHeight(null); }}
                  className="mt-1 text-[11px] text-[var(--color-primary)] hover:underline"
                >
                  Auf Preset zurücksetzen
                </button>
              )}
            </div>

            {/* Seat layout */}
            <div>
              <div className="flex items-center gap-3 mb-2">
                <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
                  Sitzplätze pro Seite
                </p>
                <label className="flex items-center gap-1.5 cursor-pointer ml-auto">
                  <input
                    type="checkbox"
                    checked={useSeatLayout}
                    onChange={(e) => {
                      setUseSeatLayout(e.target.checked);
                      if (e.target.checked) {
                        setSeatLayout(autoSeatLayout(maxCapacity, shape));
                      }
                    }}
                    className="w-3.5 h-3.5 accent-[var(--color-primary)]"
                  />
                  <span className="text-[11px] text-[var(--color-on-surface-variant)]">
                    Manuell
                  </span>
                </label>
              </div>

              {useSeatLayout ? (
                <div className="rounded-lg bg-[var(--color-surface-container)] p-3">
                  {shape === "rect" ? (
                    <div className="flex flex-col gap-2">
                      <EdgeInput label="Oben" value={seatLayout.top}
                        onChange={(v) => setSeatLayout((s) => ({ ...s, top: v }))} />
                      <EdgeInput label="Unten" value={seatLayout.bottom}
                        onChange={(v) => setSeatLayout((s) => ({ ...s, bottom: v }))} />
                      <EdgeInput label="Links" value={seatLayout.left}
                        onChange={(v) => setSeatLayout((s) => ({ ...s, left: v }))} />
                      <EdgeInput label="Rechts" value={seatLayout.right}
                        onChange={(v) => setSeatLayout((s) => ({ ...s, right: v }))} />
                      <div className="text-xs text-[var(--color-on-surface-variant)] pt-1 border-t border-[var(--color-outline-variant)]/20 mt-1">
                        Gesamt: <span className="font-semibold text-[var(--color-on-surface)]">{totalSeats}</span> Plätze
                      </div>
                    </div>
                  ) : (
                    <div>
                      <EdgeInput
                        label="Plätze"
                        value={seatLayout.top + seatLayout.bottom + seatLayout.left + seatLayout.right}
                        onChange={(v) => setSeatLayout({ top: v, bottom: 0, left: 0, right: 0 })}
                      />
                      <p className="text-[11px] text-[var(--color-on-surface-variant)] mt-2">
                        Gleichmäßig um den Tisch verteilt
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-xs text-[var(--color-on-surface-variant)] rounded-lg bg-[var(--color-surface-container)] px-3 py-2.5">
                  Automatisch aus Max. Personen ({maxCapacity}) verteilt
                </p>
              )}
            </div>
          </div>
        </div>

      </form>
    </Modal>
  );
}

// ── Tag picker (searchable multi-select) ────────────────────────────

function TagPicker({
  availableTags,
  selectedIds,
  onChange,
  onCreate,
}: {
  availableTags: { id: string; name: string }[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  onCreate: (name: string) => Promise<void>;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleClick(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [open]);

  const q = query.trim().toLowerCase();
  const unselected = availableTags.filter((t) => !selectedIds.includes(t.id));
  const matches = q
    ? unselected.filter((t) => t.name.toLowerCase().includes(q))
    : unselected;
  const canCreate =
    q.length > 0 &&
    !availableTags.some((t) => t.name.toLowerCase() === q);

  const selected = selectedIds
    .map((id) => availableTags.find((t) => t.id === id))
    .filter(Boolean) as { id: string; name: string }[];

  function addTag(id: string) {
    if (!selectedIds.includes(id)) onChange([...selectedIds, id]);
    setQuery("");
  }

  function removeTag(id: string) {
    onChange(selectedIds.filter((x) => x !== id));
  }

  async function handleCreate() {
    const name = query.trim();
    if (!name || creating) return;
    setCreating(true);
    try {
      await onCreate(name);
      setQuery("");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div>
      <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-2">
        Tags
      </p>

      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1 mb-2">
          {selected.map((t) => (
            <span
              key={t.id}
              className="inline-flex items-center gap-1 px-2 h-6 rounded-full bg-[var(--color-primary)]/10 text-[var(--color-primary)] text-xs"
            >
              {t.name}
              <button
                type="button"
                onClick={() => removeTag(t.id)}
                className="relative hover:bg-[var(--color-primary)]/20 rounded-full w-3.5 h-3.5 flex items-center justify-center pointer-coarse:after:absolute pointer-coarse:after:-inset-3.5 pointer-coarse:after:content-['']"
                aria-label={`${t.name} entfernen`}
              >
                <X className="w-2.5 h-2.5" />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="relative" ref={boxRef}>
        <div className="flex items-center gap-2 h-9 pointer-coarse:h-11 px-3 rounded-md bg-[var(--color-surface-container)] border border-transparent focus-within:border-[var(--color-primary)] transition-colors">
          <Search className="w-3.5 h-3.5 text-[var(--color-on-surface-variant)] flex-shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (matches.length > 0) {
                  addTag(matches[0].id);
                } else if (canCreate) {
                  handleCreate();
                }
              } else if (e.key === "Escape") {
                setOpen(false);
              } else if (e.key === "Backspace" && !query && selected.length > 0) {
                removeTag(selected[selected.length - 1].id);
              }
            }}
            placeholder={
              availableTags.length === 0
                ? "Neuen Tag eingeben…"
                : "Tag suchen oder neu anlegen…"
            }
            className="flex-1 h-full bg-transparent text-sm pointer-coarse:text-base text-[var(--color-on-surface)] placeholder:text-[var(--color-on-surface-variant)] focus:outline-none"
          />
        </div>

        {open && (q.length > 0 || unselected.length > 0) && (
          <div
            className="absolute left-0 right-0 top-full mt-1 z-20 bg-[var(--color-surface-container-lowest)] rounded-lg py-1 max-h-56 overflow-y-auto"
            style={{ boxShadow: "var(--shadow-ambient), 0 4px 16px rgba(0,0,0,0.12)" }}
          >
            {matches.map((t) => (
              <button
                key={t.id}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  addTag(t.id);
                }}
                className="w-full text-left px-3 py-1.5 pointer-coarse:py-3 text-sm text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-low)] transition-colors"
              >
                {t.name}
              </button>
            ))}
            {canCreate && (
              <button
                type="button"
                disabled={creating}
                onMouseDown={(e) => {
                  e.preventDefault();
                  handleCreate();
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 pointer-coarse:py-3 text-sm text-[var(--color-primary)] hover:bg-[var(--color-primary)]/10 transition-colors disabled:opacity-50 border-t border-[var(--color-surface-container)]"
              >
                <Plus className="w-3.5 h-3.5" />
                <span className="truncate">
                  Tag „{query.trim()}“ anlegen
                </span>
              </button>
            )}
            {!canCreate && matches.length === 0 && (
              <p className="px-3 py-2 text-xs text-[var(--color-on-surface-variant)]">
                Kein Tag gefunden
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Auto seat layout helper ─────────────────────────────────────────

function autoSeatLayout(maxCapacity: number, shape: string): SeatLayout {
  if (shape === "round") {
    return { top: maxCapacity, bottom: 0, left: 0, right: 0 };
  }
  // Distribute: prioritise top/bottom, then left/right
  const half = Math.ceil(maxCapacity / 2);
  const top = Math.ceil(half / 2);
  const bottom = half - top;
  const remaining = maxCapacity - top - bottom;
  const left = Math.ceil(remaining / 2);
  const right = remaining - left;
  return { top, bottom, left, right };
}
