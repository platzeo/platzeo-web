"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { api, ApiError } from "@/lib/api";
import { adminErrorMessage } from "@/lib/admin-errors";
import { todayStr } from "@/lib/dates";
import { computeResourcePriceCents, formatPriceCents } from "@/lib/resource-pricing";
import { CHECK_ROW, TOUCH, type ResourceRow } from "../_lib/shared";

interface FormState {
  resourceId: string;
  date: string;
  time: string;
  durationMinutes: number;
  partySize: number;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  notes: string;
  notifyGuest: boolean;
}

function durationLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} Min.`;
  return m === 0 ? `${h} Std.` : `${h} Std. ${m} Min.`;
}

/** Durations the activity offers: from the shortest to the longest, in steps of its grid. */
function durationsOf(resource: ResourceRow | undefined): number[] {
  if (!resource) return [60];
  const step = Math.max(15, resource.slotIntervalMinutes || 30);
  const out: number[] = [];
  for (let d = resource.minDurationMinutes; d <= resource.maxDurationMinutes; d += step) out.push(d);
  if (out[out.length - 1] !== resource.maxDurationMinutes) out.push(resource.maxDurationMinutes);
  return out;
}

export interface BookingSaved {
  guestNotified: boolean;
  warnings: { code: string; message: string }[];
}

/**
 * Staff enter a booking taken by phone or at the counter. Also the way to
 * book an activity that is not offered online. Date and time are sent as the
 * restaurant's wall clock; the browser's time zone plays no part.
 */
export function BookingForm({
  open,
  resources,
  presetResourceId,
  onClose,
  onSaved,
}: {
  open: boolean;
  resources: ResourceRow[];
  presetResourceId?: string | null;
  onClose: () => void;
  onSaved: (result: BookingSaved) => void;
}) {
  const formId = useId();
  const bookable = useMemo(() => resources.filter((r) => r.isActive), [resources]);
  const [form, setForm] = useState<FormState | null>(null);
  const [initial, setInitial] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  /** The server said that no unit is free; the next save may insist. */
  const [full, setFull] = useState(false);

  useEffect(() => {
    if (!open) return;
    const first = bookable.find((r) => r.id === presetResourceId) ?? bookable[0];
    const start: FormState = {
      resourceId: first?.id ?? "",
      date: todayStr(),
      time: "18:00",
      durationMinutes: first?.minDurationMinutes ?? 60,
      partySize: Math.min(2, first?.maxPartySize ?? 2),
      firstName: "",
      lastName: "",
      email: "",
      phone: "",
      notes: "",
      notifyGuest: true,
    };
    setForm(start);
    setInitial(JSON.stringify(start));
    setError(null);
    setFieldErrors({});
    setFull(false);
    // Opening is what fills the form; the lists only feed it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const resource = bookable.find((r) => r.id === form?.resourceId);
  const durations = useMemo(() => durationsOf(resource), [resource]);
  const dirty = !!form && JSON.stringify(form) !== initial;

  if (!form) return null;

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((f) => (f ? { ...f, [key]: value } : f));
    setFieldErrors((e) => (e[key] ? { ...e, [key]: "" } : e));
    setFull(false);
  };

  const price = resource
    ? computeResourcePriceCents({
        priceMode: resource.priceMode,
        priceCents: resource.priceCents,
        durationMinutes: form.durationMinutes,
        partySize: form.partySize,
      })
    : 0;
  const hasEmail = form.email.trim().length > 0;

  async function save(force: boolean) {
    if (!form || saving) return;
    setError(null);
    setFieldErrors({});
    const missing: Record<string, string> = {};
    if (!form.resourceId) missing.resourceId = "Bitte eine Aktivität wählen.";
    if (!form.date) missing.date = "Bitte ein Datum angeben.";
    if (!form.time) missing.time = "Bitte eine Uhrzeit angeben.";
    if (!form.firstName.trim()) missing.firstName = "Vorname ist erforderlich";
    if (!form.lastName.trim()) missing.lastName = "Nachname ist erforderlich";
    if (Object.keys(missing).length > 0) {
      setFieldErrors(missing);
      return;
    }
    setSaving(true);
    try {
      const saved = await api.admin.createResourceBooking({
        resourceId: form.resourceId,
        startsAt: `${form.date}T${form.time.slice(0, 5)}`,
        durationMinutes: form.durationMinutes,
        partySize: form.partySize,
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        email: form.email.trim(),
        phone: form.phone.trim(),
        notes: form.notes.trim() || null,
        notifyGuest: hasEmail && form.notifyGuest,
        ...(force ? { force: true } : {}),
      });
      onSaved({ guestNotified: saved.guestNotified === true, warnings: saved.warnings ?? [] });
    } catch (err) {
      if (err instanceof ApiError && err.code === "RESOURCE_FULL") {
        setFull(true);
      } else {
        if (err instanceof ApiError && err.fieldErrors) {
          const { startsAt, endsAt, ...rest } = err.fieldErrors;
          setFieldErrors({
            ...rest,
            ...(startsAt ? { date: startsAt } : {}),
            ...(endsAt ? { durationMinutes: endsAt } : {}),
          });
        }
        setError(adminErrorMessage(err, "Die Buchung konnte nicht eingetragen werden."));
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
      title="Buchung eintragen"
      className="max-w-xl"
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose} disabled={saving} className={TOUCH}>
            Abbrechen
          </Button>
          {!full && (
            <Button
              type="submit"
              form={formId}
              variant="primary"
              disabled={saving || bookable.length === 0}
              className={TOUCH}
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              Eintragen
            </Button>
          )}
        </div>
      }
    >
      {bookable.length === 0 ? (
        <p className="text-sm text-[var(--color-on-surface-variant)]">
          Es gibt keine aktive Aktivität. Legen Sie zuerst eine an oder aktivieren Sie eine.
        </p>
      ) : (
        <form
          id={formId}
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save(false);
          }}
          className="space-y-4"
        >
          <Select
            id={`${formId}-activity`}
              label="Aktivität"
            value={form.resourceId}
            error={fieldErrors.resourceId || undefined}
            onChange={(e) => {
              const next = bookable.find((r) => r.id === e.target.value);
              setForm((f) =>
                f
                  ? {
                      ...f,
                      resourceId: e.target.value,
                      durationMinutes: next?.minDurationMinutes ?? f.durationMinutes,
                      partySize: Math.min(f.partySize, next?.maxPartySize ?? f.partySize),
                    }
                  : f,
              );
              setFull(false);
            }}
            options={bookable.map((r) => ({
              value: r.id,
              label: r.isOnlineBookable ? r.name : `${r.name} (nur intern)`,
            }))}
          />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-4">
            <div className="col-span-2 sm:col-span-1 min-w-0">
              <Input
                type="date"
                id={`${formId}-date`}
              label="Datum"
                required
                value={form.date}
                error={fieldErrors.date || undefined}
                onChange={(e) => set("date", e.target.value)}
              />
            </div>
            <Input
              type="time"
              id={`${formId}-time`}
              label="Beginn"
              required
              value={form.time}
              error={fieldErrors.time || undefined}
              onChange={(e) => set("time", e.target.value)}
            />
            <Select
              id={`${formId}-duration`}
              label="Dauer"
              value={String(form.durationMinutes)}
              error={fieldErrors.durationMinutes || undefined}
              onChange={(e) => set("durationMinutes", parseInt(e.target.value, 10))}
              options={durations.map((d) => ({ value: String(d), label: durationLabel(d) }))}
            />
            <Input
              type="number"
              inputMode="numeric"
              id={`${formId}-party`}
              label="Personen"
              min={1}
              max={resource?.maxPartySize}
              value={form.partySize}
              error={fieldErrors.partySize || undefined}
              onChange={(e) => set("partySize", Math.max(1, parseInt(e.target.value, 10) || 1))}
            />
          </div>
          {resource && (
            <p className="text-xs text-[var(--color-on-surface-variant)]">
              Höchstens {resource.maxPartySize} Personen
              {price > 0 ? ` · Preis ${formatPriceCents(price)}` : ""}
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-4">
            <Input
              id={`${formId}-first`}
              label="Vorname"
              required
              maxLength={100}
              autoComplete="off"
              value={form.firstName}
              error={fieldErrors.firstName || undefined}
              onChange={(e) => set("firstName", e.target.value)}
            />
            <Input
              id={`${formId}-last`}
              label="Nachname"
              required
              maxLength={100}
              autoComplete="off"
              value={form.lastName}
              error={fieldErrors.lastName || undefined}
              onChange={(e) => set("lastName", e.target.value)}
            />
            <Input
              type="email"
              id={`${formId}-email`}
              label="E-Mail (optional)"
              autoComplete="off"
              value={form.email}
              error={fieldErrors.email || undefined}
              onChange={(e) => set("email", e.target.value)}
            />
            <Input
              type="tel"
              id={`${formId}-phone`}
              label="Telefon (optional)"
              autoComplete="off"
              value={form.phone}
              error={fieldErrors.phone || undefined}
              onChange={(e) => set("phone", e.target.value)}
            />
          </div>
          <Input
            id={`${formId}-notes`}
              label="Notiz (optional)"
            maxLength={1000}
            value={form.notes}
            error={fieldErrors.notes || undefined}
            onChange={(e) => set("notes", e.target.value)}
          />
          {hasEmail && (
            <label className={CHECK_ROW}>
              <input
                type="checkbox"
                className="mt-0.5"
                checked={form.notifyGuest}
                onChange={(e) => set("notifyGuest", e.target.checked)}
              />
              <span>Bestätigung per E-Mail an den Gast senden</span>
            </label>
          )}

          {full && (
            <div
              role="alert"
              className="rounded-md bg-[var(--color-error-container)] text-[var(--color-on-error-container)] p-3 text-sm space-y-3"
            >
              <p>
                In dieser Zeit ist {resource?.name ?? "die Aktivität"} schon ausgebucht. Wenn Sie die Buchung trotzdem
                eintragen, ist die Aktivität überbucht.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="secondary" className={TOUCH} onClick={() => setFull(false)}>
                  Zeit ändern
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className={TOUCH}
                  disabled={saving}
                  onClick={() => void save(true)}
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  Trotzdem eintragen
                </Button>
              </div>
            </div>
          )}
          {error && (
            <div
              role="alert"
              className="rounded-md bg-[var(--color-error-container)] text-[var(--color-on-error-container)] p-3 text-sm"
            >
              {error}
            </div>
          )}
        </form>
      )}
    </Modal>
  );
}
