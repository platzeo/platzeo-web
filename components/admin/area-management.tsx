"use client";

import { useState } from "react";
import { Plus, Pencil, Trash2, Globe, Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { useAdminStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export function AreaManagement() {
  const { areas, tables, createArea, updateArea, deleteArea } = useAdminStore();

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formName, setFormName] = useState("");
  const [formError, setFormError] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function startCreate() {
    setEditingId(null);
    setFormName("");
    setFormError("");
    setShowForm(true);
  }

  function startEdit(id: string, name: string) {
    setEditingId(id);
    setFormName(name);
    setFormError("");
    setShowForm(true);
  }

  function cancelForm() {
    setShowForm(false);
    setEditingId(null);
    setFormName("");
    setFormError("");
  }

  async function handleSave() {
    if (!formName.trim()) {
      setFormError("Name ist erforderlich");
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await updateArea(editingId, { name: formName.trim() });
      } else {
        await createArea({ name: formName.trim() });
      }
      cancelForm();
    } catch {
      setFormError("Fehler beim Speichern");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggle(
    id: string,
    field: "isActive" | "isOnlineBookable",
    current: boolean,
  ) {
    await updateArea(id, { [field]: !current });
  }

  async function handleDelete(id: string) {
    const error = await deleteArea(id);
    if (error) {
      setDeleteError(error);
    }
  }

  function tableCountForArea(areaId: string) {
    return tables.filter((t) => {
      const area = areas.find((a) => a.id === areaId);
      return area && t.area === area.name;
    }).length;
  }

  return (
    <div
      className="bg-[var(--color-surface-container-lowest)] rounded-lg p-5"
      style={{ boxShadow: "var(--shadow-ambient)" }}
    >
      <div className="flex items-center justify-between mb-4">
        <h3 className="font-display text-sm font-semibold text-[var(--color-on-surface)] uppercase tracking-[0.05em]">
          Bereiche
        </h3>
        <Button size="sm" variant="ghost" onClick={startCreate}>
          <Plus className="w-3.5 h-3.5" />
          Bereich
        </Button>
      </div>

      {/* Area form (inline) */}
      {showForm && (
        <div className="flex items-end gap-2 mb-4 pb-4 border-b border-[var(--color-surface-container)]">
          <div className="flex-1">
            <Input
              label={editingId ? "Bereich umbenennen" : "Neuer Bereich"}
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              placeholder="z.B. Terrasse"
              error={formError}
              autoFocus
              onKeyDown={(e) => {
                if (e.key === "Enter") handleSave();
                if (e.key === "Escape") cancelForm();
              }}
            />
          </div>
          <Button size="sm" onClick={handleSave} disabled={saving}>
            {saving ? "…" : editingId ? "Speichern" : "Anlegen"}
          </Button>
          <Button size="sm" variant="ghost" onClick={cancelForm}>
            Abbrechen
          </Button>
        </div>
      )}

      {/* Area list */}
      <div className="flex flex-col gap-1">
        {areas.length === 0 && (
          <p className="text-xs text-[var(--color-on-surface-variant)] py-2">
            Noch keine Bereiche angelegt.
          </p>
        )}
        {areas.map((area) => {
          const count = tableCountForArea(area.id);
          return (
            <div
              key={area.id}
              className="flex items-center gap-3 px-3 py-2 rounded-md hover:bg-[var(--color-surface-container-low)] transition-colors group"
            >
              <span className="text-sm text-[var(--color-on-surface)] font-medium flex-1">
                {area.name}
              </span>
              <span className="text-xs text-[var(--color-on-surface-variant)]">
                {count} {count === 1 ? "Tisch" : "Tische"}
              </span>

              {/* Active toggle */}
              <button
                onClick={() => handleToggle(area.id, "isActive", area.isActive)}
                className={cn(
                  "p-1 rounded transition-colors",
                  area.isActive
                    ? "text-[var(--color-primary)]"
                    : "text-[var(--color-outline)] opacity-50",
                )}
                title={
                  area.isActive
                    ? "Aktiv - klicken zum Deaktivieren"
                    : "Inaktiv - klicken zum Aktivieren"
                }
              >
                {area.isActive ? (
                  <Eye className="w-3.5 h-3.5" />
                ) : (
                  <EyeOff className="w-3.5 h-3.5" />
                )}
              </button>

              {/* Online bookable toggle */}
              <button
                onClick={() =>
                  handleToggle(
                    area.id,
                    "isOnlineBookable",
                    area.isOnlineBookable,
                  )
                }
                className={cn(
                  "p-1 rounded transition-colors",
                  area.isOnlineBookable
                    ? "text-[var(--color-primary)]"
                    : "text-[var(--color-outline)] opacity-50",
                )}
                title={
                  area.isOnlineBookable
                    ? "Online buchbar - klicken zum Deaktivieren"
                    : "Nicht online buchbar - klicken zum Aktivieren"
                }
              >
                <Globe className="w-3.5 h-3.5" />
              </button>

              {/* Edit */}
              <button
                onClick={() => startEdit(area.id, area.name)}
                className="p-1 rounded text-[var(--color-on-surface-variant)] opacity-0 group-hover:opacity-100 hover:bg-[var(--color-surface-container)] transition-all"
                title="Umbenennen"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>

              {/* Delete */}
              <button
                onClick={() => handleDelete(area.id)}
                className="p-1 rounded text-[var(--color-error)] opacity-0 group-hover:opacity-100 hover:bg-[var(--color-error-container)] transition-all"
                title={count > 0 ? "Bereich hat noch Tische" : "Löschen"}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>

      {/* Delete error modal */}
      <Modal
        open={!!deleteError}
        onClose={() => setDeleteError(null)}
        title="Bereich kann nicht gelöscht werden"
      >
        <p className="text-sm text-[var(--color-on-surface)]">{deleteError}</p>
        <div className="flex justify-end mt-4">
          <Button size="sm" onClick={() => setDeleteError(null)}>
            OK
          </Button>
        </div>
      </Modal>
    </div>
  );
}
