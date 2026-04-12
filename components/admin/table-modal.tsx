"use client";

import { useState, useEffect } from "react";
import { Modal } from "@/components/ui/modal";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useAdminStore } from "@/lib/store";
import type { Table } from "@/lib/types";
import { tableSchema, zodFieldErrors } from "@/lib/validations";

interface TableModalProps {
  open: boolean;
  onClose: () => void;
  table?: Table;
}

export function TableModal({ open, onClose, table }: TableModalProps) {
  const { areas, createTable, updateTable } = useAdminStore();

  const [name, setName] = useState("");
  const [areaId, setAreaId] = useState("");
  const [minCapacity, setMinCapacity] = useState(1);
  const [maxCapacity, setMaxCapacity] = useState(2);
  const [isOnlineBookable, setIsOnlineBookable] = useState(true);
  const [isCombinable, setIsCombinable] = useState(false);
  const [tagsInput, setTagsInput] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  // Pre-fill when editing
  useEffect(() => {
    if (!open) return;
    if (table) {
      setName(table.name);
      // Find area id by name
      const area = areas.find((a) => a.name === table.area);
      setAreaId(area?.id || "");
      setMinCapacity(table.minCapacity);
      setMaxCapacity(table.maxCapacity);
      setIsOnlineBookable(table.isOnlineBookable);
      setIsCombinable(table.isCombinable);
      setTagsInput(table.tags.join(", "));
    } else {
      setName("");
      setAreaId(areas[0]?.id || "");
      setMinCapacity(1);
      setMaxCapacity(2);
      setIsOnlineBookable(true);
      setIsCombinable(false);
      setTagsInput("");
    }
    setErrors({});
  }, [open, table, areas]);

  function validateField(field: string) {
    const data = { name: name.trim(), areaId: areaId || null, minCapacity, maxCapacity, isOnlineBookable, isCombinable };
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

  function validate(): boolean {
    const data = { name: name.trim(), areaId: areaId || null, minCapacity, maxCapacity, isOnlineBookable, isCombinable };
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
      isCombinable,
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

  const areaOptions = [
    { value: "", label: "— Kein Bereich —" },
    ...areas
      .filter((a) => a.isActive)
      .map((a) => ({ value: a.id, label: a.name })),
  ];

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
              checked={isCombinable}
              onChange={(e) => setIsCombinable(e.target.checked)}
              className="w-4 h-4 accent-[var(--color-primary)]"
            />
            <span className="text-sm text-[var(--color-on-surface)]">
              Kombinierbar
            </span>
          </label>
        </div>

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
