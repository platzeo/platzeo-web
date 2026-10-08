"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { api, ApiError } from "@/lib/api";
import { adminErrorMessage } from "@/lib/admin-errors";
import { cn } from "@/lib/utils";
import { CATEGORY_ICONS, CHECK_ROW, TOUCH, categoryIcon, slugify, type Category } from "../_lib/shared";

type FormState = Omit<Category, "id">;

const EMPTY: FormState = { name: "", slug: "", description: "", icon: "Gamepad2", sortOrder: 0, isActive: true };

export function CategoryForm({
  open,
  category,
  activityCount,
  onClose,
  onSaved,
}: {
  open: boolean;
  /** null: a new category. */
  category: Category | null;
  /** Activities in the category that is being edited. */
  activityCount: number;
  onClose: () => void;
  onSaved: (created: boolean) => void;
}) {
  const formId = useId();
  const [form, setForm] = useState<FormState>(EMPTY);
  const [initial, setInitial] = useState("");
  // The slug follows the name until somebody types into it.
  const [slugFromName, setSlugFromName] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [slugHint, setSlugHint] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const start: FormState = category
      ? {
          name: category.name,
          slug: category.slug,
          description: category.description ?? "",
          icon: category.icon ?? "Gamepad2",
          sortOrder: category.sortOrder,
          isActive: category.isActive,
        }
      : EMPTY;
    setForm(start);
    setInitial(JSON.stringify(start));
    setSlugFromName(!category);
    setError(null);
    setFieldErrors({});
    setSlugHint(null);
  }, [open, category]);

  const dirty = useMemo(() => JSON.stringify(form) !== initial, [form, initial]);
  const Icon = categoryIcon(form.icon);
  const iconOptions = useMemo(() => {
    const known = CATEGORY_ICONS.map((i) => ({ value: i.value, label: i.label }));
    // A symbol that was stored before this list existed stays selectable.
    return form.icon && !known.some((o) => o.value === form.icon)
      ? [...known, { value: form.icon, label: `Bisheriges Symbol (${form.icon})` }]
      : known;
  }, [form.icon]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setError(null);
    setFieldErrors({});
    setSlugHint(null);
    const payload = { ...form, name: form.name.trim(), slug: form.slug || slugify(form.name) };
    setSaving(true);
    try {
      if (category) await api.admin.updateResourceCategory(category.id, payload);
      else await api.admin.createResourceCategory(payload);
      onSaved(!category);
    } catch (err) {
      if (err instanceof ApiError && err.code === "SLUG_TAKEN") {
        const suggestion = typeof err.body.suggestion === "string" ? err.body.suggestion : null;
        if (slugFromName && suggestion) {
          // The slug was ours, not typed: take the free one and say so.
          setForm((f) => ({ ...f, slug: suggestion }));
          setSlugHint(
            `Der Kurzname „${payload.slug}“ ist schon vergeben. Jetzt ist der freie Kurzname „${suggestion}“ eingetragen. Bitte speichern Sie noch einmal.`,
          );
        } else {
          setFieldErrors({
            slug: suggestion
              ? `Dieser Kurzname ist schon vergeben. Frei wäre zum Beispiel „${suggestion}“.`
              : "Dieser Kurzname ist schon vergeben. Bitte wählen Sie einen anderen.",
          });
        }
      } else {
        if (err instanceof ApiError && err.fieldErrors) setFieldErrors(err.fieldErrors);
        setError(adminErrorMessage(err, "Die Kategorie konnte nicht gespeichert werden."));
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      dirty={dirty}
      title={category ? "Kategorie bearbeiten" : "Neue Kategorie"}
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose} disabled={saving} className={TOUCH}>
            Abbrechen
          </Button>
          <Button type="submit" form={formId} variant="primary" disabled={saving} className={TOUCH}>
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            Speichern
          </Button>
        </div>
      }
    >
      <form id={formId} onSubmit={save} noValidate className="space-y-4">
        <Input
          label="Name"
          required
          maxLength={120}
          value={form.name}
          error={fieldErrors.name || undefined}
          onChange={(e) => {
            const name = e.target.value;
            setForm((f) => ({ ...f, name, slug: slugFromName ? slugify(name) : f.slug }));
            setSlugHint(null);
          }}
        />
        <div>
          <Input
            label="Kurzname für Links"
            required
            maxLength={80}
            value={form.slug}
            error={fieldErrors.slug || undefined}
            onChange={(e) => {
              setSlugFromName(false);
              setSlugHint(null);
              setFieldErrors((f) => ({ ...f, slug: "" }));
              setForm((f) => ({ ...f, slug: slugify(e.target.value) }));
            }}
          />
          {slugHint ? (
            <p role="alert" className="text-xs text-[var(--color-error)] mt-1">
              {slugHint}
            </p>
          ) : (
            !fieldErrors.slug && (
              <p className="text-xs text-[var(--color-on-surface-variant)] mt-1">
                Kleinbuchstaben, Zahlen und Bindestriche. Jede Kategorie braucht einen eigenen.
              </p>
            )
          )}
        </div>
        <Input
          label="Beschreibung (optional)"
          maxLength={2000}
          value={form.description ?? ""}
          error={fieldErrors.description || undefined}
          onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
        />
        <div className="flex items-end gap-3">
          <span
            aria-hidden="true"
            className="w-10 h-10 flex-shrink-0 rounded-full bg-[var(--color-surface-container-high)] flex items-center justify-center text-[var(--color-on-surface-variant)]"
          >
            <Icon className="w-5 h-5" />
          </span>
          <div className="flex-1 min-w-0">
            <Select
              label="Symbol"
              value={form.icon ?? "Gamepad2"}
              onChange={(e) => setForm((f) => ({ ...f, icon: e.target.value }))}
              options={iconOptions}
            />
          </div>
        </div>
        <label className={CHECK_ROW}>
          <input
            type="checkbox"
            className="mt-0.5"
            checked={form.isActive}
            onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))}
          />
          <span>
            Aktiv
            <span className={cn("block text-xs text-[var(--color-on-surface-variant)]")}>
              {activityCount > 0
                ? `Ohne Haken verschwinden die Kategorie und ihre ${activityCount === 1 ? "Aktivität" : `${activityCount} Aktivitäten`} von der Buchungsseite. Bestehende Buchungen bleiben.`
                : "Ohne Haken verschwinden die Kategorie und ihre Aktivitäten von der Buchungsseite."}
            </span>
          </span>
        </label>

        {error && (
          <div
            role="alert"
            className="rounded-md bg-[var(--color-error-container)] text-[var(--color-on-error-container)] p-3 text-sm"
          >
            {error}
          </div>
        )}
      </form>
    </Modal>
  );
}
