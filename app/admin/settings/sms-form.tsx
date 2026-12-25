"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAccess } from "@/components/access-provider";
import { useAsyncAction } from "@/components/admin/use-async-action";
import { Input, Select } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { api, ApiError, type SmsSettingsAnswer } from "@/lib/api";
import { SMS_SENDER_MAX, type SmsSettings } from "@/lib/sms/rules";
import { SaveRow, readableError } from "./save-helpers";

const MESSAGES = [
  { key: "confirmation", title: "Bestätigung", text: "" },
  { key: "reminder", title: "Erinnerung", text: "Wenn auch die E-Mail zur Erinnerung kommt." },
  { key: "changes", title: "Kurzfristige Änderungen", text: "Wenn Sie eine Reservierung für heute oder morgen verschieben oder stornieren." },
] as const;

/** Which messages guests also get as a text. Renders nothing where Platzeo sends none. */
export function SmsForm() {
  const { can } = useAccess();
  const canEdit = can("settings.profile");
  const save = useAsyncAction();
  const [loaded, setLoaded] = useState<Extract<SmsSettingsAnswer, { available: true }> | null>(null);
  const [form, setForm] = useState<SmsSettings | null>(null);
  const [senderError, setSenderError] = useState<string | undefined>();
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    api.admin
      .getSmsSettings()
      .then((answer) => {
        if (gone || !answer.available) return;
        setLoaded(answer);
        setForm(answer.settings);
      })
      .catch((err) => !gone && setLoadError(readableError(err, "Die Einstellungen konnten nicht geladen werden.")));
    return () => {
      gone = true;
    };
  }, []);

  if (loadError) return <p className="text-sm text-[var(--color-error)]" role="alert">{loadError}</p>;
  if (!loaded || !form) return null;

  const { settings, credits } = loaded;
  const dirty = (Object.keys(form) as (keyof SmsSettings)[]).some((k) => form[k] !== settings[k]);
  const on = form.confirmation || form.reminder || form.changes;
  const patch = (part: Partial<SmsSettings>) => {
    setSenderError(undefined);
    setForm({ ...form, ...part });
  };

  const submit = () =>
    save.run(async () => {
      try {
        const answer = await api.admin.updateSmsSettings(form);
        if (!answer.available) return;
        setLoaded(answer);
        setForm(answer.settings);
      } catch (err) {
        if (err instanceof ApiError) setSenderError(err.fieldErrors?.sender);
        throw new Error(readableError(err, "Die Einstellungen konnten nicht gespeichert werden."));
      }
    }, "sms");

  return (
    <section className="max-w-lg">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)]">SMS</h3>
        <p className="text-sm text-[var(--color-on-surface)]">
          Guthaben: {credits} SMS
          {can("billing.read") && (
            <Link
              href="/admin/billing#sms"
              className="ml-3 inline-flex items-center pointer-coarse:min-h-11 text-[var(--color-primary)] hover:underline"
            >
              {credits > 0 ? "Aufladen" : "SMS kaufen"}
            </Link>
          )}
        </p>
      </div>
      <p className="text-sm text-[var(--color-on-surface-variant)] mt-1 mb-3 leading-relaxed">
        Zusätzlich zur E-Mail, an Handynummern aus Deutschland, Österreich und der Schweiz. Jede SMS kostet ein Guthaben.
      </p>
      {MESSAGES.map(({ key, title, text }) => (
        <div key={key} className="flex items-center justify-between gap-4 py-3 border-t border-[var(--color-surface-container)]">
          <div>
            <p className="text-sm font-medium text-[var(--color-on-surface)]">{title}</p>
            {text && <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5 leading-relaxed">{text}</p>}
          </div>
          <Switch label={`SMS: ${title}`} checked={form[key]} disabled={!canEdit} onChange={(v) => patch({ [key]: v })} />
        </div>
      ))}
      {on && (
        <div className="space-y-5 pt-4 border-t border-[var(--color-surface-container)]">
          {loaded.numberAvailable && (
            <Select
              label="Absender"
              id="sms-sender-kind"
              value={form.fromNumber ? "number" : "name"}
              disabled={!canEdit}
              options={[
                { value: "name", label: "Name des Restaurants" },
                { value: "number", label: "Nummer von Platzeo" },
              ]}
              onChange={(e) => patch({ fromNumber: e.target.value === "number" })}
            />
          )}
          {!form.fromNumber && (
            <Input
              label={`Name als Absender (höchstens ${SMS_SENDER_MAX} Zeichen)`}
              id="sms-sender"
              maxLength={SMS_SENDER_MAX}
              placeholder={loaded.defaultSender}
              value={form.sender}
              error={senderError}
              disabled={!canEdit}
              onChange={(e) => patch({ sender: e.target.value })}
            />
          )}
        </div>
      )}
      {(on || dirty || save.success) && (
        <div className="mt-5">
          <SaveRow saved={save.success === "sms"} saving={save.pending} disabled={!canEdit || !dirty} error={senderError ? null : save.error} onSave={() => void submit()} />
        </div>
      )}
    </section>
  );
}
