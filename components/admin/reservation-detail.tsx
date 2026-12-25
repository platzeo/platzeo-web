"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { Pencil } from "lucide-react";
import { Drawer } from "@/components/ui/drawer";
import {
  useAdminStore,
  mapApiReservation,
  type ModalState,
  type ReservationChanges,
  type ReservationUpdateResult,
} from "@/lib/store";
import { StatusLabel } from "@/components/ui/status-label";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { TablePicker, useTableAvailability } from "@/components/admin/table-picker";
import { EntryWarnings, useEntryWarnings } from "@/components/admin/entry-warnings";
import { startLimitWarning, type OnlineLimits } from "@/lib/staff-entry-warnings";
import { useAccess } from "@/components/access-provider";
import { ApiError, api } from "@/lib/api";
import { formatCents } from "@/lib/payments/guarantee";
import type { PaymentDetail } from "@/lib/payments/summary";
import { paymentWords } from "@/lib/payments/words";
import type { AdminReservation } from "@/lib/api-types";
import { adminErrorMessage } from "@/lib/admin-errors";
import { ErrorLine } from "@/components/admin/error-line";
import { outcomeText, repeatLabel } from "@/components/admin/series-text";
import { GuestFacts } from "@/components/admin/guest-facts";
import { ReservationPayment } from "@/components/admin/reservation-payment";
import { GuestMailFailure } from "@/components/admin/guest-mail-failure";
import { todayStr } from "@/lib/dates";
import type { SeriesOutcome } from "@/lib/series";
import type { Reservation, ReservationStatus } from "@/lib/types";
import { phoneKey } from "@/lib/import/values";
import { allowedNextStatuses, specialStatusLabel } from "@/lib/reservation-status";
import {
  OCCASIONS,
  SOURCE_LABELS,
  germanDate,
  guestEmail,
  guestName,
  personsLabel,
  reservationDifferences,
  tableNames,
} from "@/components/admin/reservation-format";
import { cn } from "@/lib/utils";

/* ── Status action config ─────────────────────────────────────────── */
type ActionDef = {
  label: string;
  target: ReservationStatus;
  variant: "primary" | "secondary" | "destructive" | "tertiary";
  /** Asked before the action runs; the guest may get a mail, or it counts against them. */
  confirm?: {
    question: string;
    yes: string;
    /** How the "yes" button looks; destructive unless said otherwise. */
    yesVariant?: "primary" | "secondary" | "destructive";
    /** Offer "Tisch wählen" first: the reservation has no table yet. */
    offerTable?: boolean;
  };
  /** A question about money next to it: keep it, give it back. */
  money?: { label: string; field: "keepPayment" | "refundFee"; checked: boolean };
  /** What the confirmation line says afterwards. */
  done: string;
  /** Not a status like the others: the table was offered to somebody on the waitlist. */
  acceptsOffer?: boolean;
  /** Taking a status back, offered below the forward steps. */
  back?: boolean;
};

const MAIL_NOTE = "Der Gast erhält eine E-Mail.";
const WAITS_FOR_PAYMENT =
  "Zugesagt. Der Gast hat per E-Mail einen Link bekommen, um Karte oder Anzahlung zu hinterlegen. Bis dahin ist der Tisch gehalten.";

function actionsFor(reservation: Reservation, hasMail: boolean): ActionDef[] {
  const mail = hasMail && reservation.source !== "walkin" ? ` ${MAIL_NOTE}` : "";
  if (reservation.waitingFor === "payment") {
    return [
      {
        label: "Stornieren",
        target: "cancelled",
        variant: "destructive",
        confirm: {
          question:
            reservation.payment?.state === "invited"
              ? `Zusage zurücknehmen? Der Tisch wird frei.${mail}`
              : "Der Gast bezahlt gerade. Trotzdem stornieren? Der Tisch wird frei, und was schon bezahlt ist, geht zurück.",
          yes: "Ja, stornieren",
        },
        done: "Reservierung storniert.",
      },
    ];
  }
  switch (reservation.status) {
    case "pending":
      // A table offered to somebody on the waitlist: the guest answers, or
      // staff do it for them after a call.
      if (reservation.offeredUntil) {
        return [
          {
            label: "Für den Gast annehmen",
            target: "confirmed",
            variant: "primary",
            confirm: {
              question: `Hat der Gast zugesagt? Dann ist der Tisch für ihn reserviert.${mail}`,
              yes: "Ja, annehmen",
              yesVariant: "primary",
            },
            done: "Reservierung bestätigt.",
            acceptsOffer: true,
          },
          {
            label: "Angebot zurückziehen",
            target: "cancelled",
            variant: "destructive",
            confirm: { question: `Angebot zurückziehen? Der Gast bleibt auf der Warteliste.${mail}`, yes: "Ja, zurückziehen" },
            done: "Angebot zurückgezogen.",
          },
        ];
      }
      return [
        {
          label: "Bestätigen",
          target: "confirmed",
          variant: "primary",
          // Without a table nothing is held for the guest, and the conflict
          // check has nothing to check: staff decide that knowingly.
          confirm: reservation.tableId
            ? undefined
            : {
                question: `Für diese Anfrage ist noch kein Tisch gewählt. Ohne Tisch wird für den Gast kein Platz freigehalten.${
                  mail ? " Mit der Bestätigung erhält der Gast eine E-Mail." : ""
                }`,
                yes: "Ohne Tisch bestätigen",
                yesVariant: "secondary",
                offerTable: true,
              },
          done: reservation.tableId ? "Reservierung bestätigt." : "Reservierung ohne Tisch bestätigt.",
        },
        {
          label: "Ablehnen",
          target: "cancelled",
          variant: "destructive",
          confirm: { question: `Anfrage ablehnen?${mail}`, yes: "Ja, ablehnen" },
          done: "Anfrage abgelehnt.",
        },
      ];
    case "confirmed":
      return [
        { label: "Gast erschienen", target: "seated", variant: "primary", done: "Gast ist am Tisch." },
        {
          label: "No-Show markieren",
          target: "no_show",
          variant: "destructive",
          confirm: {
            question: "Als No-Show markieren? Das wird beim Gast gezählt.",
            yes: "Ja, No-Show",
          },
          done: "Als No-Show markiert.",
        },
        {
          label: "Stornieren",
          target: "cancelled",
          variant: "secondary",
          confirm: { question: `Reservierung stornieren?${mail}`, yes: "Ja, stornieren" },
          done: "Reservierung storniert.",
        },
      ];
    case "seated":
      return [
        { label: "Abschließen", target: "completed", variant: "primary", done: "Besuch abgeschlossen. Der Tisch ist frei." },
        { label: "Platzierung zurücknehmen", target: "confirmed", variant: "tertiary", done: "Platzierung zurückgenommen.", back: true },
      ];
    case "completed":
      return [
        { label: "Abschluss zurücknehmen", target: "seated", variant: "tertiary", done: "Der Gast sitzt wieder am Tisch.", back: true },
      ];
    case "cancelled":
      // A declined request was never a reservation: its way back leads to
      // an open request, not to a confirmed booking.
      if (reservation.declined) {
        return [
          {
            label: "Ablehnung zurücknehmen",
            target: "pending",
            variant: "tertiary",
            confirm: {
              question: `Ablehnung zurücknehmen? Die Anfrage ist dann wieder offen.${mail}`,
              yes: "Ja, zurücknehmen",
            },
            done: "Die Anfrage ist wieder offen.",
            back: true,
          },
        ];
      }
      // The same for a request the guest cancelled, or that ran out,
      // before anybody confirmed it: it has no table and no "yes".
      if (reservation.withdrawn) {
        return [
          {
            label: "Stornierung zurücknehmen",
            target: "pending",
            variant: "tertiary",
            confirm: {
              question: `Stornierung zurücknehmen? Die Anfrage ist dann wieder offen.${mail}`,
              yes: "Ja, zurücknehmen",
            },
            done: "Die Anfrage ist wieder offen.",
            back: true,
          },
        ];
      }
      return [
        {
          label: "Stornierung zurücknehmen",
          target: "confirmed",
          variant: "tertiary",
          confirm: { question: `Reservierung wieder aktivieren?${mail}`, yes: "Ja, aktivieren" },
          done: "Reservierung ist wieder bestätigt.",
          back: true,
        },
      ];
    case "no_show":
      return [
        { label: "No-Show zurücknehmen", target: "confirmed", variant: "tertiary", done: "No-Show zurückgenommen.", back: true },
      ];
  }
}

/**
 * The same step with what it means for a card, a deposit or a collected fee.
 * Marking a no-show asks nothing about money.
 */
function withMoney(action: ActionDef, payment: PaymentDetail | null, mayPay: boolean): ActionDef {
  if (!payment) return action;
  const amount = formatCents(payment.kind === "deposit" ? payment.paid - payment.refunded : payment.amount, "de");
  if (action.target === "cancelled" && action.confirm && (payment.state === "card" || payment.state === "deposit")) {
    const back = payment.kind === "card" ? "Die hinterlegte Karte wird gelöscht." : `Der Gast bekommt ${amount} zurück.`;
    if (!payment.late) return { ...action, confirm: { ...action.confirm, question: `${action.confirm.question} ${back}` } };
    return {
      ...action,
      confirm: { ...action.confirm, question: `${action.confirm.question} Die kostenlose Frist ist abgelaufen.` },
      money: {
        field: "keepPayment",
        checked: false,
        label: payment.kind === "card" ? `Der Gast hat selbst abgesagt: Karte behalten, bis ${amount} möglich` : `Der Gast hat selbst abgesagt: ${amount} behalten`,
      },
    };
  }
  const fee = formatCents(payment.paid - payment.refunded, "de");
  const collected = payment.kind === "card" && payment.paid > payment.refunded;
  if (action.target === "cancelled" && action.confirm && collected) {
    const then = mayPay ? `Die eingezogene Gebühr von ${fee} geht zurück.` : `Die eingezogene Gebühr von ${fee} bleibt. Erstatten können Inhaber und Manager.`;
    return { ...action, confirm: { ...action.confirm, question: `${action.confirm.question} ${then}` } };
  }
  if (action.back && action.target === "confirmed" && collected) {
    return {
      ...action,
      confirm: {
        question: mayPay ? action.confirm?.question ?? `${action.label}?` : `${action.label}? Die Gebühr von ${fee} bleibt eingezogen. Erstatten können Inhaber und Manager.`,
        yes: "Ja, zurücknehmen",
        yesVariant: "primary",
      },
      ...(mayPay ? { money: { field: "refundFee" as const, checked: true, label: `Gebühr von ${fee} erstatten` } } : {}),
    };
  }
  return action;
}

/**
 * What the confirmation line says about the mail to the guest. It follows
 * the server's answer (`guestNotified`), not a guess from the guest's
 * address: a walk-in, a placeholder address or a status change without a
 * mail gets no such sentence.
 */
function mailNote(result: ReservationUpdateResult | undefined, undo = false): string {
  switch (result?.guestNotified) {
    case "reopened":
      return " Der Gast wurde per E-Mail informiert, dass die Anfrage wieder offen ist.";
    case "unconfirmed":
      return " Der Gast wurde per E-Mail informiert, dass die Reservierung noch nicht bestätigt ist.";
    case "confirmed":
      return undo
        ? " Der Gast hat erneut eine Bestätigung per E-Mail erhalten."
        : " Der Gast hat eine Bestätigung per E-Mail erhalten.";
    case "declined":
    case "cancelled":
    case "changed":
      return " Der Gast wurde per E-Mail informiert.";
    default:
      return "";
  }
}

/** The status a mis-tap is taken back to, if the server allows the way back. */
const UNDO_TARGET: Partial<Record<`${ReservationStatus}>${ReservationStatus}`, ReservationStatus>> = {
  "pending>confirmed": "pending",
  "pending>cancelled": "pending",
  "confirmed>seated": "confirmed",
  "confirmed>cancelled": "confirmed",
  "confirmed>no_show": "confirmed",
  "seated>completed": "seated",
};

type EditForm = {
  date: string;
  time: string;
  partySize: number;
  tableId: string;
  combinedTableIds: string[];
  occasion: string;
  phone: string;
  notes: string;
};

function formOf(r: Reservation): EditForm {
  return {
    date: r.date,
    time: r.time,
    partySize: r.partySize,
    tableId: r.tableId ?? "",
    combinedTableIds: r.combinedTableIds.length > 1 ? r.combinedTableIds : r.tableId ? [r.tableId] : [],
    occasion: r.occasion ?? "",
    phone: r.phone ?? "",
    notes: r.notes ?? "",
  };
}

/** The reservation as it is now, when the server refused a change because of somebody else's. */
function changedMeanwhile(err: unknown): AdminReservation | null {
  return err instanceof ApiError && err.code === "RESERVATION_CHANGED"
    ? ((err.body.reservation as AdminReservation | undefined) ?? null)
    : null;
}

function sameIds(a: string[], b: string[]) {
  return a.length === b.length && a.every((id) => b.includes(id));
}

function DetailRows({ rows, className }: { rows: { label: string; value: string }[]; className?: string }) {
  return (
    <dl className={className}>
      {rows.map(({ label, value }) => (
        <div
          key={label}
          className="flex justify-between gap-4 py-3 border-b border-[var(--color-surface-container-low)] last:border-0"
        >
          <dt className="text-xs font-semibold text-[var(--color-on-surface-variant)] flex-shrink-0 pt-0.5">{label}</dt>
          <dd className="text-sm text-[var(--color-on-surface)] font-medium text-right break-words min-w-0">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ReservationDetail() {
  const {
    modal,
    restaurant,
    closeModal,
    reservations,
    tables,
    areas,
    updateReservationStatus,
    updateReservation,
    updateFollowing,
    refetchReservations,
    showNotice,
  } = useAdminStore();
  const { can, overview } = useAccess();

  const open = modal.type === "reservation-detail";
  const reservationId = open
    ? (modal as Extract<ModalState, { type: "reservation-detail" }>).reservationId
    : null;
  const inStore = reservationId
    ? reservations.find((r) => r.id === reservationId) ?? null
    : null;

  // A reservation of another day (opened from the search, the calendar or
  // the dashboard) is not in the store, which holds the selected day.
  const [fetched, setFetched] = useState<Reservation | null>(null);
  const [fetchState, setFetchState] = useState<"idle" | "loading" | "missing" | "error">("idle");
  const [version, setVersion] = useState(0);
  const areaNames = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);

  useEffect(() => {
    if (!reservationId || inStore) return;
    let cancelled = false;
    api.admin
      .getReservation(reservationId)
      .then((row) => {
        if (cancelled) return;
        setFetched(mapApiReservation(row, areaNames));
        setFetchState("idle");
      })
      .catch((err) => {
        if (cancelled) return;
        setFetched(null);
        setFetchState(err?.status === 404 ? "missing" : "error");
      });
    return () => {
      cancelled = true;
    };
    // `version` reloads after a change.
  }, [reservationId, inStore, areaNames, version]);

  const reservation = inStore ?? (fetched && fetched.id === reservationId ? fetched : null);

  const formId = useId();
  const [mode, setMode] = useState<"view" | "edit">("view");
  const [form, setForm] = useState<EditForm | null>(null);
  /**
   * The reservation the form was filled from. The list refreshes behind an
   * open form; what counts as "changed by the user" is measured against this.
   */
  const [base, setBase] = useState<Reservation | null>(null);
  const [notifyGuest, setNotifyGuest] = useState(true);
  const [confirming, setConfirming] = useState<ActionDef | null>(null);
  /** The answer to the question about money next to it. */
  const [moneyYes, setMoneyYes] = useState(false);
  const [payment, setPayment] = useState<PaymentDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shownFor, setShownFor] = useState<string | null>(null);
  /** Why the typed number of persons is refused (components/ui/number-input.tsx). */
  const [partyProblem, setPartyProblem] = useState<string | null>(null);
  const [startLimit, setStartLimit] = useState<OnlineLimits["startLimit"]>(null);
  /** A date of a series: the change is for all that follow too. */
  const [following, setFollowing] = useState(false);
  const [series, setSeries] = useState<{ id: string; intervalWeeks: number; until: string | null } | null>(null);
  const seriesId = reservation?.seriesId ?? null;
  useEffect(() => {
    if (!seriesId) return;
    let cancelled = false;
    api.admin
      .getSeries(seriesId)
      .then((found) => {
        if (!cancelled) setSeries(found);
      })
      // Without it the row about the series is missing, nothing else.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [seriesId, version]);

  // A different reservation (or a closed drawer) starts in the view again.
  if (shownFor !== reservationId) {
    setShownFor(reservationId);
    setMode("view");
    setForm(null);
    setConfirming(null);
    setError(null);
    setBusy(false);
    setNotifyGuest(true);
    setFollowing(false);
    if (!inStore) {
      setFetched(null);
      setFetchState(reservationId ? "loading" : "idle");
    }
  }

  // The card or deposit in full; the list carries one line of it.
  const paymentId = reservation?.payment?.id ?? null;
  const paymentVersion = reservation?.payment && `${reservation.revision} ${JSON.stringify(reservation.payment)}`;
  async function loadPayment() {
    if (!reservationId) return;
    setPayment((await api.admin.getReservationPayment(reservationId)).payment);
  }
  useEffect(() => {
    if (!reservationId || !paymentId) return;
    let left = false;
    api.admin
      .getReservationPayment(reservationId)
      .then((answer) => {
        if (!left) setPayment(answer.payment);
      })
      // The line of the list stays.
      .catch(() => {});
    return () => {
      left = true;
    };
  }, [reservationId, paymentId, paymentVersion]);
  const shownPayment = payment && payment.id === paymentId ? payment : null;

  // A request is taken above the limit per start time, because somebody
  // answers it: whoever does reads here that the time is full.
  const answerable =
    mode === "view" &&
    reservation?.status === "pending" &&
    reservation.waitingFor !== "payment" &&
    !reservation.offeredUntil &&
    reservation.date >= todayStr();
  const arrivals = useTableAvailability({
    active: answerable,
    date: reservation?.date ?? "",
    time: reservation?.time ?? "",
    partySize: reservation?.partySize ?? 1,
    excludeReservationId: reservation?.id,
  });
  const startIsFull =
    answerable && !arrivals.loading ? startLimitWarning(arrivals.startLimit, reservation.partySize) : null;

  const canStatus = can("reservations.status");
  const canCancel = can("reservations.cancel");
  const canEdit = can("reservations.update");
  // Seating a guest at another table is part of the status flow.
  const canMoveTable = canEdit || canStatus;

  const email = reservation ? guestEmail(reservation) : "";
  // The server says whether a mail can reach the guest; a role without
  // guest data does not get the address itself (LT-002).
  const hasMail = reservation?.guest?.hasEmail ?? email !== "";
  const actions = reservation
    ? actionsFor(reservation, hasMail).filter((a) => {
        // Only steps the server takes (lib/reservation-status.ts).
        if (!allowedNextStatuses(reservation.status, reservation.declined || reservation.withdrawn).includes(a.target)) return false;
        if (a.target === "cancelled") return canCancel;
        if (reservation.status === "cancelled") return canCancel && canStatus;
        return canStatus;
      }).map((a) => withMoney(a, shownPayment, can("payments.manage") && overview.via !== "impersonation"))
    : [];
  const forward = actions.filter((a) => !a.back);
  const backward = actions.filter((a) => a.back);
  const editable =
    !!reservation &&
    canMoveTable &&
    reservation.waitingFor !== "payment" &&
    (reservation.status === "pending" || reservation.status === "confirmed" || reservation.status === "seated");

  function reloadIfDetached() {
    if (!inStore) setVersion((v) => v + 1);
  }

  /** Somebody else was faster: the sentence for it, with what is different now. */
  function conflictText(before: Reservation, now: Reservation, after: string): string {
    return ["Diese Reservierung wurde inzwischen geändert.", ...reservationDifferences(before, now, tables), after]
      .filter(Boolean)
      .join("\n");
  }

  function choose(action: ActionDef) {
    if (!action.confirm) return void changeStatus(action);
    setMoneyYes(action.money?.checked ?? false);
    setConfirming(action);
  }

  async function changeStatus(action: ActionDef, withFollowing = false) {
    if (!reservation || busy) return;
    const previous = reservation.status;
    const id = reservation.id;
    setBusy(true);
    setError(null);
    try {
      if (action.acceptsOffer) {
        await api.admin.acceptWaitlistOffer(id);
        showNotice({ text: `${action.done}${hasMail ? " Der Gast hat eine Bestätigung per E-Mail erhalten." : ""}` });
        setConfirming(null);
        closeModal();
        void refetchReservations();
        return;
      }
      if (withFollowing) {
        const { series: outcome, ...result } = await updateFollowing(reservation, {
          status: action.target,
          revision: reservation.revision,
        });
        showNotice({ text: `${outcome.count} ${outcome.count === 1 ? "Termin" : "Termine"} storniert.${mailNote(result)}` });
        setConfirming(null);
        closeModal();
        return;
      }
      const result = await updateReservationStatus(
        id,
        action.target,
        reservation.revision,
        action.money ? { [action.money.field]: moneyYes } : undefined,
      );
      if (action.target === "confirmed" && result.waitingFor === "payment") {
        showNotice({ text: WAITS_FOR_PAYMENT });
        setConfirming(null);
        closeModal();
        return;
      }
      const undoTo = action.back || reservation.offeredUntil ? undefined : UNDO_TARGET[`${previous}>${action.target}`];
      showNotice({
        text: `${action.done}${mailNote(result)}`,
        action:
          undoTo
            ? {
                label: "Rückgängig",
                run: async () => {
                  const undone = await updateReservationStatus(id, undoTo, result.revision);
                  showNotice({ text: `Zurückgenommen.${mailNote(undone, true)}` });
                },
              }
            : undefined,
      });
      setConfirming(null);
      closeModal();
    } catch (err) {
      const current = changedMeanwhile(err);
      if (current) {
        const now = mapApiReservation(current, areaNames);
        setError(conflictText(reservation, now, ""));
        // Shown at once; it may also have left the day of the list.
        setFetched(now);
        void refetchReservations();
      } else {
        setError(adminErrorMessage(err));
        reloadIfDetached();
      }
      setConfirming(null);
    } finally {
      setBusy(false);
    }
  }

  // As the server decides it with the yes (lib/payments/after-yes.ts).
  const wish = reservation?.changeRequest;
  const asksPayment =
    !!wish &&
    restaurant?.guestPayments === "ready" &&
    restaurant.guaranteeMode !== "off" &&
    wish.partySize >= restaurant.guaranteeFromPartySize &&
    (!reservation?.payment || ["missing", "released"].includes(reservation.payment.state));

  /** Yes or no to the change the guest asked for (lib/guest-change). */
  async function answerChange(answer: "accept" | "decline") {
    if (!reservation || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { waitingFor } = await api.admin.answerChangeRequest(reservation.id, answer);
      showNotice({
        text: waitingFor === "payment" ? WAITS_FOR_PAYMENT : `${answer === "accept" ? "Reservierung geändert." : "Änderung abgelehnt. Die Reservierung bleibt."} Der Gast wurde per E-Mail informiert.`,
      });
      closeModal();
    } catch (err) {
      setError(adminErrorMessage(err));
    } finally {
      setBusy(false);
      reloadIfDetached();
      void refetchReservations();
    }
  }

  function startEdit() {
    if (!reservation) return;
    setForm(formOf(reservation));
    setBase(reservation);
    setNotifyGuest(true);
    setError(null);
    setConfirming(null);
    setMode("edit");
  }

  const changes: ReservationChanges = {};
  if (base && form) {
    const original = formOf(base);
    if (form.date !== original.date) changes.date = form.date;
    if (form.time !== original.time) changes.time = form.time;
    if (form.partySize !== original.partySize) changes.partySize = form.partySize;
    if (form.tableId !== original.tableId || !sameIds(form.combinedTableIds, original.combinedTableIds)) {
      changes.tableId = form.tableId || null;
      if (form.tableId && form.combinedTableIds.length > 1) changes.combinedTableIds = form.combinedTableIds;
    }
    if (form.occasion !== original.occasion) changes.occasion = form.occasion || null;
    if (form.phone.trim() !== original.phone) changes.phone = form.phone.trim() || null;
    if (form.notes !== original.notes) changes.notes = form.notes.trim() ? form.notes : null;
  }
  // A refused number of persons is typed input too.
  const dirty = mode === "edit" && (Object.keys(changes).length > 0 || partyProblem !== null);
  const whenChanged = changes.date !== undefined || changes.time !== undefined;
  // The hints of the entry form, for the day, time and party size it moves to.
  const moved = whenChanged || changes.partySize !== undefined;
  const warnings = useEntryWarnings({
    active: mode === "edit" && moved,
    date: form?.date ?? "",
    time: form?.time ?? "",
    partySize: form?.partySize ?? 1,
    startLimit,
  });
  const offersMail =
    whenChanged &&
    hasMail &&
    !!reservation &&
    reservation.source !== "walkin" &&
    (reservation.status === "pending" || reservation.status === "confirmed");

  async function save() {
    if (!reservation || !form || busy) return;
    if (partyProblem) {
      // The sentence stands at the field; nothing is sent with a refused number.
      setError("Nicht gespeichert. Bitte prüfen Sie die Personenzahl.");
      return;
    }
    if (!dirty) {
      setMode("view");
      return;
    }
    if (!form.date || !/^\d{2}:\d{2}$/.test(form.time)) {
      setError("Bitte Datum und Uhrzeit angeben.");
      return;
    }
    if (!Number.isInteger(form.partySize) || form.partySize < 1) {
      setError("Bitte die Personenzahl angeben.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const isOffer = !!reservation.offeredUntil;
      const update = { ...changes, ...(offersMail ? { notifyGuest } : {}), revision: base?.revision };
      const result: ReservationUpdateResult & { series?: SeriesOutcome } =
        following && seriesId ? await updateFollowing(reservation, update) : await updateReservation(reservation.id, update);
      if (isOffer && moved) {
        showNotice({ text: "Das Angebot ist beendet, weil sich der Termin geändert hat. Der Gast wartet wieder und wurde per E-Mail informiert." });
        closeModal();
        return;
      }
      const told = result.guestNotified === "changed" ? " Der Gast wurde per E-Mail über den neuen Termin informiert." : "";
      showNotice({
        text: result.series
          ? `${result.series.count} Termine geändert.${told}\n${outcomeText(result.series)}`.trim()
          : `Änderungen gespeichert.${told}`,
      });
      setMode("view");
      setForm(null);
      reloadIfDetached();
    } catch (err) {
      const current = changedMeanwhile(err);
      if (current && base) {
        // What the user typed stays, everything else follows the new state.
        // Saving once more is then a decision about what is on the screen.
        const now = mapApiReservation(current, areaNames);
        const fresh = formOf(now);
        setForm({
          date: changes.date ?? fresh.date,
          time: changes.time ?? fresh.time,
          partySize: changes.partySize ?? fresh.partySize,
          ...(changes.tableId !== undefined
            ? { tableId: form.tableId, combinedTableIds: form.combinedTableIds }
            : { tableId: fresh.tableId, combinedTableIds: fresh.combinedTableIds }),
          occasion: changes.occasion !== undefined ? form.occasion : fresh.occasion,
          phone: changes.phone !== undefined ? form.phone : fresh.phone,
          notes: changes.notes !== undefined ? form.notes : fresh.notes,
        });
        setBase(now);
        setFetched(now);
        setError(conflictText(base, now, "Ihre Eingaben sind noch da und noch nicht gespeichert."));
        void refetchReservations();
      } else {
        setError(adminErrorMessage(err));
      }
    } finally {
      setBusy(false);
    }
  }

  const tableLabel = reservation ? tableNames(reservation, tables) : "";
  const today = todayStr();
  /** What nobody needs at the door, below the money. */
  const rest = reservation
    ? [
        ...(reservation.guestComingAt && reservation.status === "confirmed"
          ? [{ label: "Erinnerung", value: "Gast hat zugesagt" }]
          : []),
        ...(reservation.occasion ? [{ label: "Anlass", value: reservation.occasion }] : []),
        ...(series && series.id === seriesId ? [{ label: "Wiederholt sich", value: repeatLabel(series) }] : []),
      ]
    : [];

  // At the lower edge of the drawer: what the host opened it for.
  const steps = [...forward, ...backward];
  const footer = !reservation ? null : mode === "edit" ? (
    <div className="space-y-3">
      <ErrorLine className="whitespace-pre-line">{error}</ErrorLine>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="secondary"
          className="flex-1 h-12"
          disabled={busy}
          onClick={() => {
            setMode("view");
            setForm(null);
            setError(null);
          }}
        >
          Abbrechen
        </Button>
        <Button type="submit" form={formId} className="flex-1 h-12" disabled={busy || !dirty}>
          {busy ? "Speichert…" : "Speichern"}
        </Button>
      </div>
    </div>
  ) : confirming ? (
    <div role="alertdialog" aria-label={confirming.label} className="space-y-3">
      <ErrorLine className="whitespace-pre-line">{error}</ErrorLine>
      <p className="text-sm font-medium text-[var(--color-on-surface)]">{confirming.confirm?.question}</p>
      {confirming.money && (
        <label className="flex items-start gap-3 min-h-11 py-2 text-sm text-[var(--color-on-surface)] cursor-pointer">
          <input
            type="checkbox"
            className="mt-0.5 h-5 w-5 flex-shrink-0 accent-[var(--color-primary)]"
            checked={moneyYes}
            disabled={busy}
            onChange={(e) => setMoneyYes(e.target.checked)}
          />
          {confirming.money.label}
        </label>
      )}
      <div className="flex flex-col gap-2">
        {confirming.confirm?.offerTable && editable && (
          <Button variant="primary" className="w-full h-12" disabled={busy} onClick={startEdit}>
            Tisch wählen
          </Button>
        )}
        <Button
          variant={confirming.confirm?.yesVariant ?? "destructive"}
          className="w-full h-12"
          disabled={busy}
          onClick={() => changeStatus(confirming)}
        >
          {busy
            ? "Einen Moment…"
            : seriesId && confirming.target === "cancelled"
              ? "Nur diesen stornieren"
              : confirming.confirm?.yes}
        </Button>
        {seriesId && confirming.target === "cancelled" && reservation.status !== "cancelled" && (
          <Button variant="destructive" className="w-full h-12" disabled={busy} onClick={() => changeStatus(confirming, true)}>
            Diesen und alle folgenden stornieren
          </Button>
        )}
        <Button variant="secondary" className="w-full h-12" disabled={busy} onClick={() => setConfirming(null)}>
          Zurück
        </Button>
      </div>
    </div>
  ) : steps.length > 0 || error ? (
    <div className="space-y-2">
      <ErrorLine className="whitespace-pre-line">{error}</ErrorLine>
      <div className="grid grid-cols-2 gap-2">
        {steps.map((action) => (
          <Button
            key={action.target}
            variant={action.variant === "tertiary" && steps.length === 1 ? "secondary" : action.variant}
            // The step that comes next has the whole width, the others share a row.
            className={cn("h-12 px-2", (action.variant === "primary" || steps.length < 3) && "col-span-2")}
            disabled={busy}
            onClick={() => choose(action)}
          >
            {action.label}
          </Button>
        ))}
      </div>
    </div>
  ) : null;

  return (
    <Drawer
      open={open}
      onClose={closeModal}
      title={reservation ? guestName(reservation) : "Reservierung"}
      width="max-w-sm"
      dirty={dirty}
      footer={footer}
    >
      {reservation ? (
        <div className="space-y-6">
          {/* Status + source */}
          <div className="flex items-center gap-3 flex-wrap">
            <StatusLabel status={reservation.status} label={specialStatusLabel(reservation)} />
            <span className="text-sm text-[var(--color-on-surface-variant)]">
              {SOURCE_LABELS[reservation.source] ?? reservation.source}
            </span>
            {editable && mode === "view" && (
              <Button variant="secondary" className="ml-auto h-11 px-4" onClick={startEdit} disabled={busy}>
                <Pencil className="w-4 h-4" />
                {canEdit ? "Bearbeiten" : "Tisch ändern"}
              </Button>
            )}
          </div>

          {mode === "view" ? (
            <>
              <GuestFacts guest={reservation.guest} full className="text-sm" />

              <DetailRows
                rows={[
                  { label: "Datum", value: germanDate(reservation.date) },
                  { label: "Zeit", value: `${reservation.time} Uhr` },
                  { label: "Personen", value: String(reservation.partySize) },
                  { label: "Tisch", value: tableLabel || "Noch kein Tisch" },
                  ...(reservation.table?.area ? [{ label: "Bereich", value: reservation.table.area }] : []),
                  ...(reservation.guest.phone ? [{ label: "Telefon", value: reservation.guest.phone }] : []),
                  // Somebody else's, or a new one: the guest record keeps its own.
                  ...(reservation.phone && phoneKey(reservation.phone) !== phoneKey(reservation.guest.phone)
                    ? [{ label: "Telefon der Reservierung", value: reservation.phone }]
                    : []),
                  ...(email ? [{ label: "E-Mail", value: email }] : []),
                ]}
              />

              {startIsFull && <p className="text-sm text-[var(--color-status-pending)]">{startIsFull}</p>}

              {reservation.source !== "walkin" && reservation.date >= today && (
                <GuestMailFailure
                  key={reservation.id}
                  reservationId={reservation.id}
                  version={`${reservation.status} ${reservation.date} ${reservation.time}`}
                  canResend={canEdit}
                />
              )}

              {reservation.changeRequest && (
                <div className="space-y-3">
                  <p className="text-sm text-[var(--color-on-surface)]">
                    Der Gast möchte ändern auf{" "}
                    <strong>
                      {germanDate(reservation.changeRequest.date)}, {reservation.changeRequest.time} Uhr,{" "}
                      {personsLabel(reservation.changeRequest.partySize)}
                    </strong>
                    .{asksPayment && " Mit Ihrer Zusage bekommt er den Link für Karte oder Anzahlung."}
                  </p>
                  {canEdit && (
                    <div className="flex gap-2">
                      <Button className="flex-1 h-11" disabled={busy} onClick={() => answerChange("accept")}>Annehmen</Button>
                      <Button variant="secondary" className="flex-1 h-11" disabled={busy} onClick={() => answerChange("decline")}>
                        Ablehnen
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {shownPayment ? (
                <ReservationPayment
                  key={shownPayment.id}
                  reservationId={reservation.id}
                  payment={shownPayment}
                  upcoming={reservation.status === "pending" || reservation.status === "confirmed"}
                  onChanged={async () => {
                    await Promise.all([loadPayment(), refetchReservations()]);
                    reloadIfDetached();
                  }}
                />
              ) : (
                reservation.payment && (
                  <p className="text-sm font-medium text-[var(--color-on-surface)] pt-4 border-t border-[var(--color-surface-container)]">
                    {paymentWords(reservation.payment)}
                  </p>
                )
              )}

              {rest.length > 0 && (
                <DetailRows rows={rest} className="pt-3 border-t border-[var(--color-surface-container)]" />
              )}

              {/* Custom fields */}
              {reservation.customFields && reservation.customFields.length > 0 && (
                <div className="space-y-0">
                  {reservation.customFields.map(({ label, value }, index) => (
                    <div
                      // Two fields may carry the same label; the position is the key.
                      key={index}
                      className="flex justify-between gap-4 py-3 border-b border-[var(--color-surface-container-low)] last:border-0"
                    >
                      <span className="text-xs font-semibold text-[var(--color-on-surface-variant)] min-w-0 [overflow-wrap:anywhere] pt-0.5">
                        {label}
                      </span>
                      <span className="text-sm text-[var(--color-on-surface)] font-medium text-right max-w-[60%] flex-shrink-0 [overflow-wrap:anywhere]">
                        {value}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Notes */}
              {reservation.notes && (
                <div className="pt-4 border-t border-[var(--color-surface-container)]">
                  <p className="text-xs font-semibold text-[var(--color-on-surface-variant)] mb-1.5">
                    Notizen
                  </p>
                  <p className="text-sm text-[var(--color-on-surface)] leading-relaxed whitespace-pre-line break-words">
                    {reservation.notes}
                  </p>
                </div>
              )}

            </>
          ) : (
            form && (
              <form
                id={formId}
                className="space-y-5"
                onSubmit={(e) => {
                  e.preventDefault();
                  void save();
                }}
              >
                <div className="grid grid-cols-2 gap-4">
                  <Input
                    label="Datum"
                    id="edit-reservation-date"
                    type="date"
                    value={form.date}
                    disabled={!canEdit}
                    onChange={(e) => setForm({ ...form, date: e.target.value })}
                    className="min-h-11 text-base"
                  />
                  <Input
                    label="Uhrzeit"
                    id="edit-reservation-time"
                    type="time"
                    value={form.time}
                    disabled={!canEdit}
                    onChange={(e) => setForm({ ...form, time: e.target.value.slice(0, 5) })}
                    className="min-h-11 text-base"
                  />
                </div>
                {!moved && form.date < today && (
                  <p className="text-xs text-[var(--color-status-pending)]">
                    Dieses Datum liegt in der Vergangenheit.
                  </p>
                )}

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="edit-reservation-party"
                    className="text-sm font-medium text-[var(--color-on-surface-variant)]"
                  >
                    Personen
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label="Eine Person weniger"
                      disabled={!canEdit || form.partySize <= 1}
                      onClick={() => setForm({ ...form, partySize: Math.max(1, form.partySize - 1) })}
                      className="w-11 h-11 rounded-md bg-[var(--color-surface-container)] text-[var(--color-on-surface)] text-lg font-medium disabled:opacity-40"
                    >
                      −
                    </button>
                    <NumberInput
                      bare
                      id="edit-reservation-party"
                      required
                      min={1}
                      max={200}
                      value={form.partySize}
                      disabled={!canEdit}
                      onChange={(n) => setForm({ ...form, partySize: n })}
                      onProblem={setPartyProblem}
                      aria-describedby={partyProblem ? "edit-reservation-party-error" : undefined}
                      className="input-underline w-16 h-11 text-center text-base font-display font-semibold text-[var(--color-on-surface)] bg-transparent"
                    />
                    <button
                      type="button"
                      aria-label="Eine Person mehr"
                      disabled={!canEdit || form.partySize >= 200}
                      onClick={() => setForm({ ...form, partySize: Math.min(200, form.partySize + 1) })}
                      className="w-11 h-11 rounded-md bg-[var(--color-surface-container)] text-[var(--color-on-surface)] text-lg font-medium disabled:opacity-40"
                    >
                      +
                    </button>
                  </div>
                  {partyProblem && (
                    <p id="edit-reservation-party-error" className="text-xs text-[var(--color-error)] mt-0.5">
                      {partyProblem}
                    </p>
                  )}
                </div>

                <EntryWarnings warnings={warnings} action="Sie können die Änderung trotzdem speichern." />

                <TablePicker
                  label="Tisch"
                  emptyLabel="Kein Tisch"
                  value={form.tableId}
                  combinedTableIds={form.combinedTableIds}
                  onChange={(tableId, combined) =>
                    setForm({ ...form, tableId, combinedTableIds: tableId ? combined : [] })
                  }
                  date={form.date}
                  time={form.time}
                  partySize={form.partySize}
                  excludeReservationId={reservation.id}
                  onStartLimit={setStartLimit}
                />

                {canEdit && (
                  <>
                    <Select
                      label="Anlass"
                      id="edit-reservation-occasion"
                      value={form.occasion}
                      onChange={(e) => setForm({ ...form, occasion: e.target.value })}
                      options={
                        OCCASIONS.some((o) => o.value === form.occasion)
                          ? OCCASIONS
                          : [...OCCASIONS, { value: form.occasion, label: form.occasion }]
                      }
                      className="min-h-11 text-base"
                    />
                    {can("guests.read") && (
                      <Input
                        label="Telefon der Reservierung"
                        id="edit-reservation-phone"
                        type="tel"
                        inputMode="tel"
                        maxLength={50}
                        placeholder="+49 151 …"
                        value={form.phone}
                        onChange={(e) => setForm({ ...form, phone: e.target.value })}
                        className="min-h-11 text-base"
                      />
                    )}
                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="edit-reservation-notes"
                        className="text-sm font-medium text-[var(--color-on-surface-variant)]"
                      >
                        Notizen
                      </label>
                      <textarea
                        id="edit-reservation-notes"
                        value={form.notes}
                        maxLength={2000}
                        onChange={(e) => setForm({ ...form, notes: e.target.value })}
                        placeholder="Allergien, besondere Wünsche…"
                        rows={3}
                        className="input-underline w-full py-2 text-base text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] resize-none"
                      />
                    </div>
                  </>
                )}

                {offersMail && (
                  <label className="flex items-start gap-3 text-sm text-[var(--color-on-surface)] min-h-11 py-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={notifyGuest}
                      onChange={(e) => setNotifyGuest(e.target.checked)}
                      className="mt-0.5 w-5 h-5 accent-[var(--color-primary)]"
                    />
                    <span>Gast per E-Mail über den neuen Termin informieren</span>
                  </label>
                )}

                {seriesId && canEdit && (
                  <fieldset>
                    <legend className="sr-only">Welche Termine</legend>
                    {[
                      { value: false, label: "Nur dieser Termin" },
                      { value: true, label: "Dieser und alle folgenden" },
                    ].map(({ value, label }) => (
                      <label key={label} className="flex items-center gap-3 min-h-11 text-sm text-[var(--color-on-surface)] cursor-pointer">
                        <input
                          type="radio"
                          name="series-scope"
                          checked={following === value}
                          onChange={() => setFollowing(value)}
                          className="w-5 h-5 accent-[var(--color-primary)]"
                        />
                        {label}
                      </label>
                    ))}
                  </fieldset>
                )}
              </form>
            )
          )}
        </div>
      ) : (
        <p className="text-sm text-[var(--color-on-surface-variant)]">
          {fetchState === "loading"
            ? "Reservierung wird geladen…"
            : fetchState === "error"
              ? "Die Reservierung konnte nicht geladen werden. Bitte versuchen Sie es erneut."
              : "Reservierung nicht gefunden."}
        </p>
      )}
    </Drawer>
  );
}
