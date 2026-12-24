"use client";

import { useEffect, useState } from "react";
import { useAccess } from "@/components/access-provider";
import { useAsyncAction } from "@/components/admin/use-async-action";
import { Input, Select } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "@/lib/api";
import { REVIEW_SEND_AT, REVIEW_URL_MAX, type ReviewSendAt, type ReviewSettings } from "@/lib/reviews/rules";
import { SaveRow, readableError } from "./save-helpers";

/** The mail that asks guests for a review after their visit. */
export function ReviewsForm() {
  const canEdit = useAccess().can("settings.profile");
  const save = useAsyncAction();
  const [saved, setSaved] = useState<ReviewSettings | null>(null);
  const [form, setForm] = useState<ReviewSettings | null>(null);
  const [urlError, setUrlError] = useState<string | undefined>();
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    api.admin
      .getReviewSettings()
      .then((s) => {
        if (gone) return;
        setSaved(s);
        setForm(s);
      })
      .catch((err) => !gone && setLoadError(readableError(err, "Die Einstellungen konnten nicht geladen werden.")));
    return () => {
      gone = true;
    };
  }, []);

  if (loadError) return <p className="text-sm text-[var(--color-error)]" role="alert">{loadError}</p>;
  if (!form || !saved) return null;

  const dirty = form.enabled !== saved.enabled || form.url.trim() !== saved.url || form.sendAt !== saved.sendAt;
  const patch = (part: Partial<ReviewSettings>) => {
    setUrlError(undefined);
    setForm({ ...form, ...part });
  };

  const submit = () =>
    save.run(async () => {
      try {
        const answer = await api.admin.updateReviewSettings(form);
        setSaved(answer);
        setForm(answer);
      } catch (err) {
        if (err instanceof ApiError) setUrlError(err.fieldErrors?.url);
        throw new Error(readableError(err, "Die Einstellungen konnten nicht gespeichert werden."));
      }
    }, "reviews");

  return (
    <section className="max-w-lg space-y-5">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)]">Nach Bewertungen fragen</h3>
          <p className="text-sm text-[var(--color-on-surface-variant)] mt-1 leading-relaxed">
            Eine E-Mail nach dem Besuch, je Gast höchstens alle 90 Tage. Sie geht an Gäste, die ab dem Einschalten auf Ihrer Buchungsseite reservieren.
          </p>
        </div>
        <Switch label="Nach Bewertungen fragen" checked={form.enabled} disabled={!canEdit} onChange={(enabled) => patch({ enabled })} />
      </div>
      {form.enabled && (
        <>
          <Input
            label="Adresse Ihrer Bewertungsseite"
            type="url"
            inputMode="url"
            maxLength={REVIEW_URL_MAX}
            placeholder="https://g.page/r/…/review"
            value={form.url}
            error={urlError}
            disabled={!canEdit}
            onChange={(e) => patch({ url: e.target.value })}
          />
          <Select
            label="Zeitpunkt"
            value={form.sendAt}
            disabled={!canEdit}
            options={Object.entries(REVIEW_SEND_AT).map(([value, label]) => ({ value, label }))}
            onChange={(e) => patch({ sendAt: e.target.value as ReviewSendAt })}
          />
        </>
      )}
      {(form.enabled || dirty || save.success) && (
        <SaveRow saved={save.success === "reviews"} saving={save.pending} disabled={!canEdit || !dirty} error={urlError ? null : save.error} onSave={() => void submit()} />
      )}
    </section>
  );
}
