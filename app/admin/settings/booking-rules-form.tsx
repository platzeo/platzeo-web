"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { BOOKING_RULE_BOUNDS, type BookingRuleKey } from "@/lib/booking-fields";
import { restaurantUpdateSchema, zodFieldErrors } from "@/lib/validations";
import { useAsyncAction } from "@/components/admin/use-async-action";
import { useAccess } from "@/components/access-provider";
import { useUnsavedChanges } from "@/lib/use-unsaved-changes";
import { ReadOnlyNote, SaveRow, readableError } from "./save-helpers";

interface RulesRestaurant {
  minAdvanceHours: number;
  maxAdvanceDays: number;
  slotIntervalMinutes: number;
  bufferMinutes: number;
  defaultTurnoverMinutes: number;
  maxPartySize: number;
  tableWarningMinutes?: number | null;
  confirmationMode: "instant" | "request";
  capacityUnit?: "covers" | "tables" | null;
  requireEmailVerification: boolean;
  requestModeAbovePartySize: number | null;
  turnoverByPartySize?: Record<string, number> | null;
}

// The number fields, in the order of the form.
const NUMBER_FIELDS: { key: BookingRuleKey; label: string }[] = [
  { key: "minAdvanceHours", label: "Frühestmögliche Buchung (Std.)" },
  { key: "maxAdvanceDays", label: "Max. Buchungsfenster (Tage)" },
  { key: "slotIntervalMinutes", label: "Zeitslot-Intervall (Min.)" },
  { key: "bufferMinutes", label: "Buffer zwischen Res. (Min.)" },
  { key: "defaultTurnoverMinutes", label: "Standard Aufenthaltsdauer (Min.)" },
  { key: "maxPartySize", label: "Max. Personenanzahl (Online)" },
  { key: "tableWarningMinutes", label: "Tisch-Warnung (Min.)" },
];

type StayRow = { key: number; size: string; minutes: string };

interface FormState {
  numbers: Record<BookingRuleKey, string>;
  confirmationMode: "instant" | "request";
  capacityUnit: "covers" | "tables";
  requireEmailVerification: boolean;
  /** Requests instead of instant confirmation for large parties. */
  requestLarge: boolean;
  /** Parties above this size are requests ("" while typing). */
  requestAbove: string;
  /** Stay per party size, one row per exception from the standard stay. */
  stays: StayRow[];
}

let nextRowKey = 1;

function stateOf(r: RulesRestaurant): FormState {
  return {
    numbers: {
      minAdvanceHours: String(r.minAdvanceHours),
      maxAdvanceDays: String(r.maxAdvanceDays),
      slotIntervalMinutes: String(r.slotIntervalMinutes),
      bufferMinutes: String(r.bufferMinutes),
      defaultTurnoverMinutes: String(r.defaultTurnoverMinutes),
      maxPartySize: String(r.maxPartySize),
      tableWarningMinutes: String(r.tableWarningMinutes ?? 30),
    },
    confirmationMode: r.confirmationMode,
    capacityUnit: r.capacityUnit ?? "covers",
    requireEmailVerification: r.requireEmailVerification,
    requestLarge: r.requestModeAbovePartySize != null,
    requestAbove: r.requestModeAbovePartySize != null ? String(r.requestModeAbovePartySize) : "",
    stays: Object.entries(r.turnoverByPartySize ?? {})
      .map(([size, minutes]) => ({ size: Number(size), minutes }))
      .filter((row) => Number.isFinite(row.size))
      .sort((a, b) => a.size - b.size)
      .map((row) => ({ key: nextRowKey++, size: String(row.size), minutes: String(row.minutes) })),
  };
}

/** A whole number typed into a field, or null when it is not one. */
function wholeNumber(text: string): number | null {
  const t = text.trim();
  return /^\d+$/.test(t) ? Number(t) : null;
}

/**
 * The request body for the form, and what is wrong with it. Number fields are
 * text while typing: an emptied field used to be sent as 0.
 */
function toPayload(s: FormState): { data: Record<string, unknown>; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const data: Record<string, unknown> = {
    confirmationMode: s.confirmationMode,
    capacityUnit: s.capacityUnit,
    requireEmailVerification: s.requireEmailVerification,
  };

  for (const { key } of NUMBER_FIELDS) {
    const n = wholeNumber(s.numbers[key]);
    const { min, max } = BOOKING_RULE_BOUNDS[key];
    if (n === null) errors[key] = `Bitte eine ganze Zahl von ${min} bis ${max} eingeben`;
    else data[key] = n;
  }

  if (s.requestLarge) {
    const n = wholeNumber(s.requestAbove);
    if (n === null || n < 1) errors.requestModeAbovePartySize = "Bitte eine Personenzahl ab 1 eingeben";
    else data.requestModeAbovePartySize = n;
  } else {
    data.requestModeAbovePartySize = null;
  }

  const stays: Record<string, number> = {};
  for (const row of s.stays) {
    if (row.size.trim() === "" && row.minutes.trim() === "") continue; // untouched row
    const size = wholeNumber(row.size);
    const minutes = wholeNumber(row.minutes);
    if (size === null || size < 1 || minutes === null) {
      errors.turnoverByPartySize = "Bitte in jeder Zeile eine Personenzahl und eine Dauer in Minuten eingeben";
    } else if (String(size) in stays) {
      errors.turnoverByPartySize = `Für ${size} Personen gibt es zwei Zeilen`;
    } else {
      stays[String(size)] = minutes;
    }
  }
  data.turnoverByPartySize = stays;

  return { data, errors };
}

/** Booking rules tab of the settings. */
export function BookingRulesForm({
  restaurant,
  onSaved,
}: {
  restaurant: RulesRestaurant;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onSaved: (updated: any) => void;
}) {
  const { can } = useAccess();
  const canEdit = can("settings.booking_rules");
  const save = useAsyncAction();
  const [form, setForm] = useState<FormState>(() => stateOf(restaurant));
  const [baseline, setBaseline] = useState(() => JSON.stringify(toPayload(stateOf(restaurant)).data));
  const [errors, setErrors] = useState<Record<string, string>>({});

  const dirty = JSON.stringify(toPayload(form).data) !== baseline;
  const unsaved = useUnsavedChanges(dirty);

  function patch(next: Partial<FormState>, clear?: string) {
    setForm((f) => ({ ...f, ...next }));
    if (clear) {
      setErrors((e) => {
        if (!(clear in e)) return e;
        const rest = { ...e };
        delete rest[clear];
        return rest;
      });
    }
  }

  async function submit() {
    const { data, errors: found } = toPayload(form);
    const checked = restaurantUpdateSchema.safeParse(data);
    const all = { ...(checked.success ? {} : zodFieldErrors(checked.error)), ...found };
    if (Object.keys(all).length > 0) {
      setErrors(all);
      save.setError("Bitte prüfen Sie die markierten Angaben.");
      return;
    }
    setErrors({});
    await save.run(async () => {
      try {
        const updated = await api.admin.updateRestaurant(data);
        onSaved(updated);
        const fresh = stateOf(updated);
        setForm(fresh);
        setBaseline(JSON.stringify(toPayload(fresh).data));
      } catch (err) {
        if (err instanceof ApiError && err.fieldErrors) setErrors(err.fieldErrors);
        throw new Error(readableError(err, "Die Buchungseinstellungen konnten nicht gespeichert werden."));
      }
    }, "booking");
  }

  const number = (key: BookingRuleKey) => {
    const field = NUMBER_FIELDS.find((f) => f.key === key)!;
    const { min, max } = BOOKING_RULE_BOUNDS[key];
    return (
      <Input
        label={field.label}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={1}
        disabled={!canEdit}
        value={form.numbers[key]}
        onChange={(e) => patch({ numbers: { ...form.numbers, [key]: e.target.value } }, key)}
        error={errors[key]}
      />
    );
  };

  const maxParty = wholeNumber(form.numbers.maxPartySize) ?? restaurant.maxPartySize;
  const requestAbove = wholeNumber(form.requestAbove);

  return (
    // `@container`: the two-column rows follow the width of this column. On
    // a portrait tablet the window is 820 px wide but the column only 300.
    <section className="@container max-w-lg space-y-6">
      <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-4">
        Buchungseinstellungen
      </h3>
      {!canEdit && <ReadOnlyNote what="die Buchungseinstellungen" />}
      <div className="space-y-5">
        <div className="grid grid-cols-1 @md:grid-cols-2 gap-4">
          {number("minAdvanceHours")}
          {number("maxAdvanceDays")}
        </div>
        <div className="grid grid-cols-1 @md:grid-cols-2 gap-4">
          {number("slotIntervalMinutes")}
          {number("bufferMinutes")}
        </div>
        {number("defaultTurnoverMinutes")}

        {/* Stay per party size */}
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-1">
            Aufenthaltsdauer nach Personenzahl
          </p>
          <p className="text-xs text-[var(--color-on-surface-variant)] mb-3">
            Größere Runden bleiben länger. Tragen Sie hier ein, für welche Personenzahl eine andere Dauer als die
            Standard-Aufenthaltsdauer gilt. Davon hängt ab, wie lange ein Tisch belegt ist und welche Uhrzeit die letzte buchbare ist.
          </p>
          <div className="space-y-2">
            {form.stays.map((row, index) => (
              <div key={row.key} className="flex items-end gap-3">
                <div className="flex-1 min-w-0">
                  <Input
                    label={index === 0 ? "Personen" : undefined}
                    aria-label={index === 0 ? undefined : `Personen, Zeile ${index + 1}`}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={BOOKING_RULE_BOUNDS.maxPartySize.max}
                    disabled={!canEdit}
                    value={row.size}
                    onChange={(e) =>
                      patch({ stays: form.stays.map((s) => (s.key === row.key ? { ...s, size: e.target.value } : s)) }, "turnoverByPartySize")
                    }
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <Input
                    label={index === 0 ? "Dauer (Min.)" : undefined}
                    aria-label={index === 0 ? undefined : `Dauer in Minuten, Zeile ${index + 1}`}
                    type="number"
                    inputMode="numeric"
                    min={BOOKING_RULE_BOUNDS.defaultTurnoverMinutes.min}
                    max={BOOKING_RULE_BOUNDS.defaultTurnoverMinutes.max}
                    disabled={!canEdit}
                    value={row.minutes}
                    onChange={(e) =>
                      patch({ stays: form.stays.map((s) => (s.key === row.key ? { ...s, minutes: e.target.value } : s)) }, "turnoverByPartySize")
                    }
                  />
                </div>
                <button
                  type="button"
                  aria-label={`Zeile ${index + 1} entfernen`}
                  title="Zeile entfernen"
                  disabled={!canEdit}
                  onClick={() => patch({ stays: form.stays.filter((s) => s.key !== row.key) }, "turnoverByPartySize")}
                  className="w-10 h-10 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors cursor-pointer flex-shrink-0 disabled:opacity-50"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ))}
            {errors.turnoverByPartySize && (
              <p className="text-xs text-[var(--color-error)]" role="alert">{errors.turnoverByPartySize}</p>
            )}
            {canEdit && (
              <button
                type="button"
                onClick={() => patch({ stays: [...form.stays, { key: nextRowKey++, size: "", minutes: "" }] })}
                className="flex items-center gap-1.5 min-h-10 text-sm text-[var(--color-primary)] hover:underline cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Personenzahl hinzufügen
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 @md:grid-cols-2 gap-4">
          {number("maxPartySize")}
          {number("tableWarningMinutes")}
        </div>

        <Select
          label="Bestätigungsmodus"
          value={form.confirmationMode}
          disabled={!canEdit}
          onChange={(e) => patch({ confirmationMode: e.target.value as FormState["confirmationMode"] })}
          options={[
            { value: "instant", label: "Sofortbestätigung" },
            { value: "request", label: "Anfragemodus (manuelle Freigabe)" },
          ]}
        />

        {/* Request mode above a party size */}
        <div className="py-3 border-t border-[var(--color-surface-container)]">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-[var(--color-on-surface)]">
                Große Gruppen nur auf Anfrage
              </p>
              <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
                Reservierungen über einer Personenzahl werden nicht sofort bestätigt, sondern warten auf Ihre Freigabe.
              </p>
            </div>
            <Switch
              checked={form.requestLarge}
              disabled={!canEdit}
              label="Große Gruppen nur auf Anfrage"
              onChange={(on) =>
                patch(
                  { requestLarge: on, requestAbove: on && form.requestAbove === "" ? String(Math.max(1, Math.min(8, maxParty - 1))) : form.requestAbove },
                  "requestModeAbovePartySize",
                )
              }
            />
          </div>
          {form.requestLarge && (
            <div className="mt-3 max-w-[14rem]">
              <Input
                label="Auf Anfrage ab mehr als … Personen"
                type="number"
                inputMode="numeric"
                min={1}
                max={BOOKING_RULE_BOUNDS.maxPartySize.max}
                disabled={!canEdit}
                value={form.requestAbove}
                onChange={(e) => patch({ requestAbove: e.target.value }, "requestModeAbovePartySize")}
                error={errors.requestModeAbovePartySize}
              />
            </div>
          )}
          {form.requestLarge && requestAbove !== null && (
            <p className="text-xs text-[var(--color-on-surface-variant)] mt-2">
              {form.confirmationMode === "request"
                ? "Im Anfragemodus warten ohnehin alle Reservierungen auf Ihre Freigabe."
                : requestAbove >= maxParty
                  ? `Online sind höchstens ${maxParty} Personen buchbar, die Regel greift also nie.`
                  : `Bis ${requestAbove} Personen wird sofort bestätigt, ab ${requestAbove + 1} Personen geht eine Anfrage ein.`}
            </p>
          )}
        </div>

        <Select
          label="Kapazitätseinheit (Schichten)"
          value={form.capacityUnit}
          disabled={!canEdit}
          onChange={(e) => patch({ capacityUnit: e.target.value as FormState["capacityUnit"] })}
          options={[
            { value: "covers", label: "Plätze (Personen)" },
            { value: "tables", label: "Tische" },
          ]}
        />

        <div className="flex items-center justify-between gap-4 py-3 border-t border-[var(--color-surface-container)]">
          <div>
            <p className="text-sm font-medium text-[var(--color-on-surface)]">
              E-Mail-Verifizierung für Buchungen
            </p>
            <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
              Gäste müssen ihre E-Mail bestätigen, bevor die Reservierung abgeschlossen wird.
            </p>
          </div>
          <Switch
            checked={form.requireEmailVerification}
            disabled={!canEdit}
            label="E-Mail-Verifizierung für Buchungen"
            onChange={(on) => patch({ requireEmailVerification: on })}
          />
        </div>
      </div>

      <SaveRow
        saved={save.success === "booking"}
        saving={save.pending}
        disabled={!canEdit || !dirty}
        error={save.error}
        onSave={submit}
      />

      <Modal open={unsaved.pendingHref !== null} onClose={unsaved.stay} title="Ungespeicherte Änderungen" className="max-w-md">
        <p className="text-sm text-[var(--color-on-surface)] leading-relaxed">
          Ihre Änderungen an den Buchungseinstellungen sind noch nicht gespeichert. Wenn Sie die Seite verlassen, gehen sie verloren.
        </p>
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={unsaved.stay}>Auf der Seite bleiben</Button>
          <Button variant="destructive" onClick={unsaved.leave}>Verwerfen und verlassen</Button>
        </div>
      </Modal>
    </section>
  );
}

function Switch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      // The pseudo-element makes the 44 × 24 switch a 44 × 44 touch target.
      className={cn(
        "relative inline-flex h-6 w-11 items-center rounded-full transition-colors flex-shrink-0 cursor-pointer",
        "before:absolute before:-inset-y-2.5 before:inset-x-0 before:content-['']",
        "disabled:opacity-50 disabled:cursor-not-allowed",
        checked ? "bg-[var(--color-primary)]" : "bg-[var(--color-surface-container-high)]",
      )}
    >
      <span
        className={cn(
          "inline-block h-4 w-4 transform rounded-full bg-white transition-transform",
          checked ? "translate-x-6" : "translate-x-1",
        )}
      />
    </button>
  );
}
