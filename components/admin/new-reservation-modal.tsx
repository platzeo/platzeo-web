"use client";

/**
 * The form for a booking on the phone: how many, when, who. Everything else
 * sits behind "Mehr". Enter saves, and the form is empty again for the next
 * call.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Input, Select } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/components/access-provider";
import { useAdminStore } from "@/lib/store";
import { api, type FoundGuest } from "@/lib/api";
import { adminErrorMessage } from "@/lib/admin-errors";
import { todayStr } from "@/lib/dates";
import { splitGuestText } from "@/lib/guest-text";
import { splitName } from "@/lib/import/values";
import { allDayTimes, defaultEntryTime } from "@/lib/staff-entry-warnings";
import type { ReservationStatus } from "@/lib/types";
import { cn } from "@/lib/utils";
import { OCCASIONS, germanDate, personsLabel, tableNames } from "@/components/admin/reservation-format";
import { REPEAT_OPTIONS, outcomeText } from "@/components/admin/series-text";
import { GuestField } from "@/components/admin/guest-field";
import { EntryWarnings, useEntryWarnings } from "./entry-warnings";
import { TablePicker, useTableAvailability } from "./table-picker";
import { TagFilter } from "./tag-filter";

const STATUS_OPTIONS = [
  { value: "confirmed", label: "Bestätigt" },
  { value: "pending", label: "Anfrage (unbestätigt)" },
];

/** Staff can enter parties far above the online limit (a wedding, a bus). */
const MAX_STAFF_PARTY = 200;
const FIELD = "min-h-11 text-base pointer-fine:text-sm";
const LINK = "min-h-11 pointer-fine:min-h-0 text-sm font-medium text-[var(--color-primary)] underline underline-offset-2";
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function emptyForm(date: string, time: string, tableId = "") {
  return {
    date,
    time,
    partySize: 2,
    /** What stands in the field "Gast". */
    guest: "",
    /** The part that is missing there: the number to a name, the name to a number. */
    rest: "",
    /** With a known guest: the number for this booking, theirs to begin with. */
    phone: "",
    email: "",
    areaId: "",
    tableId,
    combinedTableIds: tableId ? [tableId] : ([] as string[]),
    requiredTagIds: [] as string[],
    occasion: "",
    notes: "",
    status: "confirmed" as ReservationStatus,
    /** Every so many weeks; "" for once. */
    repeat: "",
    until: "",
  };
}

type Problem = { field: "party" | "date" | "time" | "guest" | "rest" | "email"; text: string };

export function NewReservationModal() {
  const { modal, closeModal, addReservation, restaurant, viewedDate, tables, areas, tags } = useAdminStore();
  const { can } = useAccess();
  const open = modal.type === "new-reservation" && !modal.walkIn;
  const preset = open ? modal : null;

  // The restaurant's today, not the browser's.
  const today = todayStr();
  const slotInterval = restaurant?.slotIntervalMinutes ?? 30;
  // Every time of the day: staff also enter the breakfast group at 08:00
  // and the late table at 23:45, whatever the online booking offers.
  const timeSlots = useMemo(() => allDayTimes(slotInterval), [slotInterval]);

  const [form, setForm] = useState(() => emptyForm(today, "18:00"));
  const [picked, setPicked] = useState<FoundGuest | null>(null);
  const [more, setMore] = useState(false);
  /** The field for the missing number or name is on screen. */
  const [asksRest, setAsksRest] = useState(false);
  const [notifyGuest, setNotifyGuest] = useState(true);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /** The entry before this one, said while the form is ready for the next. */
  const [done, setDone] = useState<string | null>(null);
  /** The address belongs to this guest already. */
  const [owner, setOwner] = useState<FoundGuest | null>(null);
  /** Why the typed number of persons is refused (components/ui/number-input.tsx). */
  const [partyProblem, setPartyProblem] = useState<string | null>(null);

  const formId = useId();
  const partyRef = useRef<HTMLDivElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLInputElement>(null);
  const guestRef = useRef<HTMLInputElement>(null);
  const restRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);

  function start(date: string, time?: string, tableId?: string) {
    setForm(emptyForm(date, time ?? defaultEntryTime(timeSlots, date, "18:00"), tableId));
    setPicked(null);
    setMore(!!tableId);
    setAsksRest(false);
    setNotifyGuest(true);
    setProblem(null);
    setSubmitError(null);
    setOwner(null);
    // With a keyboard the first number can be typed at once. On a phone the
    // screen keyboard would cover the form before anybody has read it.
    if (window.matchMedia("(pointer: fine)").matches) {
      window.requestAnimationFrame(() => partyRef.current?.querySelector("input")?.select());
    }
  }

  // The day the page behind the dialog shows, unless that day is over:
  // somebody looking at tomorrow's list takes a booking for tomorrow.
  const startDate = viewedDate && viewedDate > today ? viewedDate : today;
  useEffect(() => {
    if (!preset) return;
    setDone(null);
    setSubmitting(false);
    start(preset.date ?? startDate, preset.time, preset.tableId);
    // Read when the dialog opens; the page behind it cannot change meanwhile.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset]);

  function set(changes: Partial<ReturnType<typeof emptyForm>>) {
    setForm((f) => ({ ...f, ...changes }));
    setProblem(null);
    setSubmitError(null);
  }

  // ── The guest ─────────────────────────────────────────────────────
  const typed = splitGuestText(form.guest);
  const missing = picked || !form.guest.trim() ? null : !typed.phone ? "phone" : !typed.name ? "name" : null;
  const showsRest = asksRest && missing !== null;
  const email = form.email.trim();
  const mailAddress = picked ? picked.email : email;
  const sendsMail = mailAddress !== "" && form.status !== "seated";

  function pick(guest: FoundGuest | null) {
    setPicked(guest);
    setForm((f) => ({ ...f, phone: guest?.phone ?? "" }));
    setAsksRest(false);
    setOwner(null);
    setProblem(null);
  }

  async function lookUpEmail() {
    setOwner(null);
    if (!can("guests.read") || !EMAIL.test(email)) return;
    const found = await api.admin.findGuests(email).catch(() => []);
    setOwner(found.find((g) => g.email.toLowerCase() === email.toLowerCase()) ?? null);
  }

  // ── The table ─────────────────────────────────────────────────────
  const availability = useTableAvailability({
    active: open,
    date: form.date,
    time: form.time,
    partySize: form.partySize,
  });
  const warnings = useEntryWarnings({
    active: open,
    date: form.date,
    time: form.time,
    partySize: form.partySize,
    startLimit: availability.startLimit,
  });
  const fitting = availability.tables.filter(
    (t) => t.fitsPartySize && t.status !== "maintenance" && (!form.areaId || t.areaId === form.areaId),
  );
  const noneFree =
    !form.tableId && !availability.loading && availability.tables.length > 0 && fitting.every((t) => t.isBooked);
  const combination = noneFree
    ? availability.combinations.find(
        (c) =>
          c.fitsPartySize &&
          !c.isBooked &&
          (!form.areaId || c.tableIds.every((id) => availability.tables.find((t) => t.id === id)?.areaId === form.areaId)),
      )
    : undefined;

  // ── Saving ────────────────────────────────────────────────────────
  function refuse(field: Problem["field"], text: string, element?: HTMLElement | null) {
    setProblem({ field, text });
    element?.focus();
  }

  async function submit() {
    if (submitting) return;
    if (partyProblem) return refuse("party", partyProblem, partyRef.current?.querySelector("input"));
    if (!form.date) return refuse("date", "Bitte ein Datum angeben");
    if (!/^\d{2}:\d{2}$/.test(form.time)) return refuse("time", "Bitte eine Uhrzeit angeben");
    if (!picked) {
      // Until there is a guest, Enter leads on to the next field.
      if (!form.guest.trim()) {
        const at = document.activeElement;
        const steps = [partyRef.current?.querySelector("input"), dateRef.current, timeRef.current];
        const step = steps.findIndex((field) => field === at);
        if (step === 0 || step === 1) return steps[step + 1]?.focus();
        if (at !== guestRef.current) return guestRef.current?.focus();
        return refuse("guest", "Bitte den Gast angeben", guestRef.current);
      }
      if (email && !EMAIL.test(email)) {
        setMore(true);
        return refuse("email", "E-Mail-Adresse ist ungültig", emailRef.current);
      }
      if (missing && !(missing === "phone" && email)) {
        if (!showsRest) {
          setAsksRest(true);
          window.requestAnimationFrame(() => restRef.current?.focus());
          return;
        }
        if (missing === "name" && !form.rest.trim()) return refuse("rest", "Bitte den Namen angeben", restRef.current);
        if (missing === "phone" && form.rest.replace(/\D/g, "").length < 5) {
          return refuse("rest", "Bitte die Telefonnummer angeben", restRef.current);
        }
      } else if (!missing && !email && typed.phone.replace(/\D/g, "").length < 5) {
        return refuse("guest", "Die Telefonnummer ist zu kurz", guestRef.current);
      }
    }

    setSubmitError(null);
    setSubmitting(true);
    setDone(null);
    const name = splitName(missing === "name" ? form.rest : typed.name);
    try {
      const created = await addReservation({
        date: form.date,
        time: form.time,
        partySize: form.partySize,
        ...(picked
          ? { guestId: picked.id, phone: form.phone.trim() }
          : { ...name, email, phone: (missing === "phone" ? form.rest : typed.phone).trim() }),
        tableId: form.tableId || undefined,
        combinedTableIds: form.combinedTableIds.length > 1 ? form.combinedTableIds : undefined,
        requiredTagIds: form.requiredTagIds,
        areaId: form.areaId,
        source: "phone",
        occasion: form.occasion,
        notes: form.notes.trim(),
        status: form.status,
        repeat: form.repeat ? { intervalWeeks: Number(form.repeat), until: form.until || null } : undefined,
        notifyGuest: sendsMail ? notifyGuest : undefined,
      });
      const guest = [created.guest?.firstName, created.guest?.lastName].filter(Boolean).join(" ") || "Gast";
      const table = tableNames(
        { tableId: created.tableId ?? undefined, combinedTableIds: created.combinedTableIds ?? [], table: undefined },
        tables,
      );
      setDone(
        `${guest}, ${germanDate(form.date)}, ${form.time} Uhr, ${personsLabel(form.partySize)}, ${
          table ? `Tisch ${table}` : "ohne Tisch"
        } angelegt.${created.series ? ` Mit den folgenden sind es ${created.series.count} Termine.` : ""}${
          sendsMail && notifyGuest ? " Der Gast erhält eine E-Mail." : ""
        }${created.series ? `\n${outcomeText(created.series)}` : ""}`.trim(),
      );
      start(startDate);
    } catch (err) {
      setSubmitError(adminErrorMessage(err, "Die Reservierung konnte nicht angelegt werden."));
    } finally {
      setSubmitting(false);
    }
  }

  const errorAt = (field: Problem["field"]) => (problem?.field === field ? problem.text : undefined);
  const partyMessage = partyProblem ?? errorAt("party");
  const stepper =
    "w-11 h-11 flex-shrink-0 rounded-md bg-[var(--color-surface-container)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)] transition-colors text-lg font-medium leading-none flex items-center justify-center";

  return (
    <Modal
      open={open}
      onClose={closeModal}
      title="Neue Reservierung anlegen"
      className="max-w-xl"
      dirty={!submitting && (form.guest !== "" || form.email !== "" || form.notes !== "")}
      error={submitError}
      footer={
        <>
          <p role="status" className={cn("text-sm text-[var(--color-on-surface)] whitespace-pre-line", done && "pb-3")}>
            {done}
          </p>
          <div className="flex gap-3">
            <Button variant="secondary" onClick={closeModal} className="flex-1 h-11" disabled={submitting}>
              {done ? "Fertig" : "Abbrechen"}
            </Button>
            <Button type="submit" form={formId} className="flex-1 h-11 px-2 whitespace-nowrap" disabled={submitting}>
              {submitting ? "Wird angelegt…" : "Reservierung anlegen"}
            </Button>
          </div>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="grid grid-cols-2 sm:grid-cols-[auto_1fr_1fr] gap-x-5 gap-y-4 items-start">
          <div ref={partyRef} className="flex flex-col gap-1 col-span-2 sm:col-span-1">
            <label htmlFor="new-reservation-party" className="text-sm font-medium text-[var(--color-on-surface-variant)]">
              Personen
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                tabIndex={-1}
                aria-label="Eine Person weniger"
                onClick={() => set({ partySize: Math.max(1, form.partySize - 1) })}
                className={stepper}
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
                onChange={(partySize) => set({ partySize })}
                onProblem={setPartyProblem}
                onFocus={(e) => e.target.select()}
                aria-describedby={partyMessage ? "new-reservation-party-error" : undefined}
                className="input-underline w-14 h-11 text-center font-display font-semibold text-base text-[var(--color-on-surface)] bg-transparent"
              />
              <button
                type="button"
                tabIndex={-1}
                aria-label="Eine Person mehr"
                onClick={() => set({ partySize: Math.min(MAX_STAFF_PARTY, form.partySize + 1) })}
                className={stepper}
              >
                +
              </button>
            </div>
            {partyMessage && (
              <p id="new-reservation-party-error" className="text-xs text-[var(--color-error)] mt-0.5 sm:max-w-[10rem]">
                {partyMessage}
              </p>
            )}
          </div>
          <Input
            ref={dateRef}
            label="Datum"
            id="new-reservation-date"
            type="date"
            value={form.date}
            onChange={(e) => set({ date: e.target.value })}
            error={errorAt("date")}
            className={FIELD}
          />
          <Input
            ref={timeRef}
            label="Uhrzeit"
            id="new-reservation-time"
            type="time"
            value={form.time}
            onChange={(e) => set({ time: e.target.value.slice(0, 5) })}
            error={errorAt("time")}
            className={FIELD}
          />
        </div>

        {/* Closed day, outside the opening hours, in the past: said, not refused */}
        <EntryWarnings warnings={warnings} action="Sie können die Reservierung trotzdem anlegen." />

        {noneFree && (
          <div className="text-sm text-[var(--color-on-surface)]">
            <p>
              {fitting.length > 0
                ? `Um ${form.time} Uhr ist kein passender Tisch frei.`
                : `Für ${personsLabel(form.partySize)} gibt es keinen einzelnen Tisch. Die Reservierung wird ohne Tisch angelegt.`}
            </p>
            <div className="flex flex-wrap gap-x-5">
              {combination && (
                <button
                  type="button"
                  className={LINK}
                  onClick={() => set({ tableId: combination.tableIds[0], combinedTableIds: combination.tableIds })}
                >
                  {combination.names.join(" + ")} nehmen
                </button>
              )}
              {fitting.length > 0 && availability.nextAvailableTime && (
                <button type="button" className={LINK} onClick={() => set({ time: availability.nextAvailableTime! })}>
                  Um {availability.nextAvailableTime} Uhr
                </button>
              )}
            </div>
          </div>
        )}

        <GuestField
          id="new-reservation-guest"
          inputRef={guestRef}
          text={form.guest}
          onText={(guest) => set({ guest })}
          picked={picked}
          onPick={pick}
          error={errorAt("guest")}
        />
        {picked && (
          <Input
            label="Telefon für diese Reservierung"
            id="new-reservation-phone"
            type="tel"
            autoComplete="off"
            maxLength={50}
            value={form.phone}
            onChange={(e) => set({ phone: e.target.value })}
            className={FIELD}
          />
        )}
        {showsRest && (
          <Input
            ref={restRef}
            label={missing === "phone" ? "Telefon" : "Name"}
            id="new-reservation-rest"
            type={missing === "phone" ? "tel" : "text"}
            autoComplete="off"
            value={form.rest}
            onChange={(e) => set({ rest: e.target.value })}
            error={errorAt("rest")}
            className={FIELD}
          />
        )}

        {more ? (
          <>
            {!picked && (
              <div>
                <Input
                  ref={emailRef}
                  label="E-Mail"
                  id="new-reservation-email"
                  type="email"
                  autoComplete="off"
                  value={form.email}
                  onChange={(e) => {
                    set({ email: e.target.value });
                    setOwner(null);
                  }}
                  onBlur={() => void lookUpEmail()}
                  error={errorAt("email")}
                  className={FIELD}
                />
                {owner && (
                  <button type="button" className={cn(LINK, "mt-1")} onClick={() => pick(owner)}>
                    Gehört zu {owner.firstName} {owner.lastName}, diesen Gast nehmen
                  </button>
                )}
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-4">
              <TablePicker
                label="Tisch"
                value={form.tableId}
                combinedTableIds={form.combinedTableIds}
                onChange={(tableId, combinedTableIds) => set({ tableId, combinedTableIds: tableId ? combinedTableIds : [] })}
                date={form.date}
                time={form.time}
                partySize={form.partySize}
              />
              {areas.length > 1 && !form.tableId && (
                <Select
                  label="Bereich"
                  id="new-reservation-area"
                  value={form.areaId}
                  onChange={(e) => set({ areaId: e.target.value })}
                  options={[{ value: "", label: "Alle" }, ...areas.map((a) => ({ value: a.id, label: a.name }))]}
                  className={FIELD}
                />
              )}
              <Select
                label="Anlass"
                id="new-reservation-occasion"
                value={form.occasion}
                onChange={(e) => set({ occasion: e.target.value })}
                options={OCCASIONS}
                className={FIELD}
              />
              {!form.repeat && (
                <Select
                  label="Status"
                  id="new-reservation-status"
                  value={form.status}
                  onChange={(e) => set({ status: e.target.value as ReservationStatus })}
                  options={STATUS_OPTIONS}
                  className={FIELD}
                />
              )}
              <Select
                label="Wiederholen"
                id="new-reservation-repeat"
                value={form.repeat}
                onChange={(e) => set({ repeat: e.target.value, status: "confirmed" })}
                options={REPEAT_OPTIONS}
                className={FIELD}
              />
              {form.repeat && (
                <Input
                  label="Bis (leer für ohne Ende)"
                  id="new-reservation-until"
                  type="date"
                  min={form.date}
                  value={form.until}
                  onChange={(e) => set({ until: e.target.value })}
                  className={FIELD}
                />
              )}
            </div>
            {tags.length > 0 && !form.tableId && (
              <TagFilter
                selectedTagIds={form.requiredTagIds}
                onChange={(requiredTagIds) => set({ requiredTagIds })}
                label="Tisch mit"
                compact
              />
            )}
            <div className="flex flex-col gap-1">
              <label htmlFor="new-reservation-notes" className="text-sm font-medium text-[var(--color-on-surface-variant)]">
                Notiz
              </label>
              <textarea
                id="new-reservation-notes"
                value={form.notes}
                maxLength={2000}
                onChange={(e) => set({ notes: e.target.value })}
                rows={2}
                className="input-underline w-full py-2 text-base pointer-fine:text-sm text-[var(--color-on-surface)] resize-none"
              />
            </div>
            {sendsMail && (
              <label className="flex items-center gap-3 text-sm text-[var(--color-on-surface)] min-h-11 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifyGuest}
                  onChange={(e) => setNotifyGuest(e.target.checked)}
                  className="w-5 h-5 accent-[var(--color-primary)]"
                />
                Bestätigung per E-Mail senden
              </label>
            )}
          </>
        ) : (
          <button
            type="button"
            aria-expanded={false}
            onClick={() => setMore(true)}
            className="self-start inline-flex items-center gap-1 min-h-11 text-sm font-medium text-[var(--color-primary)]"
          >
            Mehr
            <ChevronDown className="w-4 h-4" aria-hidden />
          </button>
        )}
      </form>
    </Modal>
  );
}
