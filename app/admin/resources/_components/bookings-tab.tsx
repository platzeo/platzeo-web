"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarClock, CalendarPlus, Loader2, Trash2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { PaymentModal } from "@/components/admin/payment-modal";
import { paymentWords } from "@/lib/payments/words";
import { useAccess } from "@/components/access-provider";
import { api, ApiError } from "@/lib/api";
import { adminErrorMessage } from "@/lib/admin-errors";
import { addDaysStr, todayStr } from "@/lib/dates";
import { formatPriceCents } from "@/lib/resource-pricing";
import { useAdminStore } from "@/lib/store";
import { StaleLine } from "@/components/admin/stale-line";
import { cn } from "@/lib/utils";
import {
  CHECK_ROW,
  ICON_BUTTON,
  STATUS_DOT,
  STATUS_LABEL,
  STATUS_OPTIONS,
  TOUCH,
  formatBookingTime,
  guestName,
  isComing,
  plural,
  type BookingRow,
  type BookingStatus,
  type ResourceRow,
} from "../_lib/shared";
import { BookingForm, type BookingSaved } from "./booking-form";

type Period = "upcoming" | "past" | "all";

const PAGE = 50;

const PERIOD_OPTIONS: { value: Period; label: string }[] = [
  { value: "upcoming", label: "Kommende" },
  { value: "past", label: "Vergangene" },
  { value: "all", label: "Alle" },
];

/** What staff are asked before a change that the guest will notice. */
type Question =
  | { kind: "cancel"; booking: BookingRow }
  | { kind: "delete"; booking: BookingRow }
  | { kind: "overbook"; booking: BookingRow; status: BookingStatus };

/**
 * The bookings of all activities: the coming ones first, with filters, a
 * search by guest name and "load more". Mounted with the page so the number
 * of open requests is known before the tab is opened.
 */
export function BookingsTab({
  active,
  resources,
  initialResourceId,
  onOpenRequests,
  onChanged,
}: {
  /** The tab is the one on screen. */
  active: boolean;
  resources: ResourceRow[];
  /** Start with the bookings of this activity (a link from the floor plan). */
  initialResourceId?: string | null;
  onOpenRequests: (count: number) => void;
  /** A booking was added, changed or removed: the activities' counts are stale. */
  onChanged: () => void;
}) {
  const { can, overview } = useAccess();
  const { showNotice } = useAdminStore();
  const canUpdate = can("resources.bookings.update");
  // Archived: a booking is changed or cancelled, the server enters no new one.
  const canEnter = canUpdate && overview.restaurant?.archived == null;
  const canDelete = can("resources.bookings.delete");

  const [period, setPeriod] = useState<Period>("upcoming");
  const [status, setStatus] = useState<"" | BookingStatus>("");
  const [resourceId, setResourceId] = useState("");
  useEffect(() => {
    if (initialResourceId && resources.some((r) => r.id === initialResourceId)) setResourceId(initialResourceId);
    // Only the link decides this, once the activities are known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialResourceId]);
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");

  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [total, setTotal] = useState(0);
  const [openRequests, setOpenRequests] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  // `error`: the list for this selection never arrived, there is nothing to
  // show. `staleError`: a refresh failed, the rows on screen stay.
  const [error, setError] = useState<string | null>(null);
  const [staleError, setStaleError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const requestSeq = useRef(0);

  const [entryOpen, setEntryOpen] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);
  const [notifyGuest, setNotifyGuest] = useState(true);
  /** After the deadline: the restaurant keeps what was paid. */
  const [keep, setKeep] = useState(false);
  const [payment, setPayment] = useState<BookingRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [questionError, setQuestionError] = useState<string | null>(null);

  // The search waits until typing pauses.
  useEffect(() => {
    const timer = window.setTimeout(() => setQ(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const filters = useCallback(
    (offset: number, limit: number) => {
      // "Today" is the restaurant's day, not the browser's.
      const today = todayStr();
      return {
        ...(period === "upcoming" ? { from: today, order: "asc" } : {}),
        ...(period === "past" ? { to: addDaysStr(today, -1), order: "desc" } : {}),
        ...(period === "all" ? { order: "desc" } : {}),
        status: status || undefined,
        resourceId: resourceId || undefined,
        q: q || undefined,
        limit,
        offset,
      };
    },
    [period, status, resourceId, q],
  );

  const load = useCallback(
    async (keep = 0, refresh = false) => {
      const seq = ++requestSeq.current;
      if (refresh) setRefreshing(true);
      else setError(null);
      try {
        // After a change the rows already on screen are fetched again, so
        // "load more" does not jump back to the first page.
        const res = await api.admin.listResourceBookings(filters(0, Math.min(200, Math.max(PAGE, keep))));
        if (seq !== requestSeq.current) return;
        setBookings(res.bookings);
        setTotal(res.total);
        setOpenRequests(res.openRequests);
        onOpenRequests(res.openRequests);
        setError(null);
        setStaleError(null);
      } catch (err) {
        if (seq !== requestSeq.current) return;
        if (refresh) {
          setStaleError(adminErrorMessage(err, "Die Buchungen konnten nicht aktualisiert werden."));
        } else {
          // Rows of another selection under these filters would be wrong,
          // and "0 Buchungen" would read as "nobody has booked".
          setBookings([]);
          setTotal(0);
          setStaleError(null);
          setError(adminErrorMessage(err, "Die Buchungen konnten nicht geladen werden."));
        }
      } finally {
        if (seq === requestSeq.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [filters, onOpenRequests],
  );

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  async function loadMore() {
    if (loadingMore) return;
    setLoadingMore(true);
    const seq = requestSeq.current;
    try {
      const res = await api.admin.listResourceBookings(filters(bookings.length, PAGE));
      if (seq !== requestSeq.current) return;
      setBookings((rows) => {
        const seen = new Set(rows.map((r) => r.id));
        return [...rows, ...res.bookings.filter((b: BookingRow) => !seen.has(b.id))];
      });
      setTotal(res.total);
    } catch (err) {
      showNotice({ tone: "error", text: adminErrorMessage(err, "Weitere Buchungen konnten nicht geladen werden.") });
    } finally {
      setLoadingMore(false);
    }
  }

  const refresh = () => {
    void load(bookings.length, true);
    onChanged();
  };

  /** Applies a status and tells what the guest was told. */
  async function applyStatus(b: BookingRow, next: BookingStatus, options: { notify?: boolean; force?: boolean; keep?: boolean } = {}) {
    const result = await api.admin.updateResourceBooking(b.id, {
      status: next,
      ...(options.notify === false ? { notifyGuest: false } : {}),
      ...(options.force ? { force: true } : {}),
      ...(options.keep ? { keepPayment: true } : {}),
    });
    if (next === "confirmed" && result.waitingFor === "payment") {
      showNotice({ text: `Zugesagt. ${guestName(b.guest)} hat einen Link zum Bezahlen per E-Mail erhalten.` });
      refresh();
      return;
    }
    const mailed = result.guestNotified === true;
    const parts = [
      next === "cancelled"
        ? mailed
          ? `Buchung storniert. ${guestName(b.guest)} wurde per E-Mail informiert.`
          : "Buchung storniert."
        : next === "confirmed" && mailed
          ? `Buchung bestätigt. ${guestName(b.guest)} hat die Bestätigung per E-Mail erhalten.`
          : next === "pending" && mailed
            ? `Status geändert: ${STATUS_LABEL[next]}. ${guestName(b.guest)} wurde per E-Mail informiert, dass die Buchung noch nicht bestätigt ist.`
            : `Status geändert: ${STATUS_LABEL[next]}.`,
    ];
    // The route accepts a booking that comes back into a whole-house event
    // and says so; show it as after entering a booking (S2LV-1).
    for (const w of result.warnings ?? []) parts.push(`Hinweis: ${w.message}`);
    showNotice({ text: parts.join(" ") });
    refresh();
  }

  async function changeStatus(b: BookingRow, next: BookingStatus) {
    if (next === b.status) return;
    // Cancelling a booking the guest still expects is asked first.
    if (next === "cancelled" && isComing(b)) {
      setNotifyGuest(true);
      setKeep(false);
      setQuestionError(null);
      setQuestion({ kind: "cancel", booking: b });
      return;
    }
    try {
      await applyStatus(b, next);
    } catch (err) {
      if (err instanceof ApiError && err.code === "RESOURCE_FULL") {
        setQuestionError(null);
        setQuestion({ kind: "overbook", booking: b, status: next });
        return;
      }
      showNotice({ tone: "error", text: adminErrorMessage(err, "Der Status konnte nicht geändert werden.") });
    }
  }

  async function answerQuestion() {
    if (!question || busy) return;
    setBusy(true);
    setQuestionError(null);
    try {
      if (question.kind === "cancel") {
        await applyStatus(question.booking, "cancelled", { notify: notifyGuest, keep });
      } else if (question.kind === "overbook") {
        await applyStatus(question.booking, question.status, { force: true });
      } else {
        const result = await api.admin.deleteResourceBooking(question.booking.id, notifyGuest);
        showNotice({
          text:
            result.guestNotified === true
              ? `Buchung gelöscht. ${guestName(question.booking.guest)} wurde per E-Mail über die Stornierung informiert.`
              : "Buchung gelöscht.",
        });
        refresh();
      }
      setQuestion(null);
    } catch (err) {
      setQuestionError(adminErrorMessage(err, "Das hat nicht geklappt. Bitte versuchen Sie es erneut."));
    } finally {
      setBusy(false);
    }
  }

  function entered(result: BookingSaved) {
    setEntryOpen(false);
    const parts = ["Buchung eingetragen."];
    if (result.guestNotified) parts.push("Die Bestätigung ist per E-Mail unterwegs.");
    for (const w of result.warnings) parts.push(`Hinweis: ${w.message}`);
    showNotice({ text: parts.join(" ") });
    refresh();
  }

  const filtered = status !== "" || resourceId !== "" || q !== "";
  const qb = question?.booking;
  const qComing = qb ? isComing(qb) : false;
  const qPaid = qb?.payment?.kind === "ticket" ? qb.payment.paid - qb.payment.refunded : 0;
  const qLate = !!qb?.payment?.freeUntil && Date.parse(qb.payment.freeUntil) < Date.now();
  const qCanMail = qComing && qb?.guestHasEmail === true;

  return (
    <div hidden={!active} className="max-w-4xl">
      <div className="flex flex-wrap items-end gap-x-3 gap-y-3 mb-4">
        <div className="w-[calc(50%-0.375rem)] sm:w-36">
          <Select
            id="bookings-period"
            label="Zeitraum"
            value={period}
            onChange={(e) => setPeriod(e.target.value as Period)}
            options={PERIOD_OPTIONS}
            className="pointer-coarse:min-h-11"
          />
        </div>
        <div className="w-[calc(50%-0.375rem)] sm:w-40">
          <Select
            id="bookings-status"
            label="Status"
            value={status}
            onChange={(e) => setStatus(e.target.value as "" | BookingStatus)}
            options={[{ value: "", label: "Alle Status" }, ...STATUS_OPTIONS]}
            className="pointer-coarse:min-h-11"
          />
        </div>
        <div className="w-full sm:w-48">
          <Select
            id="bookings-activity"
            label="Aktivität"
            value={resourceId}
            onChange={(e) => setResourceId(e.target.value)}
            options={[{ value: "", label: "Alle Aktivitäten" }, ...resources.map((r) => ({ value: r.id, label: r.name }))]}
            className="pointer-coarse:min-h-11"
          />
        </div>
        <div className="w-full sm:flex-1 sm:min-w-[10rem]">
          <Input
            type="search"
            id="bookings-search"
            label="Gast suchen"
            placeholder="Name"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pointer-coarse:min-h-11"
          />
        </div>
        {canEnter && (
          <Button variant="primary" size="sm" className={cn(TOUCH, "w-full sm:w-auto")} onClick={() => setEntryOpen(true)}>
            <CalendarPlus className="w-4 h-4" />
            Buchung eintragen
          </Button>
        )}
      </div>

      <p className="text-sm text-[var(--color-on-surface-variant)] mb-3" aria-live="polite">
        {loading ? "Buchungen werden geladen …" : error ? "" : plural(total, "Buchung", "Buchungen")}
        {openRequests > 0 && status !== "pending" && (
          <>
            {", "}
            <button
              type="button"
              className="inline-flex items-center min-h-11 pointer-fine:min-h-0 font-medium text-[var(--color-status-pending)] underline underline-offset-2"
              onClick={() => {
                setPeriod("upcoming");
                setStatus("pending");
              }}
            >
              {plural(openRequests, "offene Anfrage", "offene Anfragen")} anzeigen
            </button>
          </>
        )}
      </p>

      {error ? (
        <div
          role="alert"
          className="rounded-lg bg-[var(--color-error-container)] text-[var(--color-on-error-container)] p-4 text-sm flex flex-wrap items-center justify-between gap-3"
        >
          <span>{error}</span>
          <Button
            size="sm"
            variant="secondary"
            className={TOUCH}
            onClick={() => {
              setLoading(true);
              void load();
            }}
          >
            Erneut versuchen
          </Button>
        </div>
      ) : loading && bookings.length === 0 ? (
        <div className="flex items-center justify-center py-16 text-[var(--color-on-surface-variant)]">
          <Loader2 className="w-5 h-5 animate-spin mr-2" />
          Lade …
        </div>
      ) : bookings.length === 0 ? (
        <div className="py-12 text-center">
          <CalendarClock className="w-7 h-7 mx-auto mb-3 text-[var(--color-on-surface-variant)]" />
          <p className="font-display text-base font-semibold text-[var(--color-on-surface)]">
            {filtered
              ? "Keine Buchung passt zu dieser Auswahl"
              : period === "upcoming"
                ? "Keine kommenden Buchungen"
                : period === "past"
                  ? "Keine vergangenen Buchungen"
                  : "Noch keine Buchungen"}
          </p>
          <p className="text-sm text-[var(--color-on-surface-variant)] mt-1">
            {filtered
              ? "Ändern Sie Zeitraum, Status, Aktivität oder den Suchbegriff."
              : "Sobald Gäste Aktivitäten buchen oder Sie eine Buchung eintragen, steht sie hier."}
          </p>
        </div>
      ) : (
        <>
        {staleError && (
          <StaleLine
            message={staleError}
            busy={refreshing}
            onRetry={() => void load(bookings.length, true)}
            className="mb-3"
          />
        )}
        <ul className={cn("divide-y divide-[var(--color-surface-container)]", loading && "opacity-60")}>
          {bookings.map((b) => (
            <li
              key={b.id}
              className="py-4"
            >
              <div className="flex items-start justify-between gap-x-3 gap-y-2 flex-wrap">
                <div className="min-w-0 flex-1 basis-56 [overflow-wrap:anywhere]">
                  <p className="font-medium text-[var(--color-on-surface)]">
                    {guestName(b.guest)}
                    <span className="text-[var(--color-on-surface-variant)] font-normal text-sm">
                      {", "}
                      {b.resource?.name ?? "Aktivität"}
                    </span>
                  </p>
                  {/* No dots between the parts: one would end up alone at a line break. */}
                  <p className="text-sm text-[var(--color-on-surface-variant)] mt-1 flex items-center gap-x-4 gap-y-0.5 flex-wrap">
                    <span>{formatBookingTime(b.startsAt, b.endsAt)}</span>
                    <span className="inline-flex items-center gap-1">
                      <Users className="w-3.5 h-3.5" aria-hidden="true" />
                      {plural(b.partySize, "Person", "Personen")}
                    </span>
                    {b.priceCents > 0 && (
                      <span className="font-medium text-[var(--color-on-surface)]">{formatPriceCents(b.priceCents)}</span>
                    )}
                  </p>
                  {(b.guest?.email || b.guest?.phone) && (
                    <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
                      {[b.guest.email, b.guest.phone].filter(Boolean).join(", ")}
                    </p>
                  )}
                  {b.payment && (
                    <button
                      type="button"
                      onClick={() => setPayment(b)}
                      className="block text-left text-sm text-[var(--color-primary)] underline underline-offset-2 pointer-coarse:min-h-11"
                    >
                      {paymentWords(b.payment)}
                    </button>
                  )}
                  {b.notes && <p className="text-xs text-[var(--color-on-surface-variant)] mt-1 italic">{b.notes}</p>}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {canUpdate ? (
                    <div className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="w-2 h-2 rounded-full flex-shrink-0"
                        style={{ background: STATUS_DOT[b.status] }}
                      />
                      <Select
                        aria-label={`Status der Buchung von ${guestName(b.guest)}`}
                        value={b.status}
                        onChange={(e) => void changeStatus(b, e.target.value as BookingStatus)}
                        options={
                          b.status === "pending" && b.waitingFor === "payment"
                            ? [
                                { value: "pending", label: "Wartet auf Zahlung" },
                                { value: "cancelled", label: STATUS_LABEL.cancelled },
                              ]
                            : STATUS_OPTIONS
                        }
                        className="pointer-coarse:min-h-11 pr-2"
                      />
                    </div>
                  ) : (
                    <span className="inline-flex items-center gap-2 text-sm text-[var(--color-on-surface)]">
                      <span
                        aria-hidden="true"
                        className="w-2 h-2 rounded-full"
                        style={{ background: STATUS_DOT[b.status] }}
                      />
                      {b.status === "pending" && b.waitingFor === "payment" ? "Wartet auf Zahlung" : STATUS_LABEL[b.status]}
                    </span>
                  )}
                  {canDelete && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className={ICON_BUTTON}
                      aria-label={`Buchung von ${guestName(b.guest)} löschen`}
                      title="Buchung löschen"
                      onClick={() => {
                        setNotifyGuest(true);
                        setQuestionError(null);
                        setQuestion({ kind: "delete", booking: b });
                      }}
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
        </>
      )}

      {!error && bookings.length > 0 && (
        <div className="flex flex-col items-center gap-2 py-5">
          <p className="text-xs text-[var(--color-on-surface-variant)]">
            {bookings.length} von {total} angezeigt
          </p>
          {bookings.length < total && (
            <Button variant="secondary" size="sm" className={TOUCH} disabled={loadingMore} onClick={() => void loadMore()}>
              {loadingMore && <Loader2 className="w-4 h-4 animate-spin" />}
              Weitere laden
            </Button>
          )}
        </div>
      )}

      {payment?.payment && (
        <PaymentModal paymentId={payment.payment.id} title={guestName(payment.guest)} onClose={() => setPayment(null)} onChanged={refresh} />
      )}

      <BookingForm
        open={entryOpen}
        resources={resources}
        presetResourceId={resourceId || null}
        onClose={() => setEntryOpen(false)}
        onSaved={entered}
      />

      <Modal
        open={!!question}
        onClose={() => {
          if (!busy) setQuestion(null);
        }}
        title={
          question?.kind === "cancel"
            ? "Buchung stornieren?"
            : question?.kind === "delete"
              ? "Buchung löschen?"
              : "Aktivität überbuchen?"
        }
        footer={
          question && (
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" className={TOUCH} disabled={busy} onClick={() => setQuestion(null)}>
                Abbrechen
              </Button>
              <Button
                variant={question.kind === "overbook" ? "primary" : "destructive"}
                className={TOUCH}
                disabled={busy}
                onClick={() => void answerQuestion()}
              >
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                {question.kind === "cancel"
                  ? "Stornieren"
                  : question.kind === "delete"
                    ? "Endgültig löschen"
                    : "Trotzdem ändern"}
              </Button>
            </div>
          )
        }
      >
        {question && qb && (
          <div className="space-y-3 text-sm text-[var(--color-on-surface)] [overflow-wrap:anywhere]">
            <p>
              <strong>{guestName(qb.guest)}</strong>, {qb.resource?.name ?? "Aktivität"},{" "}
              {formatBookingTime(qb.startsAt, qb.endsAt)}, {plural(qb.partySize, "Person", "Personen")}
            </p>
            {question.kind === "overbook" ? (
              <p>
                In dieser Zeit ist die Aktivität inzwischen ausgebucht. Wenn Sie die Buchung auf „
                {STATUS_LABEL[question.status]}“ setzen, ist sie überbucht.
              </p>
            ) : (
              <>
                {question.kind === "cancel" && qPaid > 0 && (
                  <>
                    <p>
                      {qLate
                        ? `Die Frist für eine Erstattung ist vorbei. ${formatPriceCents(qPaid)} gehen trotzdem zurück, wenn Sie sie nicht behalten.`
                        : `Der Gast bekommt ${formatPriceCents(qPaid)} zurück.`}
                    </p>
                    {qLate && (
                      <label className={CHECK_ROW}>
                        <input type="checkbox" className="mt-0.5" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
                        <span>Das Geld behalten</span>
                      </label>
                    )}
                  </>
                )}
                {question.kind === "delete" && (
                  <p>
                    Die Buchung wird endgültig gelöscht und erscheint in keiner Liste mehr. Wenn Sie sie nur absagen
                    möchten, setzen Sie den Status auf „Storniert“.
                  </p>
                )}
                {qCanMail ? (
                  <label className={CHECK_ROW}>
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={notifyGuest}
                      onChange={(e) => setNotifyGuest(e.target.checked)}
                    />
                    <span>
                      Gast per E-Mail informieren
                      <span className="block text-xs text-[var(--color-on-surface-variant)]">
                        Der Gast erhält die Nachricht „Ihre Buchung wurde storniert“ mit Aktivität, Datum und Uhrzeit.
                      </span>
                    </span>
                  </label>
                ) : qComing ? (
                  <p className="text-[var(--color-on-surface-variant)]">
                    Für diesen Gast ist keine E-Mail-Adresse hinterlegt. Bitte sagen Sie ihm selbst Bescheid.
                  </p>
                ) : null}
              </>
            )}
            {questionError && (
              <p role="alert" className="text-[var(--color-error)]">
                {questionError}
              </p>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
