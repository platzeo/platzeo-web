"use client";

import { useState, useEffect } from "react";
import { Modal } from "@/components/ui/modal";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useAdminStore } from "@/lib/store";
import type { Table } from "@/lib/types";
import { tableSchema, zodFieldErrors } from "@/lib/validations";
import { cn } from "@/lib/utils";

interface TableModalProps {
  open: boolean;
  onClose: () => void;
  table?: Table;
}

export function TableModal({ open, onClose, table }: TableModalProps) {
  const { areas, tables, createTable, updateTable } = useAdminStore();

  const [name, setName] = useState("");
  const [areaId, setAreaId] = useState("");
  const [minCapacity, setMinCapacity] = useState(1);
  const [maxCapacity, setMaxCapacity] = useState(2);
  const [isOnlineBookable, setIsOnlineBookable] = useState(true);
  const [isCombinable, setIsCombinable] = useState(false);
  const [shape, setShape] = useState<"rect" | "round">("rect");
  const [combinableWith, setCombinableWith] = useState<string[]>([]);
  const [tagsInput, setTagsInput] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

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
      setCombinableWith(table.combinableWith ?? []);
      setTagsInput(table.tags.join(", "));
    } else {
      setName("");
      setAreaId(areas[0]?.id || "");
      setMinCapacity(1);
      setMaxCapacity(2);
      setIsOnlineBookable(true);
      setIsCombinable(false);
      setShape("rect");
      setCombinableWith([]);
      setTagsInput("");
    }
    setErrors({});
  }, [open, table, areas]);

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
      setErrors((e) => {
        const n = { ...e };
        delete n[field];
        return n;
      });
    } else {
      const err = result.error.issues.find((i) => i.path[0] === field);
      if (err) {
        setErrors((e) => ({ ...e, [field]: err.message }));
      } else {
        setErrors((e) => {
          const n = { ...e };
          delete n[field];
          return n;
        });
      }
    }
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

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!validate()) return;

    const tags = tagsInput
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);

    const data = {
      name: name.trim(),
      areaId: areaId || null,
      minCapacity,
      maxCapacity,
      isOnlineBookable,
      isCombinable: isCombinable || combinableWith.length > 0,
      shape,
      combinableWith,
      tags,
    };

    setSaving(true);
    try {
      if (table) {
        await updateTable(table.id, data);
      } else {
        await createTable(data);
      }
    } catch {
      setErrors({ name: "Fehler beim Speichern" });
    } finally {
      setSaving(false);
    }
  }

  function toggleCombinableWith(id: string) {
    setCombinableWith((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  const areaOptions = [
    { value: "", label: "- Kein Bereich -" },
    ...areas
      .filter((a) => a.isActive)
      .map((a) => ({ value: a.id, label: a.name })),
  ];

  // Tables available for combination: all other tables (exclude self)
  const combinableCandidates = tables.filter((t) => t.id !== table?.id);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={table ? "Tisch bearbeiten" : "Neuer Tisch"}
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <Input
          label="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => validateField("name")}
          placeholder="z.B. Tisch 1"
          error={errors.name}
          autoFocus
        />

        <Select
          label="Bereich"
          value={areaId}
          onChange={(e) => setAreaId(e.target.value)}
          options={areaOptions}
        />

        <div className="grid grid-cols-2 gap-4">
          <Input
            label="Min. Personen"
            type="number"
            min={1}
            value={minCapacity}
            onChange={(e) => setMinCapacity(Number(e.target.value))}
          />
          <Input
            label="Max. Personen"
            type="number"
            min={1}
            value={maxCapacity}
            onChange={(e) => setMaxCapacity(Number(e.target.value))}
            onBlur={() => validateField("maxCapacity")}
            error={errors.maxCapacity}
          />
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
                onClick={() => setShape(s)}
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

        <div className="flex flex-col gap-3">
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={isOnlineBookable}
              onChange={(e) => setIsOnlineBookable(e.target.checked)}
              className="w-4 h-4 accent-[var(--color-primary)]"
            />
            <span className="text-sm text-[var(--color-on-surface)]">
              Online buchbar
            </span>
          </label>
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={isCombinable || combinableWith.length > 0}
              onChange={(e) => {
                setIsCombinable(e.target.checked);
                if (!e.target.checked) setCombinableWith([]);
              }}
              className="w-4 h-4 accent-[var(--color-primary)]"
            />
            <span className="text-sm text-[var(--color-on-surface)]">
              Kombinierbar
            </span>
          </label>
        </div>

        {/* Combinable-with selection */}
        {(isCombinable || combinableWith.length > 0) &&
          combinableCandidates.length > 0 && (
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-2">
                Kombinierbar mit
              </p>
              <div className="flex flex-col gap-1 max-h-40 overflow-y-auto rounded-lg bg-[var(--color-surface-container)] px-3 py-2">
                {combinableCandidates.map((t) => (
                  <label
                    key={t.id}
                    className="flex items-center gap-2.5 py-1 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={combinableWith.includes(t.id)}
                      onChange={() => toggleCombinableWith(t.id)}
                      className="w-4 h-4 accent-[var(--color-primary)] flex-shrink-0"
                    />
                    <span className="text-sm text-[var(--color-on-surface)] flex-1">
                      {t.name}
                    </span>
                    {t.area && (
                      <span className="text-xs text-[var(--color-on-surface-variant)]">
                        {t.area}
                      </span>
                    )}
                    <span className="text-xs text-[var(--color-on-surface-variant)]">
                      {t.minCapacity}–{t.maxCapacity} P.
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}

        <Input
          label="Tags"
          value={tagsInput}
          onChange={(e) => setTagsInput(e.target.value)}
          placeholder="z.B. Terrasse, Fenster, VIP"
        />

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Abbrechen
          </Button>
          <Button type="submit" size="sm" disabled={saving}>
            {saving ? "Speichern…" : table ? "Speichern" : "Erstellen"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
