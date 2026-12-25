"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { NUMBERS_REFUSED, NumberInput, useNumberProblems } from "@/components/ui/number-input";
import { numberToText } from "@/lib/number-input";
import { Modal } from "@/components/ui/modal";
import { api, ApiError } from "@/lib/api";
import { adminErrorMessage } from "@/lib/admin-errors";
import type { ResourcePriceMode } from "@/lib/resource-pricing";
import {
  displayClock,
  endForStorage,
  endsNextDay,
  fullDayEnd,
  isFullDay,
  openingHoursProblems,
} from "@/lib/resource-slots";
import { cn } from "@/lib/utils";
import { PaymentModeSelect } from "@/components/admin/payment-mode";
import { PictureField } from "@/components/admin/picture-field";
import {
  CHECK_ROW,
  DAY_NAMES,
  ICON_BUTTON,
  TOUCH,
  type Category,
  type HoursRow,
  type ResourceRow,
} from "../_lib/shared";

type FormState = Omit<ResourceRow, "id" | "comingBookings">;

const EMPTY: FormState = {
  categoryId: null,
  name: "",
  description: "",
  imageUrl: null,
  quantity: 1,
  maxPartySize: 4,
  minDurationMinutes: 60,
  maxDurationMinutes: 180,
  slotIntervalMinutes: 30,
  minAdvanceHours: 0,
  maxAdvanceDays: 60,
  bufferMinutes: 0,
  priceMode: "free",
  priceCents: 0,
  taxRate: 19,
  cancellationHours: 24,
  paymentMode: "on_site",
  payWithinHours: 24,
  confirmationMode: "instant",
  isOnlineBookable: true,
  isActive: true,
  useRestaurantHours: true,
  sortOrder: 0,
};

function formOf(r: ResourceRow): FormState {
  return {
    categoryId: r.categoryId,
    name: r.name,
    description: r.description ?? "",
    imageUrl: r.imageUrl,
    quantity: r.quantity,
    maxPartySize: r.maxPartySize,
    minDurationMinutes: r.minDurationMinutes,
    maxDurationMinutes: r.maxDurationMinutes,
    slotIntervalMinutes: r.slotIntervalMinutes,
    minAdvanceHours: r.minAdvanceHours,
    maxAdvanceDays: r.maxAdvanceDays,
    bufferMinutes: r.bufferMinutes,
    priceMode: r.priceMode,
    priceCents: r.priceCents,
    taxRate: r.taxRate,
    cancellationHours: r.cancellationHours,
    paymentMode: r.paymentMode,
    payWithinHours: r.payWithinHours,
    confirmationMode: r.confirmationMode,
    isOnlineBookable: r.isOnlineBookable,
    isActive: r.isActive,
    useRestaurantHours: r.useRestaurantHours,
    sortOrder: r.sortOrder,
  };
}

/** What the server stores for a row of the editor ("17:00" to "01:00" ends at "25:00"). */
const stored = (h: HoursRow) => ({
  dayOfWeek: h.dayOfWeek,
  startTime: h.startTime,
  // The same time twice is 24 hours only when the row says so (AR-09).
  endTime:
    (h.allDay && h.startTime === h.endClock ? fullDayEnd(h.startTime) : null) ?? endForStorage(h.startTime, h.endClock),
  isActive: true,
});

const SECTION = "pt-5 space-y-3";
const SECTION_TITLE = "font-display text-sm font-semibold text-[var(--color-on-surface)]";
const HINT = "text-xs text-[var(--color-on-surface-variant)]";
const LABEL = "text-sm font-medium text-[var(--color-on-surface-variant)]";

/**
 * The dialog for a new or an existing activity. Fields and opening hours are
 * saved in one request, so the dialog never ends half saved.
 */
export function ResourceForm({
  open,
  resource,
  categories,
  onClose,
  onSaved,
}: {
  open: boolean;
  /** null: a new activity. */
  resource: ResourceRow | null;
  categories: Category[];
  onClose: () => void;
  onSaved: (saved: ResourceRow, created: boolean) => void;
}) {
  const formId = useId();
  const [form, setForm] = useState<FormState>(EMPTY);
  const [hours, setHours] = useState<HoursRow[]>([]);
  const [initial, setInitial] = useState("");
  const [loadingHours, setLoadingHours] = useState(false);
  const [hoursLoadError, setHoursLoadError] = useState<string | null>(null);
  const [hoursAttempt, setHoursAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});

  // Fill the form whenever the dialog opens.
  useEffect(() => {
    if (!open) return;
    const start = resource ? formOf(resource) : { ...EMPTY, categoryId: categories[0]?.id ?? null };
    setForm(start);
    setHours([]);
    setInitial(JSON.stringify([start, []]));
    setError(null);
    setFieldErrors({});
    setRowErrors({});
    setHoursLoadError(null);
    setLoadingHours(false);
    // The categories only pick the default of a new activity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, resource]);

  // The activity's own opening hours, apart from the form: "Erneut
  // versuchen" asks for them again without touching what was typed.
  useEffect(() => {
    if (!open || !resource) return;
    let cancelled = false;
    setLoadingHours(true);
    setHoursLoadError(null);
    api.admin
      .getResourceHours(resource.id)
      .then((rows) => {
        if (cancelled) return;
        const loaded: HoursRow[] = rows.map((r: { dayOfWeek: number; startTime: string; endTime: string }) => ({
          dayOfWeek: r.dayOfWeek,
          startTime: displayClock(r.startTime),
          endClock: displayClock(r.endTime),
          ...(isFullDay(r.startTime, r.endTime) ? { allDay: true } : {}),
        }));
        setHours(loaded);
        setInitial(JSON.stringify([formOf(resource), loaded]));
      })
      .catch((err) => {
        if (!cancelled) setHoursLoadError(adminErrorMessage(err, "Die Öffnungszeiten konnten nicht geladen werden."));
      })
      .finally(() => {
        if (!cancelled) setLoadingHours(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, resource, hoursAttempt]);

  const changed = useMemo(() => JSON.stringify([form, hours]) !== initial, [form, hours, initial]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setFieldErrors((e) => (e[key] ? { ...e, [key]: "" } : e));
  };
  // Number fields whose text is refused (components/ui/number-input.tsx):
  // the form keeps their last valid value and does not send meanwhile.
  const numbers = useNumberProblems();
  type NumberKey = {
    [K in keyof FormState]: FormState[K] extends number ? K : never;
  }[keyof FormState];
  const numberField = (key: NumberKey, label: string, min: number, max: number) => (
    <NumberInput
      label={label}
      required
      min={min}
      max={max}
      value={form[key]}
      error={fieldErrors[key] || undefined}
      onChange={(v) => set(key, v)}
      onProblem={numbers.report(key)}
    />
  );
  const online = form.paymentMode === "online" && form.priceMode !== "free";
  // A refused number is typed input too: closing asks before it is lost.
  const dirty = changed || numbers.invalid;
  const setRow = (idx: number, patch: Partial<HoursRow>) => {
    setHours((rows) =>
      rows.map((r, i) => {
        if (i !== idx) return r;
        const { allDay, ...next } = { ...r, ...patch };
        // "Rund um die Uhr" belongs to the same time twice: once the times
        // differ it is gone, so typing the same time again later asks anew.
        return allDay && next.startTime === next.endClock ? { ...next, allDay: true } : next;
      }),
    );
    setRowErrors({});
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setError(null);
    setFieldErrors({});
    setRowErrors({});
    if (numbers.invalid) {
      setError(NUMBERS_REFUSED);
      return;
    }

    const ownHours = !form.useRestaurantHours;
    if (ownHours) {
      if (hoursLoadError) {
        setError("Die Öffnungszeiten konnten nicht geladen werden. Bitte laden Sie sie zuerst mit „Erneut versuchen“.");
        return;
      }
      // The same check the server runs, so the message is there before the request.
      const problems = openingHoursProblems(hours.map(stored));
      if (Object.keys(problems).length > 0) {
        setRowErrors(problems);
        setError("Bitte prüfen Sie die Öffnungszeiten.");
        return;
      }
    }

    setSaving(true);
    try {
      const payload: Record<string, unknown> = { ...form, name: form.name.trim() };
      if (ownHours) payload.hours = hours.map(stored);
      const saved: ResourceRow = resource
        ? await api.admin.updateResource(resource.id, payload)
        : await api.admin.createResource(payload);
      onSaved(saved, !resource);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.fieldErrors) setFieldErrors(err.fieldErrors);
        const rows = err.body.rowErrors;
        if (rows && typeof rows === "object") setRowErrors(rows as Record<number, string>);
      }
      setError(adminErrorMessage(err, "Die Aktivität konnte nicht gespeichert werden."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      dirty={dirty}
      title={resource ? "Aktivität bearbeiten" : "Neue Aktivität"}
      className="max-w-2xl"
      error={error}
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose} disabled={saving} className={TOUCH}>
            Abbrechen
          </Button>
          <Button type="submit" form={formId} variant="primary" disabled={saving || loadingHours} className={TOUCH}>
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            Speichern
          </Button>
        </div>
      }
    >
      <form id={formId} onSubmit={save} noValidate className="divide-y-0">
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <Input
                label="Name"
                required
                maxLength={120}
                value={form.name}
                error={fieldErrors.name || undefined}
                onChange={(e) => set("name", e.target.value)}
              />
            </div>
            <Select
              label="Kategorie"
              value={form.categoryId ?? ""}
              error={fieldErrors.categoryId || undefined}
              onChange={(e) => set("categoryId", e.target.value || null)}
              options={[
                { value: "", label: "Ohne Kategorie" },
                ...categories.map((c) => ({ value: c.id, label: c.isActive ? c.name : `${c.name} (inaktiv)` })),
              ]}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${formId}-description`} className={LABEL}>
              Beschreibung
            </label>
            <textarea
              id={`${formId}-description`}
              rows={3}
              maxLength={2000}
              className="w-full text-sm pointer-coarse:text-base bg-transparent border border-[var(--color-outline-variant)] rounded-md p-3 text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary)]"
              value={form.description ?? ""}
              onChange={(e) => set("description", e.target.value)}
            />
            {fieldErrors.description && <p className="text-xs text-[var(--color-error)]">{fieldErrors.description}</p>}
          </div>
          <PictureField
            label="Bild (optional)"
            value={form.imageUrl}
            error={fieldErrors.imageUrl || undefined}
            endpoint="/api/admin/resources/image"
            onChange={(url) => set("imageUrl", url)}
          />
        </div>

        <section className={SECTION}>
          <h3 className={SECTION_TITLE}>Buchungsregeln</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-3 gap-y-4">
            {numberField("quantity", "Anzahl (gleichzeitig buchbar)", 1, 200)}
            {numberField("maxPartySize", "Höchstens Personen", 1, 200)}
            <Select
              label="Bestätigung"
              value={form.confirmationMode}
              onChange={(e) => set("confirmationMode", e.target.value as "instant" | "request")}
              options={[
                { value: "instant", label: "Sofort bestätigt" },
                { value: "request", label: "Auf Anfrage" },
              ]}
            />
            {numberField("minDurationMinutes", "Kürzeste Dauer (Min.)", 15, 720)}
            {numberField("maxDurationMinutes", "Längste Dauer (Min.)", 15, 720)}
            {numberField("slotIntervalMinutes", "Beginn möglich alle (Min.)", 15, 120)}
            {numberField("bufferMinutes", "Pause zwischen Buchungen (Min.)", 0, 120)}
            {numberField("minAdvanceHours", "Spätestens buchbar (Std. vorher)", 0, 720)}
            {numberField("maxAdvanceDays", "Buchbar im Voraus (Tage)", 1, 365)}
            {numberField("cancellationHours", "Stornofrist (Std.)", 0, 720)}
          </div>
        </section>

        <section className={SECTION}>
          <h3 className={SECTION_TITLE}>Preis</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-3 gap-y-4">
            <Select
              label="Berechnung"
              value={form.priceMode}
              onChange={(e) => set("priceMode", e.target.value as ResourcePriceMode)}
              options={[
                { value: "free", label: "Kostenlos" },
                { value: "per_hour", label: "Pro Stunde" },
                { value: "per_booking", label: "Pro Buchung" },
                { value: "per_person", label: "Pro Person" },
              ]}
            />
            {form.priceMode === "free" ? (
              <Input label="Preis (€)" disabled readOnly value={numberToText((form.priceCents ?? 0) / 100, 2)} />
            ) : (
              <NumberInput
                label="Preis (€)"
                required
                decimals={2}
                min={0}
                max={10_000}
                value={(form.priceCents ?? 0) / 100}
                error={fieldErrors.priceCents || undefined}
                onChange={(v) => set("priceCents", Math.round(v * 100))}
                onProblem={numbers.report("priceCents")}
              />
            )}
            {numberField("taxRate", "MwSt. (%)", 0, 50)}
            {form.priceMode !== "free" && (
              <PaymentModeSelect value={form.paymentMode} error={fieldErrors.paymentMode || undefined} onChange={(mode) => set("paymentMode", mode)} />
            )}
            {online && form.confirmationMode === "request" && numberField("payWithinHours", "Zeit zum Bezahlen nach Zusage (Std.)", 1, 336)}
          </div>
          <p className={HINT}>
            {online
              ? `Bis ${Number(form.cancellationHours) === 0 ? "zum Beginn" : Number(form.cancellationHours) === 1 ? "1 Stunde vorher" : `${form.cancellationHours} Stunden vorher`} können Gäste stornieren und bekommen ihr Geld zurück.`
              : "Der Preis wird dem Gast angezeigt. Bezahlt wird vor Ort."}
          </p>
        </section>

        <section className={SECTION}>
          <h3 className={SECTION_TITLE}>Öffnungszeiten</h3>
          <label className={CHECK_ROW}>
            <input
              type="checkbox"
              className="mt-0.5"
              checked={form.useRestaurantHours}
              onChange={(e) => set("useRestaurantHours", e.target.checked)}
            />
            <span>Öffnungszeiten des Restaurants übernehmen</span>
          </label>
          {!form.useRestaurantHours && (
            <div className="space-y-3">
              {loadingHours ? (
                <p className={cn(HINT, "flex items-center gap-2")}>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> Öffnungszeiten werden geladen …
                </p>
              ) : hoursLoadError ? (
                <div role="alert" data-testid="hours-load-error" className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <p className="text-sm text-[var(--color-error)]">{hoursLoadError}</p>
                  <button
                    type="button"
                    onClick={() => setHoursAttempt((n) => n + 1)}
                    className="min-h-9 pointer-coarse:min-h-11 text-sm font-medium text-[var(--color-primary)] hover:underline"
                  >
                    Erneut versuchen
                  </button>
                </div>
              ) : (
                <>
                  {hours.length === 0 && (
                    <p className={HINT}>
                      Noch kein Zeitfenster. Ohne Zeitfenster kann die Aktivität online nicht gebucht werden.
                    </p>
                  )}
                  {hours.map((h, idx) => {
                    const nextDay = endsNextDay(endForStorage(h.startTime, h.endClock));
                    // Offered where it can be meant: the same time twice.
                    const sameTime = h.startTime !== "" && h.startTime === h.endClock;
                    return (
                      <div key={idx} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <div className="order-1 flex-1 min-w-[7rem] sm:flex-none sm:w-36">
                          <Select
                            aria-label={`Wochentag, Zeitfenster ${idx + 1}`}
                            value={String(h.dayOfWeek)}
                            onChange={(e) => setRow(idx, { dayOfWeek: parseInt(e.target.value, 10) })}
                            options={DAY_NAMES.map((d, i) => ({ value: String(i), label: d }))}
                          />
                        </div>
                        <div className="order-3 sm:order-2 basis-full sm:basis-0 sm:flex-1 flex items-center gap-2 min-w-0">
                          <div className="flex-1 min-w-0">
                            <Input
                              type="time"
                              aria-label={`Beginn, Zeitfenster ${idx + 1}`}
                              value={h.startTime}
                              onChange={(e) => setRow(idx, { startTime: e.target.value })}
                            />
                          </div>
                          <span className="text-sm text-[var(--color-on-surface-variant)]">bis</span>
                          <div className="flex-1 min-w-0">
                            <Input
                              type="time"
                              aria-label={`Ende, Zeitfenster ${idx + 1}`}
                              value={h.endClock}
                              onChange={(e) => setRow(idx, { endClock: e.target.value })}
                            />
                          </div>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className={cn(ICON_BUTTON, "order-2 sm:order-3 flex-shrink-0")}
                          aria-label={`Zeitfenster ${idx + 1} entfernen`}
                          title="Zeitfenster entfernen"
                          onClick={() => {
                            setHours((rows) => rows.filter((_, i) => i !== idx));
                            setRowErrors({});
                          }}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                        {sameTime && (
                          <label className={cn(CHECK_ROW, "order-4 basis-full")}>
                            <input
                              type="checkbox"
                              className="mt-0.5"
                              checked={h.allDay === true}
                              onChange={(e) => setRow(idx, { allDay: e.target.checked })}
                            />
                            <span>
                              Rund um die Uhr
                              <span className={cn(HINT, "block")}>
                                24 Stunden ab {h.startTime} Uhr, bis {h.endClock} Uhr am Folgetag. Ohne Haken hätte
                                das Zeitfenster keine Dauer.
                              </span>
                            </span>
                          </label>
                        )}
                        {rowErrors[idx] ? (
                          <p role="alert" className="order-4 basis-full text-xs text-[var(--color-error)]">
                            {rowErrors[idx]}
                          </p>
                        ) : nextDay ? (
                          <p className={cn(HINT, "order-4 basis-full")}>
                            bis {h.endClock} Uhr am Folgetag
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className={TOUCH}
                    onClick={() => {
                      setHours((rows) => [
                        ...rows,
                        {
                          dayOfWeek: rows.length > 0 ? Math.min(6, rows[rows.length - 1].dayOfWeek + 1) : 0,
                          startTime: rows[rows.length - 1]?.startTime ?? "10:00",
                          endClock: rows[rows.length - 1]?.endClock ?? "22:00",
                          ...(rows[rows.length - 1]?.allDay ? { allDay: true } : {}),
                        },
                      ]);
                      setRowErrors({});
                    }}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Zeitfenster hinzufügen
                  </Button>
                  <p className={HINT}>
                    Liegt das Ende vor dem Beginn, gilt es für den Folgetag: 17:00 bis 01:00 heißt bis 1 Uhr nachts.
                  </p>
                </>
              )}
            </div>
          )}
        </section>

        <section className={SECTION}>
          <h3 className={SECTION_TITLE}>Sichtbarkeit</h3>
          <div>
            <label className={CHECK_ROW}>
              <input
                type="checkbox"
                className="mt-0.5"
                checked={form.isActive}
                onChange={(e) => set("isActive", e.target.checked)}
              />
              <span>
                Aktiv
                <span className={cn(HINT, "block")}>
                  Eine inaktive Aktivität kann niemand buchen. Bestehende Buchungen bleiben.
                </span>
              </span>
            </label>
            <label className={CHECK_ROW}>
              <input
                type="checkbox"
                className="mt-0.5"
                checked={form.isOnlineBookable}
                onChange={(e) => set("isOnlineBookable", e.target.checked)}
              />
              <span>
                Online buchbar
                <span className={cn(HINT, "block")}>
                  Ohne Haken steht die Aktivität nicht auf der Buchungsseite. Sie tragen Buchungen dann selbst ein
                  (Reiter „Buchungen“).
                </span>
              </span>
            </label>
          </div>
        </section>
      </form>
    </Modal>
  );
}
