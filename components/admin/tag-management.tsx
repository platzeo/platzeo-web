"use client";

import { useState } from "react";
import { Plus, Pencil, Trash2, Check, X, Tag as TagIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useAdminStore } from "@/lib/store";
import { useAccess } from "@/components/access-provider";
import { adminErrorMessage } from "@/lib/admin-errors";

interface TagManagementProps {
  variant?: "card" | "flush";
}

export function TagManagement({ variant = "card" }: TagManagementProps) {
  const { tags, tables, createTag, updateTag, deleteTag } = useAdminStore();
  // Tags belong to table management; without it the list is for reading.
  const canManage = useAccess().can("tables.manage");

  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [formName, setFormName] = useState("");
  const [formError, setFormError] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function startCreate() {
    setEditingId(null);
    setFormName("");
    setFormError("");
    setCreating(true);
  }

  function startEdit(id: string, name: string) {
    setCreating(false);
    setEditingId(id);
    setFormName(name);
    setFormError("");
  }

  function cancelForm() {
    setCreating(false);
    setEditingId(null);
    setFormName("");
    setFormError("");
  }

  async function handleSave() {
    const name = formName.trim();
    if (!name) {
      setFormError("Name ist erforderlich");
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await updateTag(editingId, { name });
      } else {
        await createTag({ name });
      }
      cancelForm();
    } catch (err) {
      setFormError(adminErrorMessage(err, "Der Tag konnte nicht gespeichert werden. Bitte versuchen Sie es erneut."));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    const error = await deleteTag(id);
    if (error) setDeleteError(error);
  }

  function tableCountForTag(tagId: string) {
    return tables.filter((t) => t.tags.includes(tagId)).length;
  }

  const container =
    variant === "card"
      ? "bg-[var(--color-surface-container-lowest)] rounded-lg border border-[var(--color-surface-container)]"
      : "";

  return (
    <div className={container}>
      <div className="flex items-center justify-between px-4 pt-4 pb-2">
        <div>
          <h3 className="font-display text-sm font-semibold text-[var(--color-on-surface)] uppercase tracking-[0.05em]">
            Tags
          </h3>
          <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
            {tags.length} {tags.length === 1 ? "Tag" : "Tags"}
          </p>
        </div>
        {canManage && (
          <button
            onClick={startCreate}
            className="flex items-center gap-1.5 px-2.5 h-7 pointer-coarse:h-11 pointer-coarse:px-3.5 rounded-md text-xs text-[var(--color-primary)] bg-[var(--color-primary)]/10 hover:bg-[var(--color-primary)]/20 transition-colors"
          >
            <Plus className="w-3 h-3" />
            Tag
          </button>
        )}
      </div>

      {creating && (
        <div className="px-4 py-3 border-t border-[var(--color-surface-container)] bg-[var(--color-surface-container-low)]/40">
          <TagInlineForm
            value={formName}
            onChange={setFormName}
            onSave={handleSave}
            onCancel={cancelForm}
            saving={saving}
            error={formError}
            placeholder="Neuer Tag (z.B. Fensterplatz)"
          />
        </div>
      )}

      <ul className="flex flex-col divide-y divide-[var(--color-surface-container)] border-t border-[var(--color-surface-container)]">
        {tags.length === 0 && !creating && (
          <li className="px-4 py-6 flex flex-col items-center gap-2 text-center">
            <TagIcon className="w-6 h-6 text-[var(--color-outline-variant)]" />
            <p className="text-xs text-[var(--color-on-surface-variant)]">
              Noch keine Tags angelegt
            </p>
            {canManage && (
              <button
                onClick={startCreate}
                className="text-xs pointer-coarse:min-h-11 text-[var(--color-primary)] font-medium hover:underline"
              >
                Ersten Tag anlegen
              </button>
            )}
          </li>
        )}
        {tags.map((tag) => {
          const count = tableCountForTag(tag.id);
          const isEditing = editingId === tag.id;
          return (
            <li
              key={tag.id}
              className="px-4 py-2.5 flex items-center gap-2 group hover:bg-[var(--color-surface-container-low)]/50 transition-colors"
            >
              {isEditing ? (
                <div className="flex-1">
                  <TagInlineForm
                    value={formName}
                    onChange={setFormName}
                    onSave={handleSave}
                    onCancel={cancelForm}
                    saving={saving}
                    error={formError}
                    placeholder="Name"
                  />
                </div>
              ) : (
                <>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-[var(--color-on-surface)] font-medium truncate">
                      {tag.name}
                    </p>
                    <p className="text-[11px] text-[var(--color-on-surface-variant)]">
                      {count} {count === 1 ? "Tisch" : "Tische"}
                    </p>
                  </div>

                  {canManage && (
                  <div className="flex items-center opacity-0 group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100 transition-opacity">
                    <button
                      onClick={() => startEdit(tag.id, tag.name)}
                      aria-label={`${tag.name} umbenennen`}
                      className="w-7 h-7 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)]"
                      title="Umbenennen"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleDelete(tag.id)}
                      className="w-7 h-7 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md flex items-center justify-center text-[var(--color-error)] hover:bg-[var(--color-error-container)]"
                      title="Löschen"
                      aria-label={`${tag.name} löschen`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>

      <Modal
        open={!!deleteError}
        onClose={() => setDeleteError(null)}
        title="Tag kann nicht gelöscht werden"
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

function TagInlineForm({
  value,
  onChange,
  onSave,
  onCancel,
  saving,
  error,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  onSave: () => void;
  onCancel: () => void;
  saving: boolean;
  error: string;
  placeholder: string;
}) {
  return (
    <div>
      <div className="flex items-center gap-1">
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoFocus
          onKeyDown={(e) => {
            if (e.key === "Enter") onSave();
            if (e.key === "Escape") onCancel();
          }}
          className="flex-1 min-w-0 h-7 pointer-coarse:h-11 px-2 rounded-md text-sm pointer-coarse:text-base bg-[var(--color-surface-container-lowest)] border border-[var(--color-outline-variant)] focus:border-[var(--color-primary)] focus:outline-none"
        />
        <button
          onClick={onSave}
          disabled={saving}
          className="w-7 h-7 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md flex items-center justify-center text-[var(--color-primary)] hover:bg-[var(--color-primary)]/10 disabled:opacity-50"
          title="Speichern"
        >
          <Check className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={onCancel}
          className="w-7 h-7 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)]"
          title="Abbrechen"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      {error && <p className="text-xs text-[var(--color-error)] mt-1">{error}</p>}
    </div>
  );
}
