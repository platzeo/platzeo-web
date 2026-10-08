"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAdminStore } from "@/lib/store";
import { fromDateTimeLocalValue, toDateTimeLocalValue } from "@/lib/dates";
import { Field, NumberInput, Section, Toggle, controlCls, dayLabel, num } from "./shared";
import { fieldErrorsOf, loyaltyError, loyaltyRequest } from "./request";
import type { Reward } from "./types";

type Draft = Omit<Reward, "id">;

const NEW_REWARD: Draft = {
  title: "",
  description: null,
  kind: "points_cost",
  cost: 0,
  couponCode: null,
  couponType: null,
  couponValue: 0,
  maxRedemptions: null,
  maxPerCard: 1,
  validFrom: null,
  validUntil: null,
  active: true,
  sortOrder: 0,
  imageUrl: null,
};

const KIND_LABEL: Record<Reward["kind"], string> = {
  threshold: "Stufe",
  points_cost: "Einkauf",
  coupon: "Gutschein",
};

const EURO = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });

function couponText(r: Pick<Reward, "kind" | "couponType" | "couponValue">): string | null {
  if (r.kind !== "coupon" || !r.couponType) return null;
  if (r.couponType === "percent") return `${r.couponValue} % Rabatt`;
  if (r.couponType === "fixed_cents") return `${EURO.format(r.couponValue / 100)} Rabatt`;
  if (r.couponType === "free_item") return "Gratis-Artikel";
  return "Eigene Regel";
}

/** What a row says about a reward besides its title. */
function rewardSummary(r: Reward, unitPlural: string, now: number): string {
  const parts: string[] = [KIND_LABEL[r.kind]];
  if (r.kind === "threshold") parts.push(`ab ${num(r.cost)} ${unitPlural}`);
  else if (r.cost > 0) parts.push(`kostet ${num(r.cost)} ${unitPlural}`);
  const coupon = couponText(r);
  if (coupon) parts.push(coupon);
  if (r.couponCode) parts.push(`Code ${r.couponCode}`);
  if (r.maxRedemptions) parts.push(`höchstens ${num(r.maxRedemptions)}-mal`);
  if (!r.active) parts.push("pausiert");
  else if (r.validFrom && new Date(r.validFrom).getTime() > now) parts.push(`gilt ab ${dayLabel(r.validFrom)}`);
  else if (r.validUntil && new Date(r.validUntil).getTime() < now) parts.push(`abgelaufen am ${dayLabel(r.validUntil)}`);
  else if (r.validUntil) parts.push(`gilt bis ${dayLabel(r.validUntil)}`);
  return parts.join(" · ");
}

/** Further rewards next to the main one: tiers, things to buy with points, coupons. */
export function RewardsSection({
  mode,
  unitPlural,
  readOnly,
}: {
  mode: "stamp" | "points";
  unitPlural: string;
  readOnly: boolean;
}) {
  const { showNotice } = useAdminStore();
  const [rewards, setRewards] = useState<Reward[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  const load = useCallback(async () => {
    try {
      setRewards(await loyaltyRequest<Reward[]>("/api/admin/loyalty/rewards"));
      setLoadError(null);
    } catch (err) {
      setLoadError(loyaltyError(err));
    }
  }, []);

  useEffect(() => {
    void (async () => {
      await load();
    })();
  }, [load]);

  async function create(body: Draft) {
    await loyaltyRequest("/api/admin/loyalty/rewards", { method: "POST", body });
    await load();
    setCreating(false);
    showNotice({ text: "Belohnung angelegt." });
  }

  async function update(id: string, body: Draft) {
    await loyaltyRequest(`/api/admin/loyalty/rewards/${id}`, { method: "PATCH", body });
    await load();
    setEditing(null);
    showNotice({ text: "Belohnung gespeichert." });
  }

  async function remove(id: string) {
    await loyaltyRequest(`/api/admin/loyalty/rewards/${id}`, { method: "DELETE" });
    await load();
    setEditing(null);
    showNotice({ text: "Belohnung gelöscht." });
  }

  return (
    <Section
      title="Weitere Belohnungen und Gutscheine"
      description="Stufen, Einkäufe mit Guthaben und Gutscheine. Das Team löst sie unter „Einlösen“ ein, Gäste sehen sie auf ihrer Karte."
      defaultOpen={false}
    >
      {loadError ? (
        <p role="alert" className="text-sm text-[var(--color-error)]">
          {loadError}
        </p>
      ) : rewards === null ? (
        <div className="flex justify-center py-4">
          <Loader2 className="w-4 h-4 animate-spin text-[var(--color-on-surface-variant)]" />
        </div>
      ) : rewards.length === 0 && !creating ? (
        <p className="text-sm text-[var(--color-on-surface-variant)]">Es gibt noch keine weiteren Belohnungen.</p>
      ) : (
        <ul>
          {rewards.map((r) =>
            editing === r.id ? (
              <li key={r.id} className="py-3">
                <RewardEditor
                  mode={mode}
                  unitPlural={unitPlural}
                  initial={r}
                  onCancel={() => setEditing(null)}
                  onSave={(body) => update(r.id, body)}
                  onDelete={() => remove(r.id)}
                />
              </li>
            ) : (
              <li key={r.id} className="py-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                <div className={`flex-1 min-w-[12rem] ${r.active ? "" : "opacity-70"}`}>
                  <p className="font-medium break-words">{r.title || "(ohne Titel)"}</p>
                  <p className="text-sm text-[var(--color-on-surface-variant)]">{rewardSummary(r, unitPlural, now)}</p>
                </div>
                {!readOnly && (
                  <Button variant="tertiary" onClick={() => { setCreating(false); setEditing(r.id); }}>
                    Bearbeiten
                  </Button>
                )}
              </li>
            ),
          )}
        </ul>
      )}

      {creating && (
        <RewardEditor mode={mode} unitPlural={unitPlural} initial={NEW_REWARD} onCancel={() => setCreating(false)} onSave={create} />
      )}

      {!creating && !readOnly && (
        <Button variant="secondary" onClick={() => { setEditing(null); setCreating(true); }}>
          <Plus className="w-4 h-4" /> Belohnung hinzufügen
        </Button>
      )}
    </Section>
  );
}

function RewardEditor({
  mode,
  unitPlural,
  initial,
  onCancel,
  onSave,
  onDelete,
}: {
  mode: "stamp" | "points";
  unitPlural: string;
  initial: Draft | Reward;
  onCancel: () => void;
  onSave: (body: Draft) => Promise<void>;
  onDelete?: () => Promise<void>;
}) {
  const [r, setR] = useState<Draft>(() => {
    const { id: _id, ...rest } = initial as Reward;
    void _id;
    return rest;
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [askDelete, setAskDelete] = useState(false);

  function set<K extends keyof Draft>(key: K, value: Draft[K]) {
    setR((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  const costLabel =
    r.kind === "threshold"
      ? `Ab wie vielen ${unitPlural}`
      : r.kind === "points_cost"
        ? `Kosten in ${unitPlural}`
        : `Kosten in ${unitPlural} (optional)`;

  async function save() {
    setError(null);
    const local: Record<string, string> = {};
    if (!r.title.trim()) local.title = "Bitte einen Titel eingeben.";
    if (r.kind === "coupon" && r.couponType === "percent" && r.couponValue > 100) {
      local.couponValue = "Ein Rabatt kann höchstens 100 % betragen.";
    }
    if (r.validFrom && r.validUntil && new Date(r.validUntil).getTime() <= new Date(r.validFrom).getTime()) {
      local.validUntil = "„Gültig bis“ muss nach „Gültig ab“ liegen.";
    }
    if (Object.keys(local).length > 0) {
      setErrors(local);
      return;
    }
    setBusy("save");
    try {
      await onSave({
        ...r,
        title: r.title.trim(),
        // Coupon details only belong to a coupon.
        couponCode: r.kind === "coupon" ? r.couponCode?.trim() || null : null,
        couponType: r.kind === "coupon" ? r.couponType : null,
        couponValue: r.kind === "coupon" ? r.couponValue : 0,
      });
    } catch (err) {
      setErrors(fieldErrorsOf(err));
      setError(loyaltyError(err));
    } finally {
      setBusy(null);
    }
  }

  async function del() {
    if (!onDelete) return;
    setBusy("delete");
    setError(null);
    try {
      await onDelete();
    } catch (err) {
      setError(loyaltyError(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3 pl-4" style={{ borderLeft: "4px solid var(--color-primary)" }} data-testid="reward-editor">
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Titel" error={errors.title}>
          <input value={r.title} onChange={(e) => set("title", e.target.value)} maxLength={200} placeholder="z. B. Großer Kaffee gratis" className={controlCls} />
        </Field>
        <Field
          label="Art"
          hint={
            r.kind === "threshold"
              ? "Der Gast erreicht die Stufe mit seinem Guthaben. Einlösen kostet nichts."
              : r.kind === "points_cost"
                ? "Beim Einlösen werden die Kosten vom Guthaben abgezogen."
                : "Beim Einlösen sieht das Team den Code. Kosten werden abgezogen, wenn welche eingetragen sind."
          }
        >
          <select className={controlCls} value={r.kind} onChange={(e) => set("kind", e.target.value as Reward["kind"])}>
            <option value="threshold">Stufe</option>
            <option value="points_cost">Einkauf mit {unitPlural}</option>
            <option value="coupon">Gutschein</option>
          </select>
        </Field>
      </div>

      <Field label="Beschreibung" error={errors.description}>
        <textarea className={controlCls} rows={2} maxLength={2000} value={r.description ?? ""} onChange={(e) => set("description", e.target.value || null)} />
      </Field>

      <div className="grid sm:grid-cols-3 gap-3">
        <Field label={costLabel} error={errors.cost}>
          <NumberInput value={r.cost} onChange={(v) => set("cost", v ?? 0)} emptyValue={0} min={0} max={mode === "stamp" ? 1000 : 1_000_000} invalid={!!errors.cost} />
        </Field>
        <Field label="Höchstens insgesamt" hint="Leer: unbegrenzt." error={errors.maxRedemptions}>
          <NumberInput value={r.maxRedemptions} onChange={(v) => set("maxRedemptions", v && v > 0 ? v : null)} emptyValue={null} min={1} max={1_000_000} placeholder="unbegrenzt" invalid={!!errors.maxRedemptions} />
        </Field>
        <Field label="Höchstens pro Karte" error={errors.maxPerCard}>
          <NumberInput value={r.maxPerCard} onChange={(v) => set("maxPerCard", v ?? 1)} emptyValue={1} min={1} max={1000} invalid={!!errors.maxPerCard} />
        </Field>
      </div>

      {r.kind === "coupon" && (
        <div className="grid sm:grid-cols-3 gap-3">
          <Field label="Gutschein-Code" hint="Für die Kasse. Jeder Code nur einmal." error={errors.couponCode}>
            <input
              maxLength={32}
              placeholder="z. B. HERBST2026"
              value={r.couponCode ?? ""}
              onChange={(e) => set("couponCode", e.target.value.toUpperCase() || null)}
              className={`${controlCls} font-mono`}
              aria-invalid={!!errors.couponCode || undefined}
            />
          </Field>
          <Field label="Art des Gutscheins" error={errors.couponType}>
            <select className={controlCls} value={r.couponType ?? ""} onChange={(e) => set("couponType", (e.target.value || null) as Reward["couponType"])}>
              <option value="">Bitte wählen</option>
              <option value="percent">Rabatt in Prozent</option>
              <option value="fixed_cents">Rabatt in Euro</option>
              <option value="free_item">Gratis-Artikel</option>
              <option value="custom">Eigene Regel</option>
            </select>
          </Field>
          {r.couponType === "percent" && (
            <Field label="Prozent (1 bis 100)" error={errors.couponValue}>
              <NumberInput value={r.couponValue} onChange={(v) => set("couponValue", v ?? 0)} emptyValue={0} min={0} max={100} invalid={!!errors.couponValue} />
            </Field>
          )}
          {r.couponType === "fixed_cents" && (
            <Field label="Rabatt in Euro" error={errors.couponValue}>
              <EuroInput cents={r.couponValue} onChange={(c) => set("couponValue", c)} />
            </Field>
          )}
        </div>
      )}

      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Gültig ab" hint="Leer: sofort. Uhrzeit des Restaurants." error={errors.validFrom}>
          <input type="datetime-local" className={controlCls} value={toDateTimeLocalValue(r.validFrom)} onChange={(e) => set("validFrom", fromDateTimeLocalValue(e.target.value)?.toISOString() ?? null)} />
        </Field>
        <Field label="Gültig bis" hint="Leer: unbegrenzt." error={errors.validUntil}>
          <input type="datetime-local" className={controlCls} value={toDateTimeLocalValue(r.validUntil)} onChange={(e) => set("validUntil", fromDateTimeLocalValue(e.target.value)?.toISOString() ?? null)} />
        </Field>
      </div>

      <Field label="Position in der Liste" hint="Kleinere Zahlen stehen weiter oben." error={errors.sortOrder} className="max-w-[12rem]">
        <NumberInput value={r.sortOrder} onChange={(v) => set("sortOrder", v ?? 0)} emptyValue={0} min={0} max={10000} />
      </Field>

      <Toggle label="Aktiv" description="Ausgeschaltet wird die Belohnung nicht angeboten." checked={r.active} onChange={(v) => set("active", v)} />

      {error && (
        <p role="alert" className="text-sm text-[var(--color-error)]">
          {error}
        </p>
      )}

      {askDelete ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm">Diese Belohnung löschen? Bisherige Einlösungen bleiben im Verlauf.</span>
          <Button variant="destructive" onClick={del} disabled={busy !== null}>
            {busy === "delete" && <Loader2 className="w-4 h-4 animate-spin" />}
            Ja, löschen
          </Button>
          <Button variant="ghost" onClick={() => setAskDelete(false)} disabled={busy !== null}>
            Abbrechen
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={save} disabled={busy !== null}>
            {busy === "save" && <Loader2 className="w-4 h-4 animate-spin" />}
            Belohnung speichern
          </Button>
          <Button variant="secondary" onClick={onCancel} disabled={busy !== null}>
            Abbrechen
          </Button>
          {onDelete && (
            <Button variant="ghost" onClick={() => setAskDelete(true)} disabled={busy !== null} className="sm:ml-auto text-[var(--color-error)]">
              <Trash2 className="w-4 h-4" /> Löschen
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** Euro amount typed with a comma or a point, stored in cents. */
export function EuroInput({
  cents,
  onChange,
  disabled,
}: {
  cents: number;
  onChange: (cents: number) => void;
  disabled?: boolean;
}) {
  const format = (c: number) => (c / 100).toFixed(2).replace(".", ",");
  const [text, setText] = useState(format(cents));
  return (
    <input
      type="text"
      inputMode="decimal"
      value={text}
      disabled={disabled}
      onChange={(e) => {
        const next = e.target.value.replace(/[^\d.,]/g, "");
        setText(next);
        const parsed = Number.parseFloat(next.replace(",", "."));
        onChange(Number.isFinite(parsed) ? Math.round(parsed * 100) : 0);
      }}
      onBlur={() => setText(format(cents))}
      className={controlCls}
    />
  );
}
