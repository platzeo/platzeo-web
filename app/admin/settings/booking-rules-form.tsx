"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { parseNumberInput } from "@/lib/number-input";
import { More } from "@/components/ui/more";
import { Modal } from "@/components/ui/modal";
import { api, ApiError } from "@/lib/api";
import type { AdminRestaurant } from "@/lib/api-types";
import { BOOKING_RULE_BOUNDS, type BookingRuleKey } from "@/lib/booking-fields";
import { restaurantUpdateSchema, zodFieldErrors } from "@/lib/validations";
import { useAsyncAction } from "@/components/admin/use-async-action";
import { useAccess } from "@/components/access-provider";
import { useUnsavedChanges } from "@/lib/use-unsaved-changes";
import { euroText, parseEuro } from "@/lib/payments/euro-input";
import { PaymentAccount } from "./payment-account";
import { ReadOnlyNote, SaveRow, readableError } from "./save-helpers";
import { Switch } from "@/components/ui/switch";

interface RulesRestaurant {
  minAdvanceHours: number;
  maxAdvanceDays: number;
  slotIntervalMinutes: number;
  bufferMinutes: number;
  defaultTurnoverMinutes: number;
  minPartySize: number;
  maxPartySize: number;
  sameDayCutoff?: string | null;
  tableWarningMinutes?: number | null;
  confirmationMode: "instant" | "request";
  requireEmailVerification: boolean;
  requestModeAbovePartySize: number | null;
  noShowWarnAfter: number;
  noShowAsksFirst: boolean;
  autoNoShowMinutes: number | null;
  turnoverByPartySize?: Record<string, number> | null;
  guestChangeHours: number;
  waitlistEnabled: boolean;
  waitlistOfferMinutes: number;
  areaChoiceEnabled: boolean;
  groupRequestsEnabled: boolean;
  /** Whether guests can pay here at all, and to an account that works. */
  guestPayments: "off" | "none" | "unusable" | "ready";
  guaranteeMode: GuaranteeMode;
  guaranteeCentsPerPerson: number;
  guaranteeFromPartySize: number;
  guaranteeDeadlineHours: number;
  guaranteePayHours: number;
}

type GuaranteeMode = "off" | "card" | "deposit";

// The number fields, in the order of the form.
const NUMBER_FIELDS: { key: BookingRuleKey; label: string }[] = [
  { key: "minAdvanceHours", label: "Spätestens buchbar (Std. vorher)" },
  { key: "maxAdvanceDays", label: "Im Voraus buchbar (Tage)" },
  { key: "slotIntervalMinutes", label: "Abstand der Uhrzeiten (Min.)" },
  { key: "bufferMinutes", label: "Pause danach am Tisch (Min.)" },
  { key: "defaultTurnoverMinutes", label: "Aufenthaltsdauer (Min.)" },
  { key: "minPartySize", label: "Online ab … Personen" },
  { key: "maxPartySize", label: "Online bis … Personen" },
  { key: "tableWarningMinutes", label: "Tisch-Warnung (Min.)" },
  { key: "guestChangeHours", label: "Änderbar bis (Std. vorher)" },
  { key: "waitlistOfferMinutes", label: "Zeit zum Annehmen (Min.)" },
  { key: "noShowWarnAfter", label: "Warnen ab … No-Shows" },
  { key: "autoNoShowMinutes", label: "Minuten nach der gebuchten Zeit" },
];
/** Shown and sent while no-show protection is on. */
const GUARANTEE_FIELDS: typeof NUMBER_FIELDS = [
  { key: "guaranteeFromPartySize", label: "Ab … Personen" },
  { key: "guaranteeDeadlineHours", label: "Kostenlos stornierbar bis … Std. vorher" },
  { key: "guaranteePayHours", label: "Frist nach Ihrer Zusage (Std.)" },
];

/** Fields that do not stand behind "Mehr". */
const ALWAYS_SHOWN = ["maxPartySize", "defaultTurnoverMinutes", "minAdvanceHours", "maxAdvanceDays", "waitlistOfferMinutes"];

type StayRow = { key: number; size: string; minutes: string };

interface FormState {
  numbers: Record<BookingRuleKey, string>;
  confirmationMode: "instant" | "request";
  /** "17:00": nobody books online for the same day from then on; "" for no such time. */
  sameDayCutoff: string;
  requireEmailVerification: boolean;
  noShowAsksFirst: boolean;
  autoNoShow: boolean;
  /** Requests instead of instant confirmation for large parties. */
  requestLarge: boolean;
  /** Parties above this size are requests ("" while typing). */
  requestAbove: string;
  waitlistEnabled: boolean;
  areaChoiceEnabled: boolean;
  groupRequestsEnabled: boolean;
  /** Null: guests cannot pay on this server. */
  guaranteeMode: GuaranteeMode | null;
  /** Euros per person, "12,50". */
  guaranteeAmount: string;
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
      minPartySize: String(r.minPartySize),
      maxPartySize: String(r.maxPartySize),
      tableWarningMinutes: String(r.tableWarningMinutes ?? 30),
      guestChangeHours: String(r.guestChangeHours),
      waitlistOfferMinutes: String(r.waitlistOfferMinutes),
      noShowWarnAfter: String(r.noShowWarnAfter),
      autoNoShowMinutes: String(r.autoNoShowMinutes ?? 30),
      guaranteeFromPartySize: String(r.guaranteeFromPartySize),
      guaranteeDeadlineHours: String(r.guaranteeDeadlineHours),
      guaranteePayHours: String(r.guaranteePayHours),
    },
    waitlistEnabled: r.waitlistEnabled,
    areaChoiceEnabled: r.areaChoiceEnabled,
    groupRequestsEnabled: r.groupRequestsEnabled,
    noShowAsksFirst: r.noShowAsksFirst,
    autoNoShow: r.autoNoShowMinutes != null,
    guaranteeMode: r.guestPayments === "off" ? null : r.guaranteeMode,
    guaranteeAmount: euroText(r.guaranteeCentsPerPerson),
    confirmationMode: r.confirmationMode,
    sameDayCutoff: r.sameDayCutoff ?? "",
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

/**
 * A whole number typed into a field, or null when it is not one (or the
 * field is empty). Read with the rule the fields show their sentence by.
 */
function wholeNumber(text: string): number | null {
  const parsed = parseNumberInput(text);
  return parsed.ok ? parsed.value : null;
}

/**
 * The request body for the form, and what is wrong with it. Number fields are
 * text while typing: an emptied field used to be sent as 0.
 */
function toPayload(s: FormState): { data: Record<string, unknown>; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const data: Record<string, unknown> = {
    confirmationMode: s.confirmationMode,
    sameDayCutoff: s.sameDayCutoff || null,
    requireEmailVerification: s.requireEmailVerification,
    waitlistEnabled: s.waitlistEnabled,
    areaChoiceEnabled: s.areaChoiceEnabled,
    groupRequestsEnabled: s.groupRequestsEnabled,
    noShowAsksFirst: s.noShowAsksFirst,
  };

  const guarantee = s.guaranteeMode !== null && s.guaranteeMode !== "off";
  if (s.guaranteeMode !== null) data.guaranteeMode = s.guaranteeMode;
  if (guarantee) {
    const cents = parseEuro(s.guaranteeAmount);
    if (cents === null) errors.guaranteeCentsPerPerson = "Bitte einen Betrag von 1 bis 500 € eingeben";
    else data.guaranteeCentsPerPerson = cents;
  }
  for (const { key } of [...NUMBER_FIELDS, ...(guarantee ? GUARANTEE_FIELDS : [])]) {
    if (key === "autoNoShowMinutes" && !s.autoNoShow) {
      data[key] = null;
      continue;
    }
    const n = wholeNumber(s.numbers[key]);
    const { min, max } = BOOKING_RULE_BOUNDS[key];
    if (n === null) errors[key] = `Bitte eine ganze Zahl von ${min} bis ${max} eingeben`;
    else data[key] = n;
  }

  if (Number(data.minPartySize) > Number(data.maxPartySize)) {
    errors.minPartySize = `Höchstens ${data.maxPartySize}, wie die maximale Personenanzahl`;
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

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-5">
      <h4 className="font-display text-sm font-semibold text-[var(--color-on-surface)]">{title}</h4>
      {children}
    </div>
  );
}

/** Booking rules tab of the settings. */
export function BookingRulesForm({
  restaurant,
  onSaved,
}: {
  restaurant: RulesRestaurant;
  onSaved: (updated: AdminRestaurant) => void;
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
    const field = [...NUMBER_FIELDS, ...GUARANTEE_FIELDS].find((f) => f.key === key)!;
    const { min, max } = BOOKING_RULE_BOUNDS[key];
    return (
      <NumberInput
        label={field.label}
        required
        min={min}
        max={max}
        disabled={!canEdit}
        text={form.numbers[key]}
        onText={(text) => patch({ numbers: { ...form.numbers, [key]: text } }, key)}
        error={errors[key]}
      />
    );
  };

  const toggle = (key: "waitlistEnabled" | "groupRequestsEnabled" | "areaChoiceEnabled", title: string, note: string) => (
    <div className="flex items-center justify-between gap-4">
      <div>
        <p className="text-sm font-medium text-[var(--color-on-surface)]">{title}</p>
        <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">{note}</p>
      </div>
      <Switch checked={form[key]} disabled={!canEdit} label={title} onChange={(on) => patch({ [key]: on })} />
    </div>
  );

  // Behind "Mehr", which opens for an error in it and for the owner who comes back from Stripe.
  const moreWrong = Object.keys(errors).some((key) => !ALWAYS_SHOWN.includes(key));
  const [fromStripe] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).has("stripe"));

  const maxParty = wholeNumber(form.numbers.maxPartySize) ?? restaurant.maxPartySize;
  const requestAbove = wholeNumber(form.requestAbove);

  return (
    // `@container`: the two-column rows follow the width of this column. On
    // a portrait tablet the window is 820 px wide but the column only 300.
    <section className="@container max-w-lg space-y-6">
      <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] max-md:sr-only mb-4">
        Buchungseinstellungen
      </h3>
      {!canEdit && <ReadOnlyNote what="die Buchungseinstellungen" />}
      <div className="space-y-5">
        <div className="grid grid-cols-1 @md:grid-cols-2 gap-4">
          {number("maxPartySize")}
          {number("defaultTurnoverMinutes")}
          {number("minAdvanceHours")}
          {number("maxAdvanceDays")}
        </div>
        <Select
          label="Bestätigung"
          value={form.confirmationMode}
          disabled={!canEdit}
          onChange={(e) => patch({ confirmationMode: e.target.value as FormState["confirmationMode"] })}
          options={[
            { value: "instant", label: "Sofort bestätigen" },
            { value: "request", label: "Auf Anfrage" },
          ]}
        />
        <div>
          {toggle("waitlistEnabled", "Warteliste", "Ist ein Tag oder eine Uhrzeit voll, können sich Gäste eintragen. Wird ein passender Tisch frei, sagen wir Ihnen Bescheid und Sie bieten ihn an.")}
          {form.waitlistEnabled && <div className="mt-3 max-w-[14rem]">{number("waitlistOfferMinutes")}</div>}
        </div>

        <More force={moreWrong || fromStripe}>
          <div className="mt-4 space-y-10">
            <Group title="Uhrzeiten">
              <div className="grid grid-cols-1 @md:grid-cols-2 gap-4">
                <Input
                  label="Für heute buchbar bis (Uhrzeit)"
                  type="time"
                  disabled={!canEdit}
                  value={form.sameDayCutoff}
                  onChange={(e) => patch({ sameDayCutoff: e.target.value }, "sameDayCutoff")}
                  error={errors.sameDayCutoff}
                />
                {number("slotIntervalMinutes")}
              </div>
            </Group>
            <Group title="Gruppen">
              <div className="grid grid-cols-1 @md:grid-cols-2 gap-4">{number("minPartySize")}</div>
              {/* Request mode above a party size */}
              <div>
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-medium text-[var(--color-on-surface)]">
                      Große Gruppen nur auf Anfrage
                    </p>
                    <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
                      Reservierungen über einer Personenzahl werden nicht sofort bestätigt, sondern warten auf Ihre Zusage.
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
                    <NumberInput
                      label="Auf Anfrage ab mehr als … Personen"
                      required
                      min={1}
                      max={BOOKING_RULE_BOUNDS.maxPartySize.max}
                      disabled={!canEdit}
                      text={form.requestAbove}
                      onText={(text) => patch({ requestAbove: text }, "requestModeAbovePartySize")}
                      error={errors.requestModeAbovePartySize}
                    />
                  </div>
                )}
                {form.requestLarge && requestAbove !== null && (
                  <p className="text-xs text-[var(--color-on-surface-variant)] mt-2">
                    {form.confirmationMode === "request"
                      ? "Alle Reservierungen warten ohnehin auf Ihre Zusage."
                      : requestAbove >= maxParty
                        ? `Online sind höchstens ${maxParty} Personen buchbar, die Regel greift also nie.`
                        : `Bis ${requestAbove} Personen wird sofort bestätigt, ab ${requestAbove + 1} Personen geht eine Anfrage ein.`}
                  </p>
                )}
              </div>
              {toggle("groupRequestsEnabled", "Anfragen größerer Gruppen", `Gruppen über ${maxParty} Personen können online mit einer Nachricht anfragen.`)}
              {/* Stay per party size */}
              <div>
                <p className="text-sm font-medium text-[var(--color-on-surface-variant)] mb-1">
                  Aufenthaltsdauer nach Personenzahl
                </p>
                <p className="text-xs text-[var(--color-on-surface-variant)] mb-3">
                  Größere Runden bleiben länger. Tragen Sie hier ein, für welche Personenzahl eine andere Dauer als die
                  Aufenthaltsdauer oben gilt. Davon hängt ab, wie lange ein Tisch belegt ist und welche Uhrzeit die letzte buchbare ist.
                </p>
                <div className="space-y-2">
                  {form.stays.map((row, index) => (
                    <div key={row.key} className="flex items-end gap-3">
                      <div className="flex-1 min-w-0">
                        <NumberInput
                          id={`stay-size-${row.key}`}
                          label={index === 0 ? "Personen" : undefined}
                          aria-label={index === 0 ? undefined : `Personen, Zeile ${index + 1}`}
                          min={1}
                          max={BOOKING_RULE_BOUNDS.maxPartySize.max}
                          disabled={!canEdit}
                          text={row.size}
                          onText={(text) =>
                            patch({ stays: form.stays.map((s) => (s.key === row.key ? { ...s, size: text } : s)) }, "turnoverByPartySize")
                          }
                        />
                      </div>
                      <div className="flex-1 min-w-0">
                        <NumberInput
                          id={`stay-minutes-${row.key}`}
                          label={index === 0 ? "Dauer (Min.)" : undefined}
                          aria-label={index === 0 ? undefined : `Dauer in Minuten, Zeile ${index + 1}`}
                          min={BOOKING_RULE_BOUNDS.defaultTurnoverMinutes.min}
                          max={BOOKING_RULE_BOUNDS.defaultTurnoverMinutes.max}
                          disabled={!canEdit}
                          text={row.minutes}
                          onText={(text) =>
                            patch({ stays: form.stays.map((s) => (s.key === row.key ? { ...s, minutes: text } : s)) }, "turnoverByPartySize")
                          }
                        />
                      </div>
                      <button
                        type="button"
                        aria-label={`Zeile ${index + 1} entfernen`}
                        title="Zeile entfernen"
                        disabled={!canEdit}
                        onClick={() => patch({ stays: form.stays.filter((s) => s.key !== row.key) }, "turnoverByPartySize")}
                        className="w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors cursor-pointer flex-shrink-0 disabled:opacity-50"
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
                      className="flex items-center gap-1.5 min-h-10 pointer-coarse:min-h-11 text-sm text-[var(--color-primary)] hover:underline cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Personenzahl hinzufügen
                    </button>
                  )}
                </div>
              </div>
            </Group>
            <Group title="Gäste">
              <div className="grid grid-cols-1 @md:grid-cols-2 gap-4">{number("guestChangeHours")}</div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-[var(--color-on-surface)]">
                    E-Mail bestätigen lassen
                  </p>
                  <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
                    Die Reservierung gilt erst, wenn der Gast den Link in der E-Mail geöffnet hat.
                    {form.guaranteeMode !== null && form.guaranteeMode !== "off" && " Das gilt nicht für Reservierungen mit Karte oder Anzahlung."}
                  </p>
                </div>
                <Switch
                  checked={form.requireEmailVerification}
                  disabled={!canEdit}
                  label="E-Mail bestätigen lassen"
                  onChange={(on) => patch({ requireEmailVerification: on })}
                />
              </div>
              {toggle("areaChoiceEnabled", "Gäste wählen den Bereich", "Zum Beispiel Terrasse oder Gastraum, sobald es mehrere Bereiche mit online buchbaren Tischen gibt.")}
            </Group>
            <Group title="No-Shows">
              <div className="space-y-4">
                <div className="max-w-[14rem]">{number("noShowWarnAfter")}</div>
                <div className="flex items-center justify-between gap-4">
                  <p className="text-sm font-medium text-[var(--color-on-surface)]">Online-Buchungen danach erst anfragen</p>
                  <Switch
                    checked={form.noShowAsksFirst}
                    disabled={!canEdit}
                    label="Online-Buchungen danach erst anfragen"
                    onChange={(on) => patch({ noShowAsksFirst: on })}
                  />
                </div>
                <div className="flex items-center justify-between gap-4">
                  <p className="text-sm font-medium text-[var(--color-on-surface)]">No-Shows von selbst markieren</p>
                  <Switch
                    checked={form.autoNoShow}
                    disabled={!canEdit}
                    label="No-Shows von selbst markieren"
                    onChange={(on) => patch({ autoNoShow: on }, "autoNoShowMinutes")}
                  />
                </div>
                {form.autoNoShow && <div className="max-w-[14rem]">{number("autoNoShowMinutes")}</div>}
              </div>
              {form.guaranteeMode !== null && (
                <div className="space-y-4">
                  {restaurant.guestPayments === "ready" || form.guaranteeMode !== "off" ? (
                    <Select
                      label="No-Show-Schutz"
                      value={form.guaranteeMode}
                      disabled={!canEdit}
                      onChange={(e) => patch({ guaranteeMode: e.target.value as GuaranteeMode }, "guaranteeMode")}
                      options={[
                        { value: "off", label: "Aus" },
                        { value: "card", label: "Karte hinterlegen" },
                        { value: "deposit", label: "Anzahlung" },
                      ]}
                      error={errors.guaranteeMode}
                    />
                  ) : (
                    <p className="text-sm font-medium text-[var(--color-on-surface)]">No-Show-Schutz</p>
                  )}
                  {form.guaranteeMode !== "off" && (
                    <>
                      <div className="grid grid-cols-1 @md:grid-cols-2 gap-4">
                        <Input
                          label="Betrag pro Person (€)"
                          inputMode="decimal"
                          disabled={!canEdit}
                          value={form.guaranteeAmount}
                          onChange={(e) => patch({ guaranteeAmount: e.target.value }, "guaranteeCentsPerPerson")}
                          error={errors.guaranteeCentsPerPerson}
                        />
                        {number("guaranteeFromPartySize")}
                        {number("guaranteeDeadlineHours")}
                        {/* Groups ask first, and leave their card after the yes. */}
                        {form.groupRequestsEnabled && number("guaranteePayHours")}
                      </div>
                      <p className="text-xs text-[var(--color-on-surface-variant)]">
                        Eine hinterlegte Karte kostet nichts. Auf eingezogene Beträge fallen 1,5 % Platzeo-Gebühr und die Gebühren von Stripe an.
                        Stripe behält seine Gebühr in der Regel auch bei einer Erstattung.
                      </p>
                    </>
                  )}
                  <PaymentAccount state={restaurant.guestPayments} feesNamed={form.guaranteeMode !== "off"} />
                </div>
              )}
            </Group>
            <Group title="Tische">
              <div className="grid grid-cols-1 @md:grid-cols-2 gap-4">
                {number("bufferMinutes")}
                {number("tableWarningMinutes")}
              </div>
            </Group>
          </div>
        </More>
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

