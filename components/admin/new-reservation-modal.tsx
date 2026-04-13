"use client";

import { useState, useEffect } from "react";
import { Modal } from "@/components/ui/modal";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useAdminStore } from "@/lib/store";
import { generateTimeSlots, localDateStr } from "@/lib/utils";
import type { ReservationStatus } from "@/lib/types";
import { adminReservationSchema, zodFieldErrors } from "@/lib/validations";

const SOURCE_OPTIONS = [
  { value: "phone",  label: "Telefon" },
  { value: "walkin", label: "Walk-in" },
  { value: "online", label: "Online" },
];

const OCCASIONS = [
  { value: "",           label: "Kein besonderer Anlass" },
  { value: "Geburtstag", label: "Geburtstag" },
  { value: "Jubiläum",   label: "Jubiläum" },
  { value: "Business",   label: "Geschäftsessen" },
  { value: "Hochzeit",   label: "Hochzeit" },
  { value: "Sonstiges",  label: "Sonstiges" },
];

const STATUS_OPTIONS = [
  { value: "confirmed", label: "Bestätigt" },
  { value: "pending",   label: "Anfrage (unbestätigt)" },
  { value: "seated",    label: "Sofort platziert" },
];

function emptyForm(today: string) {
  return {
    date: today,
    time: "18:00",
    partySize: 2,
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    tableId: "",
    source: "phone" as const,
    occasion: "",
    notes: "",
    status: "confirmed" as ReservationStatus,
  };
}

export function NewReservationModal() {
  const { modal, closeModal, addReservation, tables, restaurant } = useAdminStore();
  const open = modal.type === "new-reservation";

  const today = localDateStr();
  const slotInterval = restaurant?.slotIntervalMinutes ?? 30;
  const maxPartySize = restaurant?.maxPartySize ?? 8;
  const timeSlots = generateTimeSlots("10:00", "23:30", slotInterval);

  const [form, setForm] = useState(() => emptyForm(today));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Reset form each time the modal opens
  useEffect(() => {
    if (open) {
      setForm(emptyForm(today));
      setErrors({});
      setSubmitError(null);
    }
  }, [open, today]);

  function set<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: "" }));
  }

  // Tables that can seat the current party size
  const availableTables = tables.filter(
    (t) => t.status === "free" && t.maxCapacity >= form.partySize
  );

  function validateField(field: string) {
    const result = adminReservationSchema.safeParse(form);
    if (result.success) {
      setErrors((e) => { const n = { ...e }; delete n[field]; return n; });
    } else {
      const fieldError = result.error.issues.find((i) => i.path[0] === field);
      if (fieldError) {
        setErrors((e) => ({ ...e, [field]: fieldError.message }));
      } else {
        setErrors((e) => { const n = { ...e }; delete n[field]; return n; });
      }
    }
  }

  function validate(): boolean {
    const result = adminReservationSchema.safeParse(form);
    if (result.success) {
      setErrors({});
      return true;
    }
    setErrors(zodFieldErrors(result.error));
    return false;
  }

  async function handleSubmit() {
    if (!validate()) return;
    setSubmitError(null);
    try {
      await addReservation({
        ...form,
        tableId:  form.tableId  || undefined,
        occasion: form.occasion || undefined,
        notes:    form.notes    || undefined,
      });
    } catch (err: any) {
      setSubmitError(err.message || "Fehler beim Anlegen der Reservierung");
    }
  }

  return (
    <Modal open={open} onClose={closeModal} title="Neue Reservierung anlegen">
      <div className="space-y-5">
        {/* Date & Time */}
        <div className="grid grid-cols-2 gap-4">
          <Input
            label="Datum *"
            type="date"
            value={form.date}
            min={today}
            onChange={(e) => set("date", e.target.value)}
            error={errors.date}
          />
          <Select
            label="Uhrzeit *"
            value={form.time}
            onChange={(e) => set("time", e.target.value)}
            options={timeSlots.map((s) => ({ value: s, label: s }))}
            error={errors.time}
          />
        </div>

        {/* Party size stepper */}
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-2">
            Personenanzahl
          </p>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => set("partySize", Math.max(1, form.partySize - 1))}
              className="w-9 h-9 rounded-md bg-[var(--color-surface-container)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)] transition-colors text-lg font-medium leading-none flex items-center justify-center"
            >
              −
            </button>
            <span className="w-8 text-center font-display font-semibold text-lg text-[var(--color-on-surface)]">
              {form.partySize}
            </span>
            <button
              type="button"
              onClick={() => set("partySize", Math.min(maxPartySize, form.partySize + 1))}
              className="w-9 h-9 rounded-md bg-[var(--color-surface-container)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)] transition-colors text-lg font-medium leading-none flex items-center justify-center"
            >
              +
            </button>
          </div>
        </div>

        {/* Guest info */}
        <div className="grid grid-cols-2 gap-4">
          <Input
            label="Vorname *"
            value={form.firstName}
            onChange={(e) => set("firstName", e.target.value)}
            onBlur={() => validateField("firstName")}
            placeholder="Maria"
            error={errors.firstName}
          />
          <Input
            label="Nachname *"
            value={form.lastName}
            onChange={(e) => set("lastName", e.target.value)}
            onBlur={() => validateField("lastName")}
            placeholder="Müller"
            error={errors.lastName}
          />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Input
            label="E-Mail *"
            type="email"
            value={form.email}
            onChange={(e) => set("email", e.target.value)}
            onBlur={() => validateField("email")}
            placeholder="maria@example.de"
            error={errors.email}
          />
          <Input
            label="Telefon *"
            type="tel"
            value={form.phone}
            onChange={(e) => set("phone", e.target.value)}
            onBlur={() => validateField("phone")}
            placeholder="+49 151 …"
            error={errors.phone}
          />
        </div>

        {/* Table + source */}
        <div className="grid grid-cols-2 gap-4">
          <Select
            label="Tisch (optional)"
            value={form.tableId}
            onChange={(e) => set("tableId", e.target.value)}
            options={[
              { value: "", label: availableTables.length ? "Automatisch" : "Kein freier Tisch" },
              ...availableTables.map((t) => ({
                value: t.id,
                label: `${t.name} · ${t.area} (max ${t.maxCapacity}P)`,
              })),
            ]}
          />
          <Select
            label="Buchungskanal"
            value={form.source}
            onChange={(e) => set("source", e.target.value as typeof form.source)}
            options={SOURCE_OPTIONS}
          />
        </div>

        {/* Status & occasion */}
        <div className="grid grid-cols-2 gap-4">
          <Select
            label="Status"
            value={form.status}
            onChange={(e) => set("status", e.target.value as ReservationStatus)}
            options={STATUS_OPTIONS}
          />
          <Select
            label="Anlass (optional)"
            value={form.occasion}
            onChange={(e) => set("occasion", e.target.value)}
            options={OCCASIONS}
          />
        </div>

        {/* Notes */}
        <div className="flex flex-col gap-1">
          <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
            Notizen (optional)
          </label>
          <textarea
            value={form.notes}
            onChange={(e) => set("notes", e.target.value)}
            placeholder="Allergien, besondere Wünsche…"
            rows={2}
            className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] resize-none"
          />
        </div>

        {/* Submit error */}
        {submitError && (
          <p className="text-xs text-[var(--color-error)] bg-[var(--color-error-container)] rounded-md px-3 py-2">
            {submitError}
          </p>
        )}

        {/* Actions */}
        <div className="flex gap-3 pt-2 border-t border-[var(--color-surface-container)]">
          <Button variant="secondary" onClick={closeModal} className="flex-1">
            Abbrechen
          </Button>
          <Button onClick={handleSubmit} className="flex-1">
            Reservierung anlegen
          </Button>
        </div>
      </div>
    </Modal>
  );
}
