"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Check, Loader2, Pencil, Plus, Printer, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Input, Select } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { parseNumberInput } from "@/lib/number-input";
import { api, ApiError } from "@/lib/api";
import { adminErrorMessage } from "@/lib/admin-errors";
import { useAdminStore } from "@/lib/store";
import { StaleLine } from "@/components/admin/stale-line";
import { PaymentModal } from "@/components/admin/payment-modal";
import { useAccess } from "@/components/access-provider";
import { formatCents } from "@/lib/payments/guarantee";
import { paymentWords } from "@/lib/payments/words";
import type { RefundProgress } from "@/lib/tickets/call-off";
import { signedUpPersons } from "@/lib/event-rules";
import {
  type EventRow,
  type SignupRow,
  SIGNUP_STATUS_LABEL,
  formatEventTime,
  formatTime,
  persons,
  seatsLine,
  signupsWord,
} from "../_lib/events";

type Status = SignupRow["status"];

/** A question the dialog asks before it changes something. */
type Question =
  | { kind: "cancel"; signup: SignupRow; notify: boolean; keep: boolean }
  | { kind: "delete"; signup: SignupRow }
  | { kind: "overCapacity"; signup: SignupRow; status: Status; total: number; capacity: number };

const fullName = (s: Pick<SignupRow, "firstName" | "lastName">) => `${s.firstName} ${s.lastName}`.trim();
const hasAddress = (s: Pick<SignupRow, "email">) => s.email.trim().includes("@");

const isPaying = (s: SignupRow) => s.status === "pending" && s.waitingFor === "payment";
/** Paid online and not given back in full. */
const paidOf = (s: SignupRow) => (s.payment?.kind === "ticket" ? s.payment.paid - s.payment.refunded : 0);
/** After the deadline the restaurant decides whether the money goes back. */
const isLate = (s: SignupRow) => !!s.payment?.freeUntil && Date.parse(s.payment.freeUntil) < Date.now();

/** Persons of one sign-up, as the server takes them (eventStaffSignupSchema). */
const PARTY_RULE = { min: 1, max: 500, required: true } as const;

const EMPTY_ENTRY = {
  firstName: "",
  lastName: "",
  partySize: "2",
  email: "",
  phone: "",
  notes: "",
  notifyGuest: true,
};

const keepMoney = (keep: boolean, onChange: (keep: boolean) => void) => (
  <label className="flex items-start gap-2 text-sm cursor-pointer min-h-11 pointer-fine:min-h-0 py-2 pointer-fine:py-0">
    <input type="checkbox" className="mt-0.5" checked={keep} onChange={(e) => onChange(e.target.checked)} />
    <span>Das Geld behalten</span>
  </label>
);

/**
 * The sign-ups of one event: who comes with how many persons, against the
 * capacity. Staff with the permission change a status, enter a sign-up taken
 * by phone and remove one. Every change that the guest should know about
 * says so before it happens.
 */
export function SignupsDialog({
  event,
  canManage,
  archived = false,
  onClose,
  onChanged,
}: {
  event: EventRow;
  canManage: boolean;
  /** In an archived restaurant a sign-up is changed or cancelled, never entered or deleted. */
  archived?: boolean;
  onClose: () => void;
  /** Something changed: the list behind the dialog shows counts too. */
  onChanged: () => void;
}) {
  const { showNotice } = useAdminStore();
  const { can, overview } = useAccess();
  const mayPay = can("payments.manage") && overview.via !== "impersonation";
  const [signups, setSignups] = useState<SignupRow[]>([]);
  const [loading, setLoading] = useState(true);
  // `loadError`: the list never arrived. `staleError`: a refresh failed and
  // the list on screen stays.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [staleError, setStaleError] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);
  const loadedRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);
  const [questionError, setQuestionError] = useState<string | null>(null);

  const [adding, setAdding] = useState(false);
  const [entry, setEntry] = useState(EMPTY_ENTRY);
  const [entryErrors, setEntryErrors] = useState<Record<string, string>>({});
  const [entryError, setEntryError] = useState<string | null>(null);
  /** The server said the party does not fit: ask whether to enter it anyway. */
  const [entryFull, setEntryFull] = useState<string | null>(null);
  const entryFormId = useId();

  /** The sign-up whose number of persons is being changed, with the text of the field. */
  const [party, setParty] = useState<{ signup: SignupRow; text: string; full: string | null; keep: boolean } | null>(null);
  const [payment, setPayment] = useState<SignupRow | null>(null);
  const [refunds, setRefunds] = useState<RefundProgress | null>(null);
  const [partyError, setPartyError] = useState<string | null>(null);
  const partyFormId = useId();

  const load = useCallback(async () => {
    try {
      const [rows, progress] = await Promise.all([
        api.admin.listEventSignups(event.id),
        event.cancelledAt ? api.admin.getEventRefunds(event.id) : null,
      ]);
      setSignups(rows);
      setRefunds(progress);
      loadedRef.current = true;
      setLoadError(null);
      setStaleError(null);
    } catch (err) {
      if (loadedRef.current) {
        setStaleError(adminErrorMessage(err, "Die Anmeldungen konnten nicht aktualisiert werden."));
      } else {
        setLoadError(adminErrorMessage(err, "Die Anmeldungen konnten nicht geladen werden."));
      }
    } finally {
      setLoading(false);
    }
  }, [event.id, event.cancelledAt]);

  useEffect(() => {
    load();
  }, [load]);

  // Called off: Stripe takes the refunds one after the other.
  const sending = !!refunds && refunds.done + refunds.failed.length < refunds.total;
  useEffect(() => {
    if (!sending) return;
    const timer = setInterval(() => void load(), 5000);
    return () => clearInterval(timer);
  }, [sending, load]);

  async function sendAgain(row: RefundProgress["failed"][number]) {
    setBusy(true);
    try {
      await api.admin.refundPayment(row.paymentId, { amount: row.amount, refunded: row.refunded });
    } catch (err) {
      showNotice({ tone: "error", text: adminErrorMessage(err) });
    } finally {
      setBusy(false);
      await load();
    }
  }

  async function setArrived(s: SignupRow, arrived: boolean) {
    setBusy(true);
    try {
      await api.admin.updateEventSignup(event.id, s.id, { arrived });
      await load();
    } catch (err) {
      showNotice({ tone: "error", text: adminErrorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  const refresh = useCallback(async () => {
    await load();
    onChanged();
  }, [load, onChanged]);

  const active = signups.filter((s) => s.status !== "cancelled");
  const taken = signedUpPersons(signups);
  const capacity = event.signupCapacity;
  const over = capacity != null && taken > capacity;

  async function changeStatus(
    s: SignupRow,
    status: Status,
    options: { force?: boolean; notifyGuest?: boolean; keepPayment?: boolean } = {},
  ) {
    setBusy(true);
    setQuestionError(null);
    try {
      const updated = await api.admin.updateEventSignup(event.id, s.id, { status, ...options });
      setQuestion(null);
      const told = updated?.guestNotified ? " Der Gast wurde per E-Mail benachrichtigt." : "";
      showNotice({
        text:
          status === "cancelled"
            ? `Anmeldung von ${fullName(s)} storniert.${told}`
            : status === "confirmed"
              ? `Anmeldung von ${fullName(s)} bestätigt.${told}`
              : `Anmeldung von ${fullName(s)} auf „Offen“ gesetzt.${told}`,
      });
      await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.code === "EVENT_FULL" && !options.force) {
        const before = Number(err.body.persons ?? taken);
        const cap = Number(err.body.capacity ?? capacity ?? 0);
        setQuestion({ kind: "overCapacity", signup: s, status, total: before + s.partySize, capacity: cap });
      } else if (question) {
        setQuestionError(adminErrorMessage(err));
      } else {
        showNotice({ tone: "error", text: adminErrorMessage(err) });
      }
    } finally {
      setBusy(false);
    }
  }

  function requestStatus(s: SignupRow, status: Status) {
    if (status === s.status) return;
    // Cancelling is the one change a guest has to hear about: ask first.
    if (status === "cancelled") {
      setQuestionError(null);
      setQuestion({ kind: "cancel", signup: s, notify: true, keep: false });
      return;
    }
    void changeStatus(s, status);
  }

  async function removeSignup(s: SignupRow) {
    setBusy(true);
    setQuestionError(null);
    try {
      await api.admin.deleteEventSignup(event.id, s.id);
      setQuestion(null);
      showNotice({ text: `Anmeldung von ${fullName(s)} gelöscht.` });
      await refresh();
    } catch (err) {
      setQuestionError(adminErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  /**
   * Another number of persons for a sign-up (the guest called). More persons
   * than seats are refused by the server with the numbers; `force` is the
   * answer to "Trotzdem speichern?".
   */
  async function saveParty(force: boolean) {
    if (!party || busy) return;
    const parsed = parseNumberInput(party.text, PARTY_RULE);
    if (!parsed.ok || parsed.value == null) return; // the sentence stands at the field
    const partySize = parsed.value;
    if (partySize === party.signup.partySize) {
      setParty(null);
      return;
    }
    setBusy(true);
    setPartyError(null);
    try {
      await api.admin.updateEventSignup(event.id, party.signup.id, {
        partySize,
        ...(force ? { force: true } : {}),
        ...(party.keep ? { keepPayment: true } : {}),
      });
      setParty(null);
      showNotice({ text: `Anmeldung von ${fullName(party.signup)} auf ${persons(partySize)} geändert.` });
      await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.code === "EVENT_FULL" && !force) {
        setParty({ ...party, full: err.message });
      } else if (err instanceof ApiError && err.fieldErrors?.partySize) {
        setPartyError(err.fieldErrors.partySize);
      } else {
        setPartyError(adminErrorMessage(err));
      }
    } finally {
      setBusy(false);
    }
  }

  function openEntry() {
    setEntry(EMPTY_ENTRY);
    setEntryErrors({});
    setEntryError(null);
    setEntryFull(null);
    setAdding(true);
  }

  const setEntryField = <K extends keyof typeof EMPTY_ENTRY>(key: K, value: (typeof EMPTY_ENTRY)[K]) => {
    setEntry((f) => ({ ...f, [key]: value }));
    setEntryFull(null);
    setEntryErrors((e) => {
      if (!e[key]) return e;
      const rest = { ...e };
      delete rest[key];
      return rest;
    });
  };

  async function submitEntry(force: boolean) {
    if (busy) return;
    const found: Record<string, string> = {};
    const party = parseNumberInput(entry.partySize, PARTY_RULE);
    const partySize = party.ok && party.value != null ? party.value : 0;
    if (!entry.firstName.trim()) found.firstName = "Bitte geben Sie den Vornamen ein.";
    if (!entry.lastName.trim()) found.lastName = "Bitte geben Sie den Nachnamen ein.";
    if (!party.ok) found.partySize = party.message;
    const email = entry.email.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      found.email = "Bitte eine gültige E-Mail-Adresse eingeben.";
    }
    setEntryErrors(found);
    if (Object.keys(found).length > 0) {
      setEntryError("Bitte prüfen Sie die markierten Felder.");
      return;
    }
    setEntryError(null);
    setBusy(true);
    try {
      const created = await api.admin.createEventSignup(event.id, {
        firstName: entry.firstName.trim(),
        lastName: entry.lastName.trim(),
        partySize,
        email: email || null,
        phone: entry.phone.trim() || null,
        notes: entry.notes.trim() || null,
        notifyGuest: entry.notifyGuest,
        ...(force ? { force: true } : {}),
      });
      setAdding(false);
      showNotice({
        text: `Anmeldung von ${fullName(created)} eingetragen.${
          created?.guestNotified ? " Der Gast hat eine Bestätigung per E-Mail erhalten." : ""
        }`,
      });
      await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.code === "EVENT_FULL") {
        const before = Number(err.body.persons ?? taken);
        const cap = Number(err.body.capacity ?? capacity ?? 0);
        setEntryFull(
          `${err.message} Mit dieser Anmeldung sind es ${before + partySize} von ${cap} ${
            cap === 1 ? "Platz" : "Plätzen"
          }.`,
        );
      } else if (err instanceof ApiError && err.fieldErrors) {
        setEntryErrors(err.fieldErrors);
        setEntryError("Bitte prüfen Sie die markierten Felder.");
      } else {
        setEntryError(adminErrorMessage(err));
      }
    } finally {
      setBusy(false);
    }
  }

  const entryDirty =
    adding &&
    (entry.firstName !== "" || entry.lastName !== "" || entry.email !== "" || entry.phone !== "" || entry.notes !== "");

  return (
    <>
      <Modal open onClose={onClose} title={`Anmeldungen – ${event.title}`} className="max-w-3xl [&_h2]:min-w-0 [&_h2]:[overflow-wrap:anywhere] [&_h2]:hyphens-auto [&_h2~button]:shrink-0">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 mb-4">
          <div className="min-w-0">
            <p className="text-sm text-[var(--color-on-surface-variant)]">
              {formatEventTime(event.startsAt, event.endsAt)}
            </p>
            {!loading && !loadError && (
              <p className="text-sm font-medium text-[var(--color-on-surface)] mt-1" data-testid="signup-total">
                <span className={over ? "text-[var(--color-error)]" : undefined}>
                  {seatsLine(taken, capacity)}
                  {over ? " (überbucht)" : ""}
                </span>
                {active.length > 0 && (
                  <span className="font-normal text-[var(--color-on-surface-variant)]">
                    {" "}
                    · {signupsWord(active.length)}
                  </span>
                )}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {active.length > 0 && (
              <a
                href={`/admin/events/${event.id}/print`}
                target="_blank"
                rel="noopener"
                className="inline-flex h-8 pointer-coarse:h-11 items-center gap-2 rounded-md px-3 text-sm font-medium text-[var(--color-primary)] hover:bg-[var(--color-surface-container-low)]"
              >
                <Printer className="w-3.5 h-3.5" />
                Liste drucken
              </a>
            )}
            {canManage && !archived && !event.cancelledAt && !loading && !loadError && (
              <Button size="sm" variant="secondary" onClick={openEntry} className="pointer-coarse:h-11">
                <Plus className="w-3.5 h-3.5" />
                Anmeldung eintragen
              </Button>
            )}
          </div>
        </div>

        {refunds && refunds.total > 0 && (
          <div className="mb-4 space-y-2 text-sm text-[var(--color-on-surface)]" data-testid="event-refunds" aria-live="polite">
            <p className="flex items-center gap-2 font-medium">
              {sending && <Loader2 className="w-4 h-4 animate-spin" />}
              {`Erstattet: ${refunds.done} von ${refunds.total} Gästen`}
            </p>
            {refunds.failed.length > 0 && (
              <>
                <p className="text-[var(--color-error)]">Diese Erstattungen sind nicht durchgegangen:</p>
                <ul>
                  {refunds.failed.map((row) => (
                    <li key={row.paymentId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1">
                      <span className="min-w-0 [overflow-wrap:anywhere]">{`${row.name}, ${formatCents(row.amount, "de")}`}</span>
                      {mayPay && (
                        <Button size="sm" variant="secondary" className="pointer-coarse:h-11" disabled={busy} onClick={() => void sendAgain(row)}>
                          Noch einmal erstatten
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-10 text-[var(--color-on-surface-variant)]">
            <Loader2 className="w-5 h-5 animate-spin mr-2" />
            Anmeldungen werden geladen…
          </div>
        ) : loadError ? (
          <div role="alert" className="py-6 text-center">
            <p className="text-sm text-[var(--color-error)] mb-3">{loadError}</p>
            <Button
              size="sm"
              variant="secondary"
              className="pointer-coarse:h-11"
              onClick={() => {
                setLoading(true);
                void load();
              }}
            >
              Erneut versuchen
            </Button>
          </div>
        ) : signups.length === 0 ? (
          <p className="text-sm text-[var(--color-on-surface-variant)] py-6 text-center">
            Noch keine Anmeldungen.
          </p>
        ) : (
          <>
          {staleError && (
            <StaleLine
              message={staleError}
              busy={reloading}
              onRetry={() => {
                setReloading(true);
                void load().finally(() => setReloading(false));
              }}
              className="mb-2"
            />
          )}
          <ul className="divide-y divide-[var(--color-surface-container-high)]">
            {signups.map((s) => (
              <li
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3"
                data-testid="signup-row"
              >
                <div className="min-w-0 flex-[1_1_14rem]">
                  <p
                    className={`text-sm font-medium [overflow-wrap:anywhere] ${
                      s.status === "cancelled"
                        ? "text-[var(--color-on-surface-variant)] line-through"
                        : "text-[var(--color-on-surface)]"
                    }`}
                  >
                    {fullName(s)}
                  </p>
                  <p className="text-sm text-[var(--color-on-surface)]">{persons(s.partySize)}</p>
                  {s.payment ? (
                    <button
                      type="button"
                      onClick={() => setPayment(s)}
                      className="block text-left text-sm text-[var(--color-primary)] underline underline-offset-2 pointer-coarse:min-h-11"
                    >
                      {paymentWords(s.payment)}
                    </button>
                  ) : (
                    event.paymentMode === "online" &&
                    s.status !== "cancelled" && <p className="text-sm text-[var(--color-on-surface-variant)]">Zahlt vor Ort</p>
                  )}
                  <p className="text-xs text-[var(--color-on-surface-variant)] [overflow-wrap:anywhere]">
                    {[hasAddress(s) ? s.email : null, s.phone || null].filter(Boolean).join(" · ") ||
                      "Keine Kontaktdaten"}
                  </p>
                  {s.notes && (
                    <p className="text-xs text-[var(--color-on-surface-variant)] mt-1 italic [overflow-wrap:anywhere]">
                      „{s.notes}“
                    </p>
                  )}
                </div>
                {canManage ? (
                  <div className="flex items-center gap-1 shrink-0">
                    {s.status !== "cancelled" && !isPaying(s) && !event.cancelledAt && (
                      <Button
                        size="sm"
                        variant={s.arrivedAt ? "tertiary" : "secondary"}
                        className="h-11 pointer-fine:h-9 mr-2"
                        aria-pressed={s.arrivedAt !== null}
                        aria-label={`${fullName(s)} ist da`}
                        disabled={busy}
                        onClick={() => void setArrived(s, s.arrivedAt === null)}
                      >
                        <Check className={`w-4 h-4${s.arrivedAt ? "" : " opacity-40"}`} />
                        {s.arrivedAt ? `Da seit ${formatTime(s.arrivedAt)}` : "Ist da"}
                      </Button>
                    )}
                    <Select
                      aria-label={`Status der Anmeldung von ${fullName(s)}`}
                      className="h-11 pointer-fine:h-9 pr-2"
                      value={s.status}
                      disabled={busy || !!event.cancelledAt}
                      onChange={(e) => requestStatus(s, e.target.value as Status)}
                      options={[
                        ...(isPaying(s) ? [] : [{ value: "confirmed", label: SIGNUP_STATUS_LABEL.confirmed }]),
                        { value: "pending", label: isPaying(s) ? "Zahlt gerade" : SIGNUP_STATUS_LABEL.pending },
                        { value: "cancelled", label: SIGNUP_STATUS_LABEL.cancelled },
                      ]}
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Personenzahl der Anmeldung von ${fullName(s)} ändern`}
                      title="Personenzahl ändern"
                      className="w-11 h-11 px-0 pointer-fine:w-9 pointer-fine:h-8"
                      disabled={busy || isPaying(s) || !!event.cancelledAt}
                      onClick={() => {
                        setPartyError(null);
                        setParty({ signup: s, text: String(s.partySize), full: null, keep: false });
                      }}
                    >
                      <Pencil className="w-4 h-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Anmeldung von ${fullName(s)} löschen`}
                      title="Anmeldung löschen"
                      className={`w-11 h-11 px-0 pointer-fine:w-9 pointer-fine:h-8${archived ? " hidden" : ""}`}
                      disabled={busy}
                      onClick={() => {
                        setQuestionError(null);
                        setQuestion({ kind: "delete", signup: s });
                      }}
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                ) : (
                  <p className="text-sm text-[var(--color-on-surface-variant)] shrink-0">
                    {isPaying(s) ? "Zahlt gerade" : SIGNUP_STATUS_LABEL[s.status]}
                  </p>
                )}
              </li>
            ))}
          </ul>
          </>
        )}
      </Modal>

      {/* Enter a sign-up taken by phone or at the counter. */}
      <Modal
        open={adding}
        onClose={() => setAdding(false)}
        title="Anmeldung eintragen"
        className="max-w-lg"
        dirty={entryDirty}
        footer={
          <div className="flex flex-wrap items-center justify-end gap-2">
            {(entryError || entryFull) && (
              <p
                role="alert"
                className="basis-full sm:basis-0 sm:flex-1 min-w-0 text-xs leading-4 text-[var(--color-error)]"
              >
                {entryFull ? `${entryFull} Trotzdem eintragen?` : entryError}
              </p>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="pointer-coarse:h-11"
              disabled={busy}
              onClick={() => setAdding(false)}
            >
              Abbrechen
            </Button>
            {entryFull ? (
              <Button
                type="button"
                size="sm"
                className="pointer-coarse:h-11"
                disabled={busy}
                onClick={() => void submitEntry(true)}
              >
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                Trotzdem eintragen
              </Button>
            ) : (
              <Button type="submit" form={entryFormId} size="sm" className="pointer-coarse:h-11" disabled={busy}>
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                Eintragen
              </Button>
            )}
          </div>
        }
      >
        <form
          id={entryFormId}
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submitEntry(false);
          }}
        >
          <p className="text-sm text-[var(--color-on-surface-variant)] [overflow-wrap:anywhere]">
            Für {event.title}. {seatsLine(taken, capacity)}.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              id="su-first"
              label="Vorname"
              value={entry.firstName}
              error={entryErrors.firstName}
              maxLength={100}
              autoComplete="off"
              onChange={(e) => setEntryField("firstName", e.target.value)}
            />
            <Input
              id="su-last"
              label="Nachname"
              value={entry.lastName}
              error={entryErrors.lastName}
              maxLength={100}
              autoComplete="off"
              onChange={(e) => setEntryField("lastName", e.target.value)}
            />
          </div>
          <NumberInput
            id="su-party"
            label="Personen"
            {...PARTY_RULE}
            text={entry.partySize}
            error={entryErrors.partySize}
            onText={(text) => setEntryField("partySize", text)}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              id="su-email"
              type="email"
              inputMode="email"
              label="E-Mail (optional)"
              value={entry.email}
              error={entryErrors.email}
              maxLength={255}
              autoComplete="off"
              autoCapitalize="none"
              onChange={(e) => setEntryField("email", e.target.value)}
            />
            <Input
              id="su-phone"
              type="tel"
              inputMode="tel"
              label="Telefon (optional)"
              value={entry.phone}
              error={entryErrors.phone}
              maxLength={50}
              autoComplete="off"
              onChange={(e) => setEntryField("phone", e.target.value)}
            />
          </div>
          <Input
            id="su-notes"
            label="Notiz (optional)"
            value={entry.notes}
            error={entryErrors.notes}
            maxLength={1000}
            onChange={(e) => setEntryField("notes", e.target.value)}
          />
          {entry.email.trim() !== "" ? (
            <label className="flex items-start gap-2 text-sm cursor-pointer min-h-11 pointer-fine:min-h-0 py-2 pointer-fine:py-0">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={entry.notifyGuest}
                onChange={(e) => setEntryField("notifyGuest", e.target.checked)}
              />
              <span>Bestätigung per E-Mail an den Gast senden</span>
            </label>
          ) : (
            <p className="text-xs text-[var(--color-on-surface-variant)]">
              Ohne E-Mail-Adresse erhält der Gast keine Bestätigung.
            </p>
          )}
        </form>
      </Modal>

      {/* Another number of persons for one sign-up. */}
      <Modal
        open={!!party}
        onClose={() => setParty(null)}
        title="Personenzahl ändern"
        className="max-w-md"
        dirty={!!party && party.text.trim() !== String(party.signup.partySize)}
        error={party?.full ? `${party.full} Trotzdem speichern?` : partyError}
        footer={
          party && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="pointer-coarse:h-11"
                disabled={busy}
                onClick={() => setParty(null)}
              >
                Abbrechen
              </Button>
              {party.full ? (
                <Button
                  type="button"
                  size="sm"
                  className="pointer-coarse:h-11"
                  disabled={busy}
                  onClick={() => void saveParty(true)}
                >
                  {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                  Trotzdem speichern
                </Button>
              ) : (
                <Button type="submit" form={partyFormId} size="sm" className="pointer-coarse:h-11" disabled={busy}>
                  {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                  Speichern
                </Button>
              )}
            </div>
          )
        }
      >
        {party && (
          <form
            id={partyFormId}
            noValidate
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void saveParty(false);
            }}
          >
            <p className="text-sm text-[var(--color-on-surface)] [overflow-wrap:anywhere]">
              Anmeldung von <strong>{fullName(party.signup)}</strong>, bisher {persons(party.signup.partySize)}.
              {capacity != null && party.signup.status !== "cancelled" ? ` ${seatsLine(taken, capacity)}.` : ""}
            </p>
            <NumberInput
              id="su-party-change"
              label="Personen"
              {...PARTY_RULE}
              text={party.text}
              onText={(text) => {
                setPartyError(null);
                setParty({ ...party, text, full: null });
              }}
            />
            {paidOf(party.signup) > 0 ? (
              <>
                <p className="text-xs text-[var(--color-on-surface-variant)]">
                  Bezahlt ist für {persons(party.signup.partySize)}. Was für weniger Personen zu viel bezahlt ist, geht zurück, und der
                  Gast bekommt eine E-Mail. Für mehr Personen tragen Sie bitte eine eigene Anmeldung ein.
                </p>
                {isLate(party.signup) && keepMoney(party.keep, (keep) => setParty({ ...party, keep }))}
              </>
            ) : (
              <p className="text-xs text-[var(--color-on-surface-variant)]">
                Der Gast erhält dabei keine Nachricht.
              </p>
            )}
          </form>
        )}
      </Modal>

      {/* Questions before a change the guest or the capacity is affected by. */}
      <Modal
        open={!!question}
        onClose={() => setQuestion(null)}
        title={
          question?.kind === "cancel"
            ? "Anmeldung stornieren?"
            : question?.kind === "delete"
              ? "Anmeldung löschen?"
              : "Mehr Personen als Plätze"
        }
        className="max-w-md"
        footer={
          question && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="pointer-coarse:h-11"
                disabled={busy}
                onClick={() => setQuestion(null)}
              >
                Zurück
              </Button>
              {question.kind === "cancel" && (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  className="pointer-coarse:h-11"
                  disabled={busy}
                  onClick={() =>
                    void changeStatus(question.signup, "cancelled", { notifyGuest: question.notify, ...(question.keep ? { keepPayment: true } : {}) })
                  }
                >
                  {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                  Anmeldung stornieren
                </Button>
              )}
              {question.kind === "delete" && (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  className="pointer-coarse:h-11"
                  disabled={busy}
                  onClick={() => void removeSignup(question.signup)}
                >
                  {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                  Anmeldung löschen
                </Button>
              )}
              {question.kind === "overCapacity" && (
                <Button
                  type="button"
                  size="sm"
                  className="pointer-coarse:h-11"
                  disabled={busy}
                  onClick={() => void changeStatus(question.signup, question.status, { force: true })}
                >
                  {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                  {question.status === "confirmed" ? "Trotzdem bestätigen" : "Trotzdem aufnehmen"}
                </Button>
              )}
            </div>
          )
        }
      >
        {question?.kind === "cancel" && (
          <div className="space-y-3 text-sm text-[var(--color-on-surface)] [overflow-wrap:anywhere]">
            <p>
              Die Anmeldung von <strong>{fullName(question.signup)}</strong> ({persons(question.signup.partySize)})
              wird storniert, die Plätze werden wieder frei.
              {isPaying(question.signup) && " Der Gast bezahlt gerade. Was schon bezahlt ist, geht zurück."}
              {paidOf(question.signup) > 0 &&
                !isLate(question.signup) &&
                ` Der Gast bekommt ${formatCents(paidOf(question.signup), "de")} zurück.`}
            </p>
            {paidOf(question.signup) > 0 && isLate(question.signup) && (
              <>
                <p>
                  Die Frist für eine Erstattung ist vorbei. {formatCents(paidOf(question.signup), "de")} gehen trotzdem zurück, wenn Sie
                  sie nicht behalten.
                </p>
                {keepMoney(question.keep, (keep) => setQuestion({ ...question, keep }))}
              </>
            )}
            {isPaying(question.signup) ? null : hasAddress(question.signup) ? (
              <label className="flex items-start gap-2 cursor-pointer min-h-11 pointer-fine:min-h-0 py-2 pointer-fine:py-0">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={question.notify}
                  onChange={(e) => setQuestion({ ...question, notify: e.target.checked })}
                />
                <span>
                  Den Gast per E-Mail benachrichtigen ({question.signup.email})
                </span>
              </label>
            ) : (
              <p className="text-[var(--color-on-surface-variant)]">
                Für diese Anmeldung ist keine E-Mail-Adresse hinterlegt. Bitte sagen Sie dem Gast selbst
                Bescheid{question.signup.phone ? ` (${question.signup.phone})` : ""}.
              </p>
            )}
          </div>
        )}
        {question?.kind === "delete" && (
          <div className="space-y-3 text-sm text-[var(--color-on-surface)] [overflow-wrap:anywhere]">
            <p>
              Die Anmeldung von <strong>{fullName(question.signup)}</strong> ({persons(question.signup.partySize)})
              wird entfernt. Das lässt sich nicht rückgängig machen.
            </p>
            {question.signup.status !== "cancelled" && (
              <p className="text-[var(--color-on-surface-variant)]">
                Der Gast erhält dabei keine Nachricht. Wenn er Bescheid bekommen soll, stornieren Sie die
                Anmeldung stattdessen.
              </p>
            )}
          </div>
        )}
        {question?.kind === "overCapacity" && (
          <p className="text-sm text-[var(--color-on-surface)] [overflow-wrap:anywhere]">
            Mit der Anmeldung von <strong>{fullName(question.signup)}</strong> (
            {persons(question.signup.partySize)}) sind es {question.total} von {question.capacity}{" "}
            {question.capacity === 1 ? "Platz" : "Plätzen"}.{" "}
            {question.status === "confirmed" ? "Trotzdem bestätigen?" : "Trotzdem wieder aufnehmen?"}
          </p>
        )}
        {questionError && (
          <p role="alert" className="text-sm text-[var(--color-error)] mt-3">
            {questionError}
          </p>
        )}
      </Modal>

      {payment?.payment && (
        <PaymentModal paymentId={payment.payment.id} title={fullName(payment)} onClose={() => setPayment(null)} onChanged={() => void refresh()} />
      )}
    </>
  );
}
