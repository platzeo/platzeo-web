"use client";

import { useId, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Input, Select } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { parseNumberInput, type NumberRule } from "@/lib/number-input";
import { api, ApiError } from "@/lib/api";
import { adminErrorMessage } from "@/lib/admin-errors";
import { fromDateTimeLocalValue, toDateTimeLocalValue } from "@/lib/dates";
import {
  EVENT_CAPACITY_MESSAGE,
  EVENT_IMAGE_MESSAGE,
  EVENT_MAX_CAPACITY,
  EVENT_MAX_PRICE_CENTS,
  EVENT_PRICE_MESSAGE,
  eventDateErrors,
  isEventImageUrl,
} from "@/lib/event-rules";
import { PaymentModeSelect } from "@/components/admin/payment-mode";
import type { PaymentMode } from "@/lib/payments/guarantee";
import { type EventRow, formatDateTime, parsePrice, persons, priceText, slugify } from "../_lib/events";
import { signupDeadlineError } from "@/lib/event-signup-deadline";
import { PictureField } from "@/components/admin/picture-field";

interface TableRow {
  id: string;
  name: string;
}

interface FormState {
  title: string;
  slug: string;
  description: string;
  imageUrl: string;
  /** Values of the date-time fields: restaurant time, "YYYY-MM-DDTHH:MM". */
  startsAt: string;
  endsAt: string;
  published: boolean;
  signupEnabled: boolean;
  signupCapacity: string;
  signupClosesAt: string;
  signupPrice: string;
  paymentMode: PaymentMode;
  refundHours: string;
  blockEnabled: boolean;
  blockWholeHouse: boolean;
  blockedTableIds: string[];
}

function initialState(ev: EventRow | null): FormState {
  return {
    title: ev?.title ?? "",
    slug: ev?.slug ?? "",
    description: ev?.description ?? "",
    imageUrl: ev?.imageUrl ?? "",
    startsAt: toDateTimeLocalValue(ev?.startsAt),
    endsAt: toDateTimeLocalValue(ev?.endsAt),
    published: ev?.published ?? false,
    signupEnabled: ev?.signupEnabled ?? false,
    signupCapacity: ev?.signupCapacity != null ? String(ev.signupCapacity) : "",
    signupClosesAt: toDateTimeLocalValue(ev?.signupClosesAt),
    signupPrice: priceText(ev?.signupPriceCents ?? null),
    paymentMode: ev?.paymentMode ?? "on_site",
    refundHours: String(ev?.refundHours ?? 48),
    blockEnabled: ev?.blockEnabled ?? false,
    blockWholeHouse: ev?.blockWholeHouse ?? false,
    blockedTableIds: ev?.blockedTableIds ?? [],
  };
}

/** "Plätze": a whole number from 1, or empty for no limit. */
const CAPACITY_RULE: NumberRule = { min: 1, max: EVENT_MAX_CAPACITY };

const REFUND_RULE: NumberRule = { min: 0, max: 2160, required: true };

const SECTION_HEADING = "text-sm font-semibold text-[var(--color-on-surface)]";
const FIELD_LABEL =
  "text-sm font-medium text-[var(--color-on-surface-variant)] block mb-1";
const HINT = "text-xs text-[var(--color-on-surface-variant)] mt-1";
const CHECK_ROW = "flex items-start gap-2 text-sm cursor-pointer min-h-11 pointer-fine:min-h-0 py-2 pointer-fine:py-0";

/**
 * Create or edit an event. Mount it with a fresh `key` each time it opens:
 * the fields start from `editing` (or empty) and are not synced afterwards.
 */
export function EventForm({
  editing,
  tables,
  onClose,
  onSaved,
}: {
  editing: EventRow | null;
  tables: TableRow[];
  onClose: () => void;
  onSaved: (saved: EventRow & { guestsNotified?: number }) => void;
}) {
  const formId = useId();
  const initial = useMemo(() => initialState(editing), [editing]);
  const [form, setForm] = useState<FormState>(initial);
  // While the address still follows the title it may be replaced by a free
  // one; once somebody typed it, it is theirs.
  const [slugTouched, setSlugTouched] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // "Now" for the hints: read once when the form opens.
  const [now] = useState(() => Date.now());

  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => {
      if (!e[key]) return e;
      const rest = { ...e };
      delete rest[key];
      return rest;
    });
  };

  const startsAt = fromDateTimeLocalValue(form.startsAt);
  const endsAt = fromDateTimeLocalValue(form.endsAt);
  const closesAt = fromDateTimeLocalValue(form.signupClosesAt);
  const capacityParse = parseNumberInput(form.signupCapacity, CAPACITY_RULE);
  const capacity = capacityParse.ok ? capacityParse.value : null;
  const signedUp = editing?.signupPersons ?? 0;
  const online = form.paymentMode === "online";
  // The day it falls on, so nobody has to count hours back.
  const refundUntil =
    startsAt && /^\d+$/.test(form.refundHours.trim()) ? formatDateTime(new Date(startsAt.getTime() - Number(form.refundHours) * 3_600_000).toISOString()) : null;

  const movesGuests =
    !!editing && (editing.signupCount ?? 0) > 0 && !!startsAt && startsAt.getTime() !== Date.parse(editing.startsAt) && Date.parse(editing.endsAt) > now;

  // Hints: things worth a second look that staff may still want.
  const startHint =
    startsAt && startsAt.getTime() < now
      ? endsAt && endsAt.getTime() < now
        ? "Diese Veranstaltung liegt in der Vergangenheit."
        : "Der Beginn liegt in der Vergangenheit."
      : null;
  const closesHint =
    form.signupEnabled && closesAt && closesAt.getTime() < now && endsAt && endsAt.getTime() > now
      ? "Der Anmeldeschluss ist schon vorbei: Gäste können sich nicht mehr anmelden."
      : null;
  const capacityHint =
    form.signupEnabled && capacity != null && Number.isFinite(capacity) && signedUp > capacity
      ? `Es sind schon ${persons(signedUp)} angemeldet. Mit ${capacity} ${capacity === 1 ? "Platz" : "Plätzen"} ist die Veranstaltung überbucht.`
      : null;

  function validate(): Record<string, string> {
    const found: Record<string, string> = {};
    if (!form.title.trim()) found.title = "Bitte geben Sie einen Titel ein.";
    if (!(form.slug.trim() || slugify(form.title))) found.slug = "Bitte geben Sie eine Adresse ein.";
    if (!startsAt) found.startsAt = "Bitte geben Sie Datum und Uhrzeit des Beginns ein.";
    if (!endsAt) found.endsAt = "Bitte geben Sie Datum und Uhrzeit des Endes ein.";
    if (form.imageUrl.trim() && !isEventImageUrl(form.imageUrl)) found.imageUrl = EVENT_IMAGE_MESSAGE;
    if (form.signupEnabled) {
      if (!capacityParse.ok) {
        found.signupCapacity = capacityParse.problem === "max" ? EVENT_CAPACITY_MESSAGE : capacityParse.message;
      }
      if (form.signupClosesAt && !closesAt) found.signupClosesAt = "Bitte ein gültiges Datum mit Uhrzeit eingeben.";
      const price = parsePrice(form.signupPrice);
      if (Number.isNaN(price)) {
        found.signupPriceCents = "Bitte einen Betrag eingeben, zum Beispiel 49,90.";
      } else if (price != null && price > EVENT_MAX_PRICE_CENTS) {
        found.signupPriceCents = EVENT_PRICE_MESSAGE;
      } else if (online && (price ?? 0) < 100) {
        found.signupPriceCents = "Wer beim Buchen zahlt, zahlt mindestens 1 €.";
      }
      const refund = parseNumberInput(form.refundHours, REFUND_RULE);
      if (online && !refund.ok) found.refundHours = refund.message;
    }
    if (startsAt && endsAt) {
      Object.assign(
        found,
        eventDateErrors({ startsAt, endsAt, signupClosesAt: form.signupEnabled ? closesAt : null }),
      );
      const lateDeadline = form.signupEnabled ? signupDeadlineError(startsAt, closesAt) : null;
      if (lateDeadline && !found.signupClosesAt) found.signupClosesAt = lateDeadline;
    }
    if (form.blockEnabled && !form.blockWholeHouse && form.blockedTableIds.length === 0) {
      found.blockedTableIds = "Bitte wählen Sie mindestens einen Tisch aus.";
    }
    return found;
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setFormError("Bitte prüfen Sie die markierten Felder.");
      return;
    }
    setFormError(null);
    setSaving(true);
    const slug = form.slug.trim() || slugify(form.title);
    const payload = {
      title: form.title.trim(),
      slug,
      description: form.description,
      imageUrl: form.imageUrl.trim() || null,
      startsAt: startsAt!.toISOString(),
      endsAt: endsAt!.toISOString(),
      published: form.published,
      signupEnabled: form.signupEnabled,
      signupCapacity: form.signupEnabled ? capacity : null,
      signupClosesAt: form.signupEnabled && closesAt ? closesAt.toISOString() : null,
      signupPriceCents: form.signupEnabled ? parsePrice(form.signupPrice) : null,
      paymentMode: form.signupEnabled ? form.paymentMode : "on_site",
      ...(form.signupEnabled && online ? { refundHours: Number(form.refundHours) } : {}),
      blockEnabled: form.blockEnabled,
      blockWholeHouse: form.blockEnabled ? form.blockWholeHouse : false,
      blockedTableIds: form.blockEnabled && !form.blockWholeHouse ? form.blockedTableIds : [],
    };
    try {
      const saved = editing
        ? await api.admin.updateEvent(editing.id, payload)
        : await api.admin.createEvent(payload);
      onSaved(saved);
    } catch (err) {
      const fields = err instanceof ApiError ? { ...(err.fieldErrors ?? {}) } : {};
      const suggestion =
        err instanceof ApiError && err.code === "SLUG_TAKEN" && typeof err.body.suggestion === "string"
          ? err.body.suggestion
          : null;
      if (suggestion && !editing && !slugTouched) {
        // The address came from the title: offer a free one instead of
        // leaving the owner to invent one.
        setForm((f) => ({ ...f, slug: suggestion }));
        fields.slug = `„${slug}“ ist schon vergeben. Wir haben „${suggestion}“ eingetragen: Bitte speichern Sie noch einmal.`;
      } else if (suggestion && fields.slug) {
        fields.slug = `${fields.slug} Frei wäre zum Beispiel „${suggestion}“.`;
      }
      setErrors(fields);
      setFormError(
        Object.keys(fields).length > 0
          ? "Bitte prüfen Sie die markierten Felder."
          : adminErrorMessage(err),
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={editing ? "Veranstaltung bearbeiten" : "Neue Veranstaltung"}
      className="max-w-2xl"
      dirty={dirty}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {formError && (
            <p
              role="alert"
              className="basis-full sm:basis-0 sm:flex-1 min-w-0 text-xs leading-4 text-[var(--color-error)]"
            >
              {formError}
            </p>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onClose}
            disabled={saving}
            className="pointer-coarse:h-11"
          >
            Abbrechen
          </Button>
          <Button type="submit" form={formId} size="sm" disabled={saving} className="pointer-coarse:h-11">
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            Speichern
          </Button>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSave} noValidate className="space-y-4">
        <Input
          id="ev-title"
          label="Titel"
          value={form.title}
          error={errors.title}
          onChange={(e) => {
            const title = e.target.value;
            set("title", title);
            if (!editing && !slugTouched) set("slug", slugify(title));
          }}
          maxLength={200}
        />
        <div>
          <Input
            id="ev-slug"
            label="Adresse (Kurzname)"
            value={form.slug}
            error={errors.slug}
            onChange={(e) => {
              setSlugTouched(true);
              set("slug", e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-"));
            }}
            onBlur={() => set("slug", slugify(form.slug))}
            placeholder="z. B. weinverkostung-mai"
            maxLength={120}
            autoCapitalize="none"
            spellCheck={false}
          />
          {!errors.slug && (
            <p className={HINT}>
              Der Kurzname der Veranstaltung für Links. Er wird aus dem Titel gebildet und darf nur
              einmal vorkommen.
            </p>
          )}
        </div>
        <div>
          <label htmlFor="ev-description" className={FIELD_LABEL}>
            Beschreibung
          </label>
          <textarea
            id="ev-description"
            className="w-full text-sm pointer-coarse:text-base bg-transparent border border-[var(--color-outline-variant)] rounded-md p-3 text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary)]"
            rows={4}
            maxLength={5000}
            value={form.description}
            onChange={(e) => set("description", e.target.value)}
          />
          {errors.description && (
            <p className="text-xs text-[var(--color-error)] mt-0.5">{errors.description}</p>
          )}
        </div>
        <PictureField
          label="Bild (optional)"
          value={form.imageUrl || null}
          error={errors.imageUrl}
          endpoint="/api/admin/events/image"
          onChange={(url) => set("imageUrl", url ?? "")}
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="min-w-0">
            <Input
              id="ev-starts"
              type="datetime-local"
              label="Beginn"
              value={form.startsAt}
              error={errors.startsAt}
              onChange={(e) => set("startsAt", e.target.value)}
            />
            {!errors.startsAt && movesGuests && <p className={HINT}>Alle Angemeldeten bekommen eine E-Mail mit dem neuen Termin.</p>}
            {!errors.startsAt && startHint && <p className={HINT}>{startHint}</p>}
          </div>
          <div className="min-w-0">
            <Input
              id="ev-ends"
              type="datetime-local"
              label="Ende"
              value={form.endsAt}
              error={errors.endsAt}
              onChange={(e) => set("endsAt", e.target.value)}
            />
          </div>
        </div>

        <label className={CHECK_ROW}>
          <input
            type="checkbox"
            className="mt-0.5"
            checked={form.published}
            onChange={(e) => set("published", e.target.checked)}
          />
          <span className="text-[var(--color-on-surface)]">Auf der Buchungsseite veröffentlichen</span>
        </label>

        <section aria-labelledby="ev-signup-heading" className="pt-3 space-y-2">
          <h3 id="ev-signup-heading" className={SECTION_HEADING}>
            Anmeldung
          </h3>
          <label className={CHECK_ROW}>
            <input
              type="checkbox"
              className="mt-0.5"
              checked={form.signupEnabled}
              onChange={(e) => set("signupEnabled", e.target.checked)}
            />
            <span>Gäste können sich für diese Veranstaltung anmelden</span>
          </label>
          {form.signupEnabled && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
              <div className="min-w-0">
                <NumberInput
                  id="ev-capacity"
                  label="Plätze"
                  {...CAPACITY_RULE}
                  text={form.signupCapacity}
                  error={errors.signupCapacity}
                  placeholder="unbegrenzt"
                  onText={(text) => set("signupCapacity", text)}
                />
                {!errors.signupCapacity && capacityHint && <p className={HINT}>{capacityHint}</p>}
              </div>
              <div className="min-w-0">
                <Input
                  id="ev-closes"
                  type="datetime-local"
                  label="Anmeldeschluss"
                  value={form.signupClosesAt}
                  error={errors.signupClosesAt}
                  onChange={(e) => set("signupClosesAt", e.target.value)}
                />
                {!errors.signupClosesAt && (
                  <p className={HINT}>{closesHint ?? "Ohne Angabe: bis zum Beginn."}</p>
                )}
              </div>
              <div className="min-w-0">
                <Input
                  id="ev-price"
                  type="text"
                  inputMode="decimal"
                  label="Preis pro Person (€)"
                  value={form.signupPrice}
                  error={errors.signupPriceCents}
                  placeholder="kostenlos"
                  onChange={(e) => set("signupPrice", e.target.value)}
                />
              </div>
              {form.signupPrice.trim() !== "" && (
                <PaymentModeSelect id="ev-payment" value={form.paymentMode} error={errors.paymentMode} onChange={(mode) => set("paymentMode", mode)} />
              )}
              {online && (
                <div className="min-w-0">
                  <NumberInput
                    id="ev-refund"
                    label="Geld zurück bis (Std. vorher)"
                    {...REFUND_RULE}
                    text={form.refundHours}
                    error={errors.refundHours}
                    onText={(text) => set("refundHours", text)}
                  />
                  {!errors.refundHours && refundUntil && <p className={HINT}>{refundUntil} Uhr</p>}
                </div>
              )}
            </div>
          )}
        </section>

        <section aria-labelledby="ev-block-heading" className="pt-3 space-y-2">
          <h3 id="ev-block-heading" className={SECTION_HEADING}>
            Tische sperren
          </h3>
          <label className={CHECK_ROW}>
            <input
              type="checkbox"
              className="mt-0.5"
              checked={form.blockEnabled}
              onChange={(e) => set("blockEnabled", e.target.checked)}
            />
            <span>Online-Reservierungen während der Veranstaltung einschränken</span>
          </label>
          {form.blockEnabled && (
            <>
              <Select
                id="ev-block-scope"
                label="Umfang"
                className="h-11 pointer-fine:h-9"
                value={form.blockWholeHouse ? "whole" : "tables"}
                onChange={(e) => {
                  const whole = e.target.value === "whole";
                  setForm((f) => ({
                    ...f,
                    blockWholeHouse: whole,
                    blockedTableIds: whole ? [] : f.blockedTableIds,
                  }));
                }}
                options={[
                  { value: "whole", label: "Ganzes Haus sperren" },
                  { value: "tables", label: "Nur ausgewählte Tische sperren" },
                ]}
              />
              {!form.blockWholeHouse && (
                <div>
                  <p className="text-xs text-[var(--color-on-surface-variant)] mb-2">
                    Für diese Tische sind während der Veranstaltung keine Online-Reservierungen möglich:
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-2 max-h-48 overflow-y-auto">
                    {tables.map((t) => {
                      const checked = form.blockedTableIds.includes(t.id);
                      return (
                        <label
                          key={t.id}
                          className="flex items-center gap-2 text-sm cursor-pointer px-2 min-h-11 pointer-fine:min-h-8 rounded hover:bg-[var(--color-surface-container-low)]"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              set(
                                "blockedTableIds",
                                e.target.checked
                                  ? [...form.blockedTableIds, t.id]
                                  : form.blockedTableIds.filter((id) => id !== t.id),
                              )
                            }
                          />
                          <span className="min-w-0 break-words">{t.name}</span>
                        </label>
                      );
                    })}
                  </div>
                  {errors.blockedTableIds && (
                    <p className="text-xs text-[var(--color-error)] mt-1">{errors.blockedTableIds}</p>
                  )}
                </div>
              )}
              <p className={HINT}>
                Die Sperre gilt, sobald sie gespeichert ist – auch wenn die Veranstaltung nicht
                veröffentlicht ist, zum Beispiel bei einer geschlossenen Gesellschaft.
              </p>
            </>
          )}
        </section>
      </form>
    </Modal>
  );
}
