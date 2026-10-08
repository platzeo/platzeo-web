"use client";

import { useState, useEffect, useRef, useMemo } from "react";
import { Modal } from "@/components/ui/modal";
import { Input, Select } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Button } from "@/components/ui/button";
import { useAdminStore } from "@/lib/store";
import { useAccess } from "@/components/access-provider";
import { api } from "@/lib/api";
import { adminErrorMessage } from "@/lib/admin-errors";
import { todayStr } from "@/lib/dates";
import {
  allDayTimes,
  defaultEntryTime,
  entryWarnings,
  type EntryClosure,
  type ShiftTimes,
} from "@/lib/staff-entry-warnings";
import type { ReservationStatus } from "@/lib/types";
import { adminReservationSchema, zodFieldErrors } from "@/lib/validations";
import {
  Search, AlertTriangle, X, Clock, Link2, Star, Check, Info,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { OCCASIONS, germanDate } from "@/components/admin/reservation-format";
import { revealFirstInvalid } from "@/components/admin/error-line";
import { tableFit, tableFitNote } from "@/lib/table-fit";

import type { TableAvailability, CombinationGroup } from "./table-picker";
import { TagFilter } from "./tag-filter";

const SOURCE_OPTIONS = [
  { value: "phone",  label: "Telefon" },
  { value: "walkin", label: "Walk-in" },
  { value: "online", label: "Online" },
];

const STATUS_OPTIONS = [
  { value: "confirmed", label: "Bestätigt" },
  { value: "pending",   label: "Anfrage (unbestätigt)" },
  { value: "seated",    label: "Sofort platziert" },
];

/** Staff can enter parties far above the online limit (a wedding, a bus). */
const MAX_STAFF_PARTY = 200;

function emptyForm(today: string, time: string, tableId = "") {
  return {
    date: today,
    time,
    partySize: 2,
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    tableId,
    combinedTableIds: tableId ? [tableId] : ([] as string[]),
    requiredTagIds: [] as string[],
    source: "phone" as "phone" | "walkin" | "online",
    occasion: "",
    notes: "",
    status: "confirmed" as ReservationStatus,
  };
}

type KnownGuest = {
  id: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  noShowCount: number;
  reservationCount: number;
};

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function NewReservationModal() {
  const {
    modal,
    closeModal,
    addReservation,
    restaurant,
    selectedDate,
    setSelectedDate,
    viewedDate,
    showNotice,
  } = useAdminStore();
  const { can } = useAccess();
  const open = modal.type === "new-reservation" && !modal.walkIn;
  const presetTableId = open && modal.type === "new-reservation" ? modal.tableId ?? "" : "";

  // The restaurant's today, not the browser's.
  const today = todayStr();
  const slotInterval = restaurant?.slotIntervalMinutes ?? 30;
  // Every time of the day: staff also enter the breakfast group at 08:00
  // and the late table at 23:45, whatever the online booking offers.
  const timeSlots = useMemo(() => allDayTimes(slotInterval), [slotInterval]);

  const [form, setForm] = useState(() => emptyForm(today, "18:00"));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [shifts, setShifts] = useState<ShiftTimes[] | null>(null);
  const [closures, setClosures] = useState<EntryClosure[]>([]);
  const [knownGuest, setKnownGuest] = useState<KnownGuest | null>(null);
  const [updateGuest, setUpdateGuest] = useState(false);
  const [notifyGuest, setNotifyGuest] = useState(true);
  /** Why the typed number of persons is refused (components/ui/number-input.tsx). */
  const [partyProblem, setPartyProblem] = useState<string | null>(null);

  // Table availability state
  const [tables, setTables] = useState<TableAvailability[]>([]);
  const [combinations, setCombinations] = useState<CombinationGroup[]>([]);
  const [warningMinutes, setWarningMinutes] = useState(30);
  const [nextAvailableTime, setNextAvailableTime] = useState<string | null>(null);
  const [tableLoading, setTableLoading] = useState(false);
  const [tableSearch, setTableSearch] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLDivElement>(null);

  // Reset form each time the modal opens
  useEffect(() => {
    if (open) {
      // The day the page behind the dialog shows, unless that day is over:
      // somebody looking at tomorrow's list takes a booking for tomorrow.
      const startDate = viewedDate && viewedDate > today ? viewedDate : today;
      setForm(emptyForm(startDate, defaultEntryTime(timeSlots, startDate, "18:00"), presetTableId));
      setErrors({});
      setSubmitError(null);
      setSubmitting(false);
      setTableSearch("");
      setKnownGuest(null);
      setUpdateGuest(false);
      setNotifyGuest(true);
    }
    // `viewedDate` is read when the dialog opens; the page behind it cannot change meanwhile.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, today, timeSlots, presetTableId]);

  // Opening hours, for the warnings. Without the permission to read them
  // the form simply says nothing about them.
  const canReadHours = can("settings.read");
  useEffect(() => {
    if (!open || !canReadHours) return;
    let cancelled = false;
    api.admin
      .getShifts()
      .then((rows) => {
        if (!cancelled) setShifts(rows as ShiftTimes[]);
      })
      .catch(() => {
        if (!cancelled) setShifts(null);
      });
    // Closed days (public holiday, company holiday) from the same settings.
    fetch("/api/admin/shifts/closures", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => {
        if (!cancelled) setClosures(Array.isArray(rows) ? (rows as EntryClosure[]) : []);
      })
      .catch(() => {
        if (!cancelled) setClosures([]);
      });
    return () => { cancelled = true; };
  }, [open, canReadHours]);

  // Fetch table availability when date/time/partySize change
  useEffect(() => {
    if (!open || !form.date || !form.time) return;

    let cancelled = false;
    setTableLoading(true);

    fetch(
      `/api/admin/tables/availability?date=${form.date}&time=${form.time}&partySize=${form.partySize}`,
      { credentials: "include" },
    )
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        setTables(data.tables || []);
        setCombinations(data.combinations || []);
        setWarningMinutes(data.warningMinutes ?? 30);
        setNextAvailableTime(data.nextAvailableTime || null);
      })
      .catch(() => {
        if (!cancelled) { setTables([]); setCombinations([]); }
      })
      .finally(() => {
        if (!cancelled) setTableLoading(false);
      });

    return () => { cancelled = true; };
  }, [open, form.date, form.time, form.partySize]);

  function set<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((f) => ({ ...f, [key]: value }));
    // E-mail and phone answer for each other ("one of the two").
    setErrors((e) => ({ ...e, [key]: "", ...(key === "email" || key === "phone" ? { email: "", phone: "" } : {}) }));
  }

  function selectTable(tableId: string, combined: string[]) {
    setForm((f) => ({ ...f, tableId: tableId, combinedTableIds: combined }));
  }

  function validateField(field: string) {
    const result = adminReservationSchema.safeParse(form);
    if (result.success) {
      setErrors((e) => { const n = { ...e }; delete n[field]; return n; });
    } else {
      const fieldError = result.error.issues.find((i) => i.path[0] === field);
      // "E-mail or phone" is only said on submit: while the first of the two
      // is being left, the other one has not had its turn yet.
      const contactPair = (field === "email" || field === "phone") && !form.email.trim() && !form.phone.trim();
      if (fieldError && !contactPair) {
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
    // The field with the message may be a screen above the button.
    revealFirstInvalid(formRef.current);
    return false;
  }

  // Whom the address belongs to, so staff see it before a known guest gets
  // a second name (or a typo ends up in somebody's profile).
  const canLookUp = can("guests.read");
  async function lookUpGuest() {
    const email = form.email.trim().toLowerCase();
    if (!canLookUp || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      setKnownGuest(null);
      return;
    }
    try {
      const rows = await api.admin.lookupGuest(email);
      setKnownGuest((rows?.[0] as KnownGuest | undefined) ?? null);
    } catch {
      setKnownGuest(null);
    }
  }

  const nameDiffers =
    !!knownGuest &&
    (form.firstName.trim() !== "" || form.lastName.trim() !== "") &&
    !(sameText(form.firstName, knownGuest.firstName) && sameText(form.lastName, knownGuest.lastName));

  const hasEmail = form.email.trim() !== "";
  const sendsMail = hasEmail && form.source !== "walkin" && form.status !== "seated";

  async function handleSubmit() {
    if (submitting) return;
    if (partyProblem) {
      // The sentence stands at the field; nothing is sent with a refused number.
      setErrors((e) => ({ ...e, partySize: partyProblem }));
      revealFirstInvalid(formRef.current);
      return;
    }
    if (!validate()) return;
    setSubmitError(null);
    setSubmitting(true);
    const { date, time } = form;
    try {
      await addReservation({
        ...form,
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        email: form.email.trim(),
        phone: form.phone.trim(),
        tableId:  form.tableId  || undefined,
        combinedTableIds: form.combinedTableIds.length > 1 ? form.combinedTableIds : undefined,
        requiredTagIds: form.requiredTagIds.length > 0 ? form.requiredTagIds : undefined,
        occasion: form.occasion || undefined,
        notes:    form.notes    || undefined,
        updateGuest: nameDiffers && updateGuest ? true : undefined,
        notifyGuest: sendsMail ? notifyGuest : undefined,
      });
      showNotice({
        text: `Reservierung für ${germanDate(date)} um ${time} Uhr angelegt.${
          sendsMail && notifyGuest ? " Der Gast erhält eine Bestätigung per E-Mail." : ""
        }`,
        action:
          date !== selectedDate
            ? { label: "Anzeigen", run: () => setSelectedDate(date) }
            : undefined,
      });
    } catch (err) {
      setSubmitError(adminErrorMessage(err, "Die Reservierung konnte nicht angelegt werden."));
    } finally {
      setSubmitting(false);
    }
  }

  const warnings = useMemo(
    () => (open ? entryWarnings({ date: form.date, time: form.time, shifts, closures }) : []),
    [open, form.date, form.time, shifts, closures],
  );

  // What stands above the buttons, on screen wherever the form is scrolled
  // to: why the server refused, or that fields still need a look.
  const footerError =
    submitError ??
    (Object.values(errors).some(Boolean) ? "Bitte prüfen Sie die markierten Felder." : null);

  const partyMessage = partyProblem ?? (errors.partySize || null);

  const dirty =
    form.firstName !== "" || form.lastName !== "" || form.email !== "" || form.phone !== "" || form.notes !== "";

  const timeOptions = timeSlots.includes(form.time) ? timeSlots : [...timeSlots, form.time].sort();

  // ── Table categorization ──────────────────────────────────────────
  const isComboSelected = form.combinedTableIds.length > 1;
  const selectedTable = tables.find((t) => t.id === form.tableId);
  const selectedCombo = isComboSelected
    ? combinations.find(
        (c) =>
          c.tableIds.length === form.combinedTableIds.length &&
          c.tableIds.every((id) => form.combinedTableIds.includes(id)),
      )
    : null;

  const { recommended, other, recommendedCombos, otherCombos } = useMemo(() => {
    function scoreTableWithTags(t: TableAvailability, required: string[]): number {
      // Penalize missing required tags heaviest so tag-matching fallbacks still
      // win over tag-missing ones.
      const tagMiss = required.length > 0 && !required.every((id) => (t.tags || []).includes(id));
      let s = tagMiss ? 4 : 0;
      const fit = tableFit(t.minCapacity, t.maxCapacity, form.partySize);
      if (fit === "too_small") s += 3;
      else if (fit === "too_large") s += 2;
      else if (t.hasWarning) s += 1;
      return s;
    }

    function scoreComboWithTags(c: CombinationGroup, required: string[]): number {
      const tagMiss = required.length > 0 && !required.every((id) => (c.tags || []).includes(id));
      let s = tagMiss ? 4 : 0;
      const fit = tableFit(c.combinedMinCapacity, c.combinedMaxCapacity, form.partySize);
      if (fit === "too_small") s += 3;
      else if (fit === "too_large") s += 2;
      else if (c.hasWarning) s += 1;
      return s;
    }

    const q = tableSearch.toLowerCase().trim();
    const required = form.requiredTagIds;
    const hasRequired = required.length > 0;
    const matchesTags = (tagIds: string[]) =>
      !hasRequired || required.every((id) => tagIds.includes(id));

    const available = tables.filter((t) => {
      if (t.status === "maintenance" || t.isBooked) return false;
      if (q && !t.name.toLowerCase().includes(q) && !t.area.toLowerCase().includes(q)) return false;
      return true;
    });

    const rec: TableAvailability[] = [];
    const oth: TableAvailability[] = [];

    for (const t of available) {
      const tagOk = matchesTags(t.tags || []);
      const fitsWell = t.fitsPartySize && !t.hasWarning;
      if (tagOk && fitsWell) {
        rec.push(t);
      } else {
        oth.push(t);
      }
    }

    rec.sort((a, b) => a.maxCapacity - b.maxCapacity || a.name.localeCompare(b.name, "de"));
    oth.sort((a, b) => {
      const sa = scoreTableWithTags(a, required);
      const sb = scoreTableWithTags(b, required);
      if (sa !== sb) return sa - sb;
      return a.name.localeCompare(b.name, "de");
    });

    const availCombos = combinations.filter((c) => {
      if (c.isBooked) return false;
      if (q && !c.names.some((n) => n.toLowerCase().includes(q)) && !c.areas.some((a) => a.toLowerCase().includes(q))) return false;
      return true;
    });

    const recC: CombinationGroup[] = [];
    const othC: CombinationGroup[] = [];

    for (const c of availCombos) {
      const tagOk = matchesTags(c.tags || []);
      const fitsWell = c.fitsPartySize && !c.hasWarning;
      if (tagOk && fitsWell) {
        recC.push(c);
      } else {
        othC.push(c);
      }
    }

    recC.sort((a, b) => a.combinedMaxCapacity - b.combinedMaxCapacity || a.names.join(" + ").localeCompare(b.names.join(" + "), "de"));
    othC.sort((a, b) => {
      const sa = scoreComboWithTags(a, required);
      const sb = scoreComboWithTags(b, required);
      if (sa !== sb) return sa - sb;
      return a.names.join(" + ").localeCompare(b.names.join(" + "), "de");
    });

    return { recommended: rec, other: oth, recommendedCombos: recC, otherCombos: othC };
  }, [tables, combinations, tableSearch, form.partySize, form.requiredTagIds]);

  const totalAvailable = recommended.length + other.length + recommendedCombos.length + otherCombos.length;
  const hasRecommended = recommended.length + recommendedCombos.length > 0;
  const noneFitPartySize = form.partySize > 0 && totalAvailable > 0 &&
    [...recommended, ...other].every((t) => !t.fitsPartySize) &&
    [...recommendedCombos, ...otherCombos].every((c) => !c.fitsPartySize);
  const hasTagRequirement = form.requiredTagIds.length > 0;
  const noTagMatch = hasTagRequirement && !hasRecommended && totalAvailable > 0;

  // Selection warning state
  const selectionWarning = isComboSelected ? selectedCombo?.hasWarning : selectedTable?.hasWarning;
  const selectionWarningTime = isComboSelected ? selectedCombo?.warningTime : selectedTable?.warningTime;

  const selectionGone =
    !!form.tableId && !tableLoading && tables.length > 0 &&
    (isComboSelected
      ? !selectedCombo || selectedCombo.isBooked
      : !selectedTable || selectedTable.isBooked || selectedTable.status === "maintenance");

  return (
    <Modal
      open={open}
      onClose={closeModal}
      title="Neue Reservierung anlegen"
      className="max-w-3xl"
      dirty={dirty}
      error={footerError}
      footer={
        <div className="flex gap-3">
          <Button variant="secondary" onClick={closeModal} className="flex-1 h-11" disabled={submitting}>
            Abbrechen
          </Button>
          <Button onClick={handleSubmit} className="flex-1 h-11" disabled={submitting}>
            {submitting ? "Wird angelegt…" : "Reservierung anlegen"}
          </Button>
        </div>
      }
    >
      {/* One scrolling sheet on a phone (form, then tables, the buttons stay
          in the footer); two columns from md up. */}
      <div className="flex flex-col md:flex-row gap-6">
        {/* ── Left: Form fields ───────────────────────────────────── */}
        <div ref={formRef} className="flex-1 min-w-0 flex flex-col gap-4">
          {/* Date, Time, Party size - compact row */}
          <div className="grid grid-cols-2 sm:grid-cols-[1fr_1fr_auto] gap-3 items-end">
            <Input
              label="Datum *"
              id="new-reservation-date"
              type="date"
              value={form.date}
              onChange={(e) => set("date", e.target.value)}
              error={errors.date}
              aria-invalid={errors.date ? true : undefined}
              className="min-h-11 text-base pointer-fine:text-sm"
            />
            <Select
              label="Uhrzeit *"
              id="new-reservation-time"
              value={form.time}
              onChange={(e) => set("time", e.target.value)}
              options={timeOptions.map((s) => ({ value: s, label: s }))}
              error={errors.time}
              aria-invalid={errors.time ? true : undefined}
              className="min-h-11 text-base pointer-fine:text-sm"
            />
            <div className="flex flex-col gap-1 col-span-2 sm:col-span-1">
              <label
                htmlFor="new-reservation-party"
                className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]"
              >
                Personen
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label="Eine Person weniger"
                  onClick={() => set("partySize", Math.max(1, form.partySize - 1))}
                  className="w-11 h-11 rounded-md bg-[var(--color-surface-container)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)] transition-colors text-lg font-medium leading-none flex items-center justify-center"
                >
                  −
                </button>
                <NumberInput
                  bare
                  id="new-reservation-party"
                  required
                  min={1}
                  max={MAX_STAFF_PARTY}
                  value={form.partySize}
                  onChange={(n) => set("partySize", n)}
                  onProblem={setPartyProblem}
                  aria-describedby={partyMessage ? "new-reservation-party-error" : undefined}
                  className="input-underline w-14 h-11 text-center font-display font-semibold text-base text-[var(--color-on-surface)] bg-transparent"
                />
                <button
                  type="button"
                  aria-label="Eine Person mehr"
                  onClick={() => set("partySize", Math.min(MAX_STAFF_PARTY, form.partySize + 1))}
                  className="w-11 h-11 rounded-md bg-[var(--color-surface-container)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)] transition-colors text-lg font-medium leading-none flex items-center justify-center"
                >
                  +
                </button>
              </div>
              {partyMessage && (
                <p id="new-reservation-party-error" className="text-xs text-[var(--color-error)] mt-0.5 sm:max-w-[11rem]">
                  {partyMessage}
                </p>
              )}
            </div>
          </div>

          {/* Closed day, outside the opening hours, in the past: said, not refused */}
          {warnings.length > 0 && (
            <div
              role="status"
              className="flex items-start gap-2 text-sm text-[var(--color-warning,#7a5d00)] bg-[var(--color-warning-container,#fff3cd)] rounded-md px-3 py-2"
            >
              <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <div>
                {warnings.map((w) => (
                  <p key={w}>{w}</p>
                ))}
                <p className="text-xs mt-0.5">Sie können die Reservierung trotzdem anlegen.</p>
              </div>
            </div>
          )}

          {/* Guest info */}
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Vorname *"
              id="new-reservation-first-name"
              autoComplete="off"
              value={form.firstName}
              onChange={(e) => set("firstName", e.target.value)}
              onBlur={() => validateField("firstName")}
              placeholder="Maria"
              error={errors.firstName}
              aria-invalid={errors.firstName ? true : undefined}
              className="min-h-11 text-base pointer-fine:text-sm"
            />
            <Input
              label="Nachname *"
              id="new-reservation-last-name"
              autoComplete="off"
              value={form.lastName}
              onChange={(e) => set("lastName", e.target.value)}
              onBlur={() => validateField("lastName")}
              placeholder="Müller"
              error={errors.lastName}
              aria-invalid={errors.lastName ? true : undefined}
              className="min-h-11 text-base pointer-fine:text-sm"
            />
          </div>
          <div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="E-Mail"
                id="new-reservation-email"
                type="email"
                autoComplete="off"
                value={form.email}
                onChange={(e) => {
                  set("email", e.target.value);
                  setKnownGuest(null);
                }}
                onBlur={() => {
                  validateField("email");
                  void lookUpGuest();
                }}
                placeholder="maria@example.de"
                error={errors.email}
                aria-invalid={errors.email ? true : undefined}
                className="min-h-11 text-base pointer-fine:text-sm"
              />
              <Input
                label="Telefon"
                id="new-reservation-phone"
                type="tel"
                autoComplete="off"
                value={form.phone}
                onChange={(e) => set("phone", e.target.value)}
                onBlur={() => validateField("phone")}
                placeholder="+49 151 …"
                error={errors.phone}
                aria-invalid={errors.phone ? true : undefined}
                className="min-h-11 text-base pointer-fine:text-sm"
              />
            </div>
            <p className="text-xs text-[var(--color-on-surface-variant)] mt-1.5">
              E-Mail oder Telefon genügt.
            </p>
          </div>

          {/* The address belongs to a known guest */}
          {knownGuest && (
            <div className="flex items-start gap-2 text-sm text-[var(--color-on-surface)] bg-[var(--color-surface-container-low)] rounded-md px-3 py-2.5">
              <Info className="w-4 h-4 flex-shrink-0 mt-0.5 text-[var(--color-primary)]" />
              <div className="min-w-0">
                {nameDiffers ? (
                  <>
                    <p>
                      Diese E-Mail-Adresse gehört zu{" "}
                      <strong className="font-semibold break-words">
                        {knownGuest.firstName} {knownGuest.lastName}
                      </strong>{" "}
                      ({knownGuest.reservationCount}{" "}
                      {knownGuest.reservationCount === 1 ? "Reservierung" : "Reservierungen"}). Die
                      Reservierung wird diesem Gast zugeordnet, sein Name bleibt.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setForm((f) => ({ ...f, firstName: knownGuest.firstName, lastName: knownGuest.lastName }));
                        setUpdateGuest(false);
                      }}
                      className="min-h-11 text-sm font-medium text-[var(--color-primary)] underline underline-offset-2"
                    >
                      Namen des Gastes übernehmen
                    </button>
                    <label className="flex items-start gap-2 min-h-11 py-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={updateGuest}
                        onChange={(e) => setUpdateGuest(e.target.checked)}
                        className="mt-0.5 w-5 h-5 accent-[var(--color-primary)]"
                      />
                      <span>
                        Gästeprofil auf „{form.firstName.trim()} {form.lastName.trim()}“ ändern
                      </span>
                    </label>
                  </>
                ) : (
                  <p>
                    Bekannter Gast: {knownGuest.reservationCount}{" "}
                    {knownGuest.reservationCount === 1 ? "Reservierung" : "Reservierungen"} bisher
                    {knownGuest.noShowCount > 0
                      ? `, ${knownGuest.noShowCount} ${knownGuest.noShowCount === 1 ? "No-Show" : "No-Shows"}`
                      : ""}
                    .
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Source and status side by side, the occasion on its own line:
              three columns cut "Kein besonderer Anlass" off. */}
          <div className="grid grid-cols-2 gap-3">
            <Select
              label="Kanal"
              id="new-reservation-source"
              value={form.source}
              onChange={(e) => set("source", e.target.value as typeof form.source)}
              options={SOURCE_OPTIONS}
              className="min-h-11 text-base pointer-fine:text-sm"
            />
            <Select
              label="Status"
              id="new-reservation-status"
              value={form.status}
              onChange={(e) => set("status", e.target.value as ReservationStatus)}
              options={STATUS_OPTIONS}
              className="min-h-11 text-base pointer-fine:text-sm"
            />
            <div className="col-span-2">
              <Select
                label="Anlass"
                id="new-reservation-occasion"
                value={form.occasion}
                onChange={(e) => set("occasion", e.target.value)}
                options={OCCASIONS}
                className="min-h-11 text-base pointer-fine:text-sm"
              />
            </div>
          </div>

          {/* Notes */}
          <div className="flex flex-col gap-1">
            <label
              htmlFor="new-reservation-notes"
              className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]"
            >
              Notizen
            </label>
            <textarea
              id="new-reservation-notes"
              value={form.notes}
              onChange={(e) => set("notes", e.target.value)}
              placeholder="Allergien, besondere Wünsche…"
              rows={2}
              className="input-underline w-full py-2 text-base pointer-fine:text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] resize-none"
            />
          </div>

          {/* Confirmation mail */}
          {sendsMail && (
            <label className="flex items-start gap-3 text-sm text-[var(--color-on-surface)] min-h-11 py-2 cursor-pointer">
              <input
                type="checkbox"
                checked={notifyGuest}
                onChange={(e) => setNotifyGuest(e.target.checked)}
                className="mt-0.5 w-5 h-5 accent-[var(--color-primary)]"
              />
              <span>
                {form.status === "pending"
                  ? "Eingang der Anfrage per E-Mail bestätigen"
                  : "Bestätigung per E-Mail an den Gast senden"}
              </span>
            </label>
          )}

        </div>

        {/* ── Right: Table selection panel ─────────────────────────── */}
        <div className="md:w-64 flex-shrink-0 flex flex-col border-t md:border-t-0 md:border-l border-[var(--color-surface-container)] pt-4 md:pt-0 md:pl-6 md:max-h-[62vh] md:overflow-hidden">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-[var(--color-on-surface)]">
              Tischauswahl
            </h3>
            {form.tableId && (
              <button
                type="button"
                onClick={() => selectTable("", [])}
                className="min-h-9 text-xs font-medium text-[var(--color-primary)] underline underline-offset-2"
              >
                Automatisch wählen
              </button>
            )}
          </div>

          {/* Tag filter */}
          <div className="mb-3">
            <TagFilter
              selectedTagIds={form.requiredTagIds}
              onChange={(ids) => set("requiredTagIds", ids)}
              label="Muss-Tags"
              compact
            />
          </div>

          {/* Search */}
          <div className="flex items-center gap-2 px-2.5 py-1.5 pointer-coarse:py-0 pointer-coarse:min-h-11 rounded-md bg-[var(--color-surface-container)] mb-3">
            <Search className="w-3.5 h-3.5 text-[var(--color-outline)] flex-shrink-0" />
            <input
              ref={searchRef}
              type="text"
              value={tableSearch}
              onChange={(e) => setTableSearch(e.target.value)}
              placeholder="Suchen…"
              aria-label="Tisch suchen"
              className="flex-1 min-w-0 pointer-coarse:self-stretch pointer-coarse:min-h-11 text-base pointer-fine:text-xs bg-transparent outline-none text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)]"
            />
            {tableSearch && (
              <button type="button" onClick={() => setTableSearch("")} aria-label="Suche leeren" className="p-0.5 pointer-coarse:w-11 pointer-coarse:h-11 pointer-coarse:-my-2 pointer-coarse:-mr-2 flex items-center justify-center">
                <X className="w-3 h-3 text-[var(--color-outline)]" />
              </button>
            )}
          </div>

          {/* No tag match banner */}
          {noTagMatch && (
            <div className="flex items-start gap-1.5 text-xs text-[var(--color-warning,#7a5d00)] bg-[var(--color-warning-container,#fff3cd)] rounded px-2 py-1.5 mb-3">
              <Info className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
              <span>Kein passender Tisch mit diesen Tags – nächste Alternativen unten.</span>
            </div>
          )}

          {/* Warning banner */}
          {form.tableId && selectionWarning && (
            <div className="flex items-start gap-1.5 text-xs text-[var(--color-warning,#7a5d00)] bg-[var(--color-warning-container,#fff3cd)] rounded px-2 py-1.5 mb-3">
              <Clock className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
              <span>Res. um {selectionWarningTime} - {warningMinutes} Min.</span>
            </div>
          )}

          {/* The chosen table is not free at this time (any more) */}
          {selectionGone && (
            <div role="alert" className="text-xs text-[var(--color-error)] bg-[var(--color-error-container)] rounded px-2 py-1.5 mb-3">
              Der gewählte Tisch ist zu dieser Zeit nicht frei.{" "}
              <button type="button" onClick={() => selectTable("", [])} className="underline underline-offset-2 font-medium">
                Auswahl aufheben
              </button>
            </div>
          )}

          {/* Table list: its own scroll area from md up, part of the sheet on a phone */}
          <div className={cn("md:flex-1 md:overflow-y-auto -mr-2 pr-2 space-y-0.5", tableLoading && "opacity-50 pointer-events-none transition-opacity")}>
            {/* Auto option – hidden when no tables fit */}
            {totalAvailable > 0 && !noneFitPartySize && (
              <TableOption
                selected={!form.tableId}
                onClick={() => selectTable("", [])}
                label="Automatisch"
                sublabel="Bester verfügbarer Tisch"
              />
            )}

            {/* No tables at all */}
            {totalAvailable === 0 && !tableSearch && (
              <div className="py-5 px-2 text-center">
                <p className="text-xs text-[var(--color-on-surface-variant)]">
                  Um {form.time} Uhr ist kein Tisch frei
                </p>
                {nextAvailableTime && (
                  <button
                    type="button"
                    onClick={() => set("time", nextAvailableTime!)}
                    className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--color-primary)]/10 text-[var(--color-primary)] text-xs font-medium hover:bg-[var(--color-primary)]/15 transition-colors"
                  >
                    <Clock className="w-3 h-3" />
                    {nextAvailableTime} Uhr verfügbar
                  </button>
                )}
                {!nextAvailableTime && (
                  <p className="text-xs text-[var(--color-outline)] mt-1">
                    An diesem Tag wird später auch keiner mehr frei.
                  </p>
                )}
              </div>
            )}
            {totalAvailable === 0 && tableSearch && (
              <div className="py-6 text-xs text-[var(--color-outline)] text-center">
                Kein Tisch gefunden
              </div>
            )}

            {/* No single table is made for this many guests */}
            {noneFitPartySize && !form.tableId && !tableSearch && (
              <p className="py-2 px-2 text-xs text-[var(--color-on-surface-variant)]">
                Kein einzelner Tisch ist für {form.partySize} Personen vorgesehen. Ohne Auswahl wird die
                Reservierung ohne Tisch angelegt; Tische lassen sich danach zuweisen.
              </p>
            )}

            {/* Tables exist but none fit the party size */}
            {noneFitPartySize && nextAvailableTime && !tableSearch && (
              <div className="py-3 px-2 text-center">
                <p className="text-xs text-[var(--color-on-surface-variant)]">
                  Kein passender Tisch für {form.partySize}P um {form.time} Uhr
                </p>
                <button
                  type="button"
                  onClick={() => set("time", nextAvailableTime!)}
                  className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--color-primary)]/10 text-[var(--color-primary)] text-xs font-medium hover:bg-[var(--color-primary)]/15 transition-colors"
                >
                  <Clock className="w-3 h-3" />
                  {nextAvailableTime} Uhr verfügbar
                </button>
              </div>
            )}

            {/* Recommended (single tables + combos) */}
            {hasRecommended && (
              <>
                <SectionLabel icon={<Star className="w-3 h-3" />} color="primary">
                  Empfohlen
                </SectionLabel>
                {recommended.map((t) => (
                  <TableOption
                    key={t.id}
                    selected={form.tableId === t.id && !isComboSelected}
                    onClick={() => selectTable(t.id, [t.id])}
                    label={t.name}
                    sublabel={t.area}
                    capacity={formatCapacity(t)}
                    indicator="green"
                  />
                ))}
                {recommendedCombos.map((c) => {
                  const comboKey = [...c.tableIds].sort().join("+");
                  const isSelected =
                    isComboSelected &&
                    form.combinedTableIds.length === c.tableIds.length &&
                    c.tableIds.every((id: string) => form.combinedTableIds.includes(id));
                  return (
                    <TableOption
                      key={comboKey}
                      selected={isSelected}
                      onClick={() => selectTable(c.tableIds[0], c.tableIds)}
                      label={c.names.join(" + ")}
                      comboNames={c.names}
                      sublabel={c.areas.join(", ")}
                      capacity={
                        c.combinedMinCapacity === c.combinedMaxCapacity
                          ? `${c.combinedMaxCapacity}P`
                          : `${c.combinedMinCapacity}–${c.combinedMaxCapacity}P`
                      }
                      indicator="green"
                    />
                  );
                })}
              </>
            )}

            {/* Other single tables */}
            {other.length > 0 && (
              <>
                <SectionLabel>
                  {hasRecommended ? "Weitere" : "Verfügbar"}
                </SectionLabel>
                {other.map((t) => {
                  const fit = tableFit(t.minCapacity, t.maxCapacity, form.partySize);
                  return (
                    <TableOption
                      key={t.id}
                      selected={form.tableId === t.id && !isComboSelected}
                      onClick={() => selectTable(t.id, [t.id])}
                      label={t.name}
                      sublabel={t.area}
                      capacity={formatCapacity(t)}
                      indicator={t.hasWarning ? "warning" : fit === "too_large" ? "yellow" : fit === "too_small" ? "red" : "green"}
                      hint={
                        t.hasWarning
                          ? `Res. ${t.warningTime} (${t.warningPartySize}P)`
                          : tableFitNote(fit, form.partySize) ?? undefined
                      }
                    />
                  );
                })}
              </>
            )}

            {/* Other combinations */}
            {otherCombos.length > 0 && (
              <>
                <SectionLabel icon={<Link2 className="w-3 h-3" />}>
                  {hasRecommended ? "Weitere Kombinationen" : "Kombinationen"}
                </SectionLabel>
                {otherCombos.map((c) => {
                  const comboKey = [...c.tableIds].sort().join("+");
                  const isSelected =
                    isComboSelected &&
                    form.combinedTableIds.length === c.tableIds.length &&
                    c.tableIds.every((id: string) => form.combinedTableIds.includes(id));
                  const fit = tableFit(c.combinedMinCapacity, c.combinedMaxCapacity, form.partySize);
                  return (
                    <TableOption
                      key={comboKey}
                      selected={isSelected}
                      onClick={() => selectTable(c.tableIds[0], c.tableIds)}
                      label={c.names.join(" + ")}
                      comboNames={c.names}
                      sublabel={c.areas.join(", ")}
                      capacity={
                        c.combinedMinCapacity === c.combinedMaxCapacity
                          ? `${c.combinedMaxCapacity}P`
                          : `${c.combinedMinCapacity}–${c.combinedMaxCapacity}P`
                      }
                      indicator={c.hasWarning ? "warning" : fit === "too_large" ? "yellow" : fit === "too_small" ? "red" : "green"}
                      hint={
                        c.hasWarning
                          ? `Res. ${c.warningTime}`
                          : tableFitNote(fit, form.partySize) ?? undefined
                      }
                    />
                  );
                })}
              </>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}

// ── Helper components ──────────────────────────────────────────────

function formatCapacity(t: TableAvailability) {
  return t.minCapacity === t.maxCapacity
    ? `${t.maxCapacity}P`
    : `${t.minCapacity}–${t.maxCapacity}P`;
}

function SectionLabel({
  children,
  icon,
  color,
}: {
  children: React.ReactNode;
  icon?: React.ReactNode;
  color?: "primary";
}) {
  return (
    <div className="flex items-center gap-1.5 pt-3 pb-1 px-1">
      {icon && (
        <span className={cn(
          color === "primary" ? "text-[var(--color-primary)]" : "text-[var(--color-outline)]",
        )}>
          {icon}
        </span>
      )}
      <span className={cn(
        "text-xs font-semibold",
        color === "primary" ? "text-[var(--color-primary)]" : "text-[var(--color-on-surface-variant)]",
      )}>
        {children}
      </span>
    </div>
  );
}

function TableOption({
  selected,
  onClick,
  label,
  comboNames,
  sublabel,
  capacity,
  indicator,
  hint,
}: {
  selected: boolean;
  onClick: () => void;
  label: string;
  comboNames?: string[];
  sublabel?: string;
  capacity?: string;
  indicator?: "green" | "yellow" | "warning" | "red";
  hint?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "w-full text-left px-2.5 py-2.5 min-h-11 rounded-md text-xs transition-colors flex items-start gap-2 group",
        selected
          ? "bg-[var(--color-primary)]/8"
          : "hover:bg-[var(--color-surface-container)]",
      )}
    >
      {/* Selection indicator */}
      <div className={cn(
        "w-4 h-4 rounded-full border flex items-center justify-center flex-shrink-0 mt-0.5 transition-colors",
        selected
          ? "border-[var(--color-primary)] bg-[var(--color-primary)]"
          : "border-[var(--color-outline-variant)] group-hover:border-[var(--color-outline)]",
      )}>
        {selected && <Check className="w-2.5 h-2.5 text-white" />}
      </div>

      {/* Content */}
      <div className="flex-1 min-w-0">
        {comboNames ? (
          <div className="flex items-start gap-1.5">
            <Link2 className="w-3 h-3 text-[var(--color-primary)] flex-shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              {comboNames.map((name, i) => (
                <span key={i} className="font-medium text-[var(--color-on-surface)]">
                  {i > 0 && <span className="text-[var(--color-outline)] mx-0.5">+</span>}
                  {name}
                </span>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-1.5">
            <span className="font-medium truncate text-[var(--color-on-surface)]">
              {label}
            </span>
          </div>
        )}
        <div className="flex items-center gap-1.5 mt-0.5">
          {sublabel && (
            <p className="text-[var(--color-on-surface-variant)] truncate">
              {sublabel}
            </p>
          )}
          {capacity && (
            <span className={cn(
              "font-medium whitespace-nowrap",
              indicator === "red"
                ? "text-[var(--color-error)]"
                : indicator === "yellow" || indicator === "warning"
                  ? "text-[var(--color-warning,#7a5d00)]"
                  : "text-[var(--color-on-surface-variant)]",
            )}>
              · {capacity}
            </span>
          )}
          {indicator === "green" && (
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--color-status-confirmed,#2e7d32)] flex-shrink-0" />
          )}
          {indicator === "warning" && (
            <AlertTriangle className="w-3 h-3 text-[var(--color-warning,#e6a700)] flex-shrink-0" />
          )}
        </div>
        {hint && (
          <p className={cn(
            "mt-0.5",
            indicator === "red" ? "text-[var(--color-error)]" : "text-[var(--color-warning,#7a5d00)]",
          )}>
            {hint}
          </p>
        )}
      </div>
    </button>
  );
}
