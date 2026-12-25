"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import {
  Plus,
  Pencil,
  Trash2,
  Users,
  Eye,
  EyeOff,
  ImageOff,
  Loader2,
  Lock,
  CalendarClock,
  CalendarX2,
  ScanLine,
} from "lucide-react";
import Link from "next/link";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useAccess } from "@/components/access-provider";
import { api, ApiError } from "@/lib/api";
import { adminErrorMessage } from "@/lib/admin-errors";
import { useAdminStore } from "@/lib/store";
import { ownImagePath } from "@/lib/own-image";
import { restaurantImagePath } from "@/lib/restaurant-image";
import { EventForm } from "./_components/event-form";
import { SignupsDialog } from "./_components/signups-dialog";
import {
  type EventRow,
  blockLine,
  formatDateTime,
  formatEventTime,
  persons,
  seatsLine,
  signupsWord,
} from "./_lib/events";

interface TableRow {
  id: string;
  name: string;
}

/** What the delete dialog knows about the sign-ups that would go. */
type DeleteQuestion = { event: EventRow; signups: number; persons: number };

// Icon-only buttons: a finger needs about 44 px, a mouse does not.
const ICON_BUTTON = "w-11 h-11 px-0 pointer-fine:w-9 pointer-fine:h-8";

/**
 * The picture of an event, or a neutral placeholder when the address is not
 * a picture of this app or the picture does not arrive. An address on
 * another server (stored before the API refused those) is never fetched:
 * the staff member's browser would call that server (S2BK-2).
 */
function EventImage({ url, restaurantId }: { url: string | null; restaurantId: string }) {
  // A file of this app, but in another restaurant's folder: not shown
  // either (S2LP-3). Only a hand-made request before 5abf9b0 stored one.
  const ofThisApp = ownImagePath(url) !== null;
  const usable = restaurantImagePath(url, restaurantId) !== null;
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!usable || !url) return;
    const probe = new window.Image();
    probe.onerror = () => setFailedUrl(url);
    probe.src = url;
    return () => {
      probe.onerror = null;
    };
  }, [usable, url]);

  if (!url) return null;
  if (!usable || failedUrl === url) {
    return (
      <div className="h-32 bg-[var(--color-surface-container-high)] flex flex-col items-center justify-center gap-1 text-[var(--color-on-surface-variant)]">
        <ImageOff className="w-7 h-7" />
        <p className="px-3 text-center text-xs">
          {usable
            ? "Das Bild kann nicht geladen werden"
            : ofThisApp
              ? "Das Bild gehört zu einem anderen Restaurant und wird nicht angezeigt. Bitte laden Sie es in der Veranstaltung neu hoch."
              : "Das Bild liegt auf einem anderen Server und wird nicht angezeigt. Bitte laden Sie es in der Veranstaltung neu hoch."}
        </p>
      </div>
    );
  }
  return (
    <div
      className="h-32 bg-cover bg-center bg-[var(--color-surface-container-high)]"
      style={{ backgroundImage: `url(${JSON.stringify(url)})` }}
    />
  );
}

export default function EventsPage() {
  const { can, overview } = useAccess();
  // Archived: the server takes changes to a sign-up, but no new one and no delete.
  const archived = overview.restaurant?.archived != null;
  const { showNotice } = useAdminStore();
  const canManage = can("events.manage");
  const canReadSignups = can("events.signups.read");
  const canManageSignups = can("events.signups.manage");

  const [events, setEvents] = useState<EventRow[]>([]);
  const [tables, setTables] = useState<TableRow[]>([]);
  // `loading` = first load only (full spinner); `refreshing` = silent
  // background refetch after a mutation (content + scroll stay put).
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const loadedRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  // The instant the list was loaded: what is over and which deadline has
  // passed is decided against it (an instant, so no time zone is involved).
  const [now, setNow] = useState(0);

  // The form is mounted afresh each time it opens.
  const [editor, setEditor] = useState<{ key: number; editing: EventRow | null } | null>(null);
  const editorSeq = useRef(0);
  const [signupsFor, setSignupsFor] = useState<EventRow | null>(null);
  const [deleting, setDeleting] = useState<DeleteQuestion | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [publishing, setPublishing] = useState<string | null>(null);
  const [callingOff, setCallingOff] = useState<EventRow | null>(null);

  const load = useCallback(async () => {
    const initial = !loadedRef.current;
    if (initial) setLoading(true);
    else setRefreshing(true);
    try {
      const [evs, tbls] = await Promise.all([
        api.admin.listEvents(),
        api.admin.getTables(),
      ]);
      setEvents(evs);
      setTables(tbls);
      setNow(Date.now());
      setError(null);
      loadedRef.current = true;
      setLoaded(true);
    } catch (e) {
      setError(adminErrorMessage(e, "Die Veranstaltungen konnten nicht geladen werden."));
    } finally {
      if (initial) setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function openEditor(editing: EventRow | null) {
    editorSeq.current += 1;
    setEditor({ key: editorSeq.current, editing });
  }

  async function togglePublished(ev: EventRow) {
    setPublishing(ev.id);
    try {
      await api.admin.updateEvent(ev.id, { published: !ev.published });
      showNotice({
        text: ev.published
          ? `„${ev.title}“ ist nicht mehr auf der Buchungsseite zu sehen.`
          : `„${ev.title}“ ist jetzt auf der Buchungsseite zu sehen.`,
      });
      await load();
    } catch (err) {
      showNotice({ tone: "error", text: adminErrorMessage(err) });
    } finally {
      setPublishing(null);
    }
  }

  async function confirmCallOff() {
    if (!callingOff) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const done = await api.admin.cancelEvent(callingOff.id);
      const event = callingOff;
      setCallingOff(null);
      showNotice({ text: `„${event.title}“ ist abgesagt. ${done.guestsNotified} von ${signupsWord(done.signups)} per E-Mail benachrichtigt.` });
      await load();
      // The list shows how far the money is.
      if (done.refunds.total > 0) setSignupsFor(event);
    } catch (err) {
      setDeleteError(adminErrorMessage(err));
    } finally {
      setDeleteBusy(false);
    }
  }

  function askDelete(ev: EventRow) {
    const over = new Date(ev.endsAt).getTime() <= Date.now();
    setDeleteError(null);
    setDeleting({
      event: ev,
      signups: over ? 0 : (ev.signupCount ?? 0),
      persons: over ? 0 : (ev.signupPersons ?? 0),
    });
  }

  async function confirmDelete() {
    if (!deleting) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      // Only what the dialog has shown is confirmed: without sign-ups on
      // screen the server refuses when some have come in since.
      const done = await api.admin.deleteEvent(deleting.event.id, { force: deleting.signups > 0 });
      setDeleting(null);
      const cancelled = Number(done?.signupsCancelled ?? 0);
      const notified = Number(done?.guestsNotified ?? 0);
      showNotice({
        text:
          cancelled > 0
            ? `Veranstaltung gelöscht. E-Mail an ${notified} von ${cancelled} angemeldeten ${cancelled === 1 ? "Gast" : "Gästen"} gesendet.`
            : "Veranstaltung gelöscht.",
      });
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.code === "EVENT_HAS_SIGNUPS") {
        setDeleting({
          event: deleting.event,
          signups: Number(err.body.signups ?? 0),
          persons: Number(err.body.persons ?? 0),
        });
        setDeleteError("Inzwischen gibt es Anmeldungen. Bitte lesen Sie den Hinweis und bestätigen Sie erneut.");
      } else {
        setDeleteError(adminErrorMessage(err));
      }
    } finally {
      setDeleteBusy(false);
    }
  }

  // Coming events first, the soonest on top; what is over goes below.
  const upcoming = events
    .filter((ev) => new Date(ev.endsAt).getTime() > now)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const past = events
    .filter((ev) => new Date(ev.endsAt).getTime() <= now)
    .sort((a, b) => b.startsAt.localeCompare(a.startsAt));

  function renderCard(ev: EventRow, over: boolean) {
    const taken = ev.signupPersons ?? 0;
    const overbooked = ev.signupCapacity != null && taken > ev.signupCapacity;
    const closesAt = ev.signupClosesAt ? new Date(ev.signupClosesAt).getTime() : null;
    return (
      <article
        key={ev.id}
        className="flex flex-col min-w-0"
      >
        <EventImage url={ev.imageUrl} restaurantId={overview.restaurant?.id ?? ""} />
        <div className="pt-4 flex flex-col flex-1 min-w-0">
          <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] [overflow-wrap:anywhere] hyphens-auto">
            {ev.title}
          </h3>
          <p className="text-xs text-[var(--color-on-surface-variant)] mt-1 flex items-start gap-1">
            <CalendarClock className="w-3 h-3 mt-0.5 flex-shrink-0" />
            <span>{formatEventTime(ev.startsAt, ev.endsAt)}</span>
          </p>
          <div className="mt-3 mb-3 space-y-1 text-sm text-[var(--color-on-surface-variant)]">
            <p data-testid="event-state">
              {ev.cancelledAt ? (
                <span className="text-[var(--color-error)]">Abgesagt</span>
              ) : over ? (
                "Vorbei"
              ) : ev.published ? (
                <span className="text-[var(--color-on-surface)]">Veröffentlicht</span>
              ) : (
                "Entwurf, auf der Buchungsseite nicht zu sehen"
              )}
            </p>
            {ev.signupEnabled && (
              <p data-testid="event-seats">
                Anmeldung:{" "}
                <span className={overbooked ? "text-[var(--color-error)]" : "text-[var(--color-on-surface)]"}>
                  {seatsLine(taken, ev.signupCapacity)}
                  {overbooked ? " (überbucht)" : ""}
                </span>
              </p>
            )}
            {ev.signupEnabled && !over && closesAt != null && (
              <p data-testid="event-deadline">
                {closesAt <= now
                  ? `Anmeldung geschlossen seit ${formatDateTime(ev.signupClosesAt!)}`
                  : `Anmeldeschluss ${formatDateTime(ev.signupClosesAt!)}`}
              </p>
            )}
            {ev.blockEnabled && (
              <p className="flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 flex-shrink-0" />
                {blockLine(ev)}
              </p>
            )}
          </div>
          {ev.description && (
            <p className="text-sm text-[var(--color-on-surface-variant)] line-clamp-2 mb-4 [overflow-wrap:anywhere]">
              {ev.description}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-1 mt-auto">
            {(ev.signupEnabled || ev.cancelledAt) && canReadSignups && (
              <Button
                size="sm"
                variant="secondary"
                className="pointer-coarse:h-11 mr-1 max-sm:mr-0 max-sm:w-full"
                onClick={() => setSignupsFor(ev)}
              >
                <Users className="w-3.5 h-3.5" />
                Anmeldungen
              </Button>
            )}
            {canManage && !ev.cancelledAt && (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  className={ICON_BUTTON}
                  disabled={publishing === ev.id}
                  onClick={() => togglePublished(ev)}
                  aria-label={`${ev.published ? "Verbergen" : "Veröffentlichen"}: ${ev.title}`}
                  title={ev.published ? "Von der Buchungsseite nehmen" : "Auf der Buchungsseite veröffentlichen"}
                >
                  {ev.published ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className={ICON_BUTTON}
                  onClick={() => openEditor(ev)}
                  aria-label={`Bearbeiten: ${ev.title}`}
                  title="Bearbeiten"
                >
                  <Pencil className="w-4 h-4" />
                </Button>
                {!over && (ev.signupCount ?? 0) > 0 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className={ICON_BUTTON}
                    onClick={() => {
                      setDeleteError(null);
                      setCallingOff(ev);
                    }}
                    aria-label={`Absagen: ${ev.title}`}
                    title="Absagen"
                  >
                    <CalendarX2 className="w-4 h-4" />
                  </Button>
                )}
              </>
            )}
            {canManage && (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  className={ICON_BUTTON}
                  onClick={() => askDelete(ev)}
                  aria-label={`Löschen: ${ev.title}`}
                  title="Löschen"
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              </>
            )}
          </div>
        </div>
      </article>
    );
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <AdminHeader
        title="Veranstaltungen"
        action={
          <div className="flex items-center gap-2">
          {canManageSignups && events.some((ev) => ev.paymentMode === "online" && !ev.cancelledAt) && (
            <Link
              href="/admin/events/checkin"
              className="inline-flex h-8 pointer-coarse:h-11 pointer-coarse:min-w-11 items-center justify-center gap-2 rounded-md px-3 text-sm font-medium bg-[var(--color-surface-container-high)] text-[var(--color-on-surface)]"
              aria-label="Einlass"
            >
              <ScanLine className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Einlass</span>
            </Link>
          )}
          {canManage && (
            <Button
              size="sm"
              variant="primary"
              className="pointer-coarse:h-11 pointer-coarse:min-w-11"
              onClick={() => openEditor(null)}
              aria-label="Neue Veranstaltung"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Veranstaltung</span>
            </Button>
          )}
          </div>
        }
      />
      <main className="flex-1 px-4 sm:px-8 py-6 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center py-16 text-[var(--color-on-surface-variant)]">
            <Loader2 className="w-5 h-5 animate-spin mr-2" />
            Veranstaltungen werden geladen…
          </div>
        ) : (
          <>
            {error && (
              <div
                role="alert"
                className="rounded-lg bg-[var(--color-error-container)] text-[var(--color-on-error-container)] p-4 text-sm mb-4 max-w-5xl flex flex-wrap items-center justify-between gap-3"
              >
                <span>{error}</span>
                <Button size="sm" variant="secondary" className="pointer-coarse:h-11" onClick={() => load()}>
                  Erneut versuchen
                </Button>
              </div>
            )}
            {refreshing && (
              <div className="flex items-center gap-2 text-xs text-[var(--color-on-surface-variant)] mb-3 max-w-5xl">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Wird aktualisiert…
              </div>
            )}
            {!loaded ? null : events.length === 0 ? (
              <div className="max-w-xl">
                <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)] mb-2">
                  Noch keine Veranstaltungen
                </h2>
                {canManage ? (
                  <>
                    <p className="text-sm text-[var(--color-on-surface-variant)] mb-6">
                      Legen Sie Ihre erste Veranstaltung an, zum Beispiel einen Themenabend, eine
                      Verkostung oder eine Privatfeier.
                    </p>
                    <Button variant="primary" className="pointer-coarse:h-11" onClick={() => openEditor(null)}>
                      <Plus className="w-4 h-4" />
                      Veranstaltung anlegen
                    </Button>
                  </>
                ) : (
                  <p className="text-sm text-[var(--color-on-surface-variant)]">
                    Sobald eine Veranstaltung angelegt ist, sehen Sie sie hier.
                  </p>
                )}
              </div>
            ) : (
              <div className="max-w-5xl">
                {upcoming.length > 0 ? (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-8 gap-y-10">
                    {upcoming.map((ev) => renderCard(ev, false))}
                  </div>
                ) : (
                  <p className="text-sm text-[var(--color-on-surface-variant)]">
                    Es stehen keine Veranstaltungen an.
                  </p>
                )}
                {past.length > 0 && (
                  <section aria-labelledby="past-events-heading" className="mt-10">
                    <h2
                      id="past-events-heading"
                      className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-3"
                    >
                      Vergangene Veranstaltungen
                    </h2>
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-8 gap-y-10">
                      {past.map((ev) => renderCard(ev, true))}
                    </div>
                  </section>
                )}
              </div>
            )}
          </>
        )}
      </main>

      {editor && (
        <EventForm
          key={editor.key}
          editing={editor.editing}
          tables={tables}
          onClose={() => setEditor(null)}
          onSaved={(saved) => {
            const wasNew = !editor.editing;
            setEditor(null);
            showNotice({
              text: wasNew
                ? `„${saved.title}“ wurde angelegt.`
                : `„${saved.title}“ wurde gespeichert.${
                    saved.guestsNotified ? ` ${saved.guestsNotified === 1 ? "1 Gast bekommt" : `${saved.guestsNotified} Gäste bekommen`} eine E-Mail mit dem neuen Termin.` : ""
                  }`,
            });
            void load();
          }}
        />
      )}

      {signupsFor && (
        <SignupsDialog
          key={signupsFor.id}
          event={events.find((e) => e.id === signupsFor.id) ?? signupsFor}
          canManage={canManageSignups}
          archived={archived}
          onClose={() => setSignupsFor(null)}
          onChanged={load}
        />
      )}

      <Modal
        open={!!callingOff}
        onClose={() => setCallingOff(null)}
        title="Veranstaltung absagen?"
        className="max-w-md"
        footer={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" className="pointer-coarse:h-11" disabled={deleteBusy} onClick={() => setCallingOff(null)}>
              Zurück
            </Button>
            <Button type="button" variant="destructive" size="sm" className="pointer-coarse:h-11" disabled={deleteBusy} onClick={confirmCallOff}>
              {deleteBusy && <Loader2 className="w-4 h-4 animate-spin" />}
              Absagen
            </Button>
          </div>
        }
      >
        {callingOff && (
          <div className="space-y-3 text-sm text-[var(--color-on-surface)] [overflow-wrap:anywhere]">
            <p>
              <strong>{callingOff.title}</strong> am {formatDateTime(callingOff.startsAt)} findet dann nicht statt.{" "}
              {signupsWord(callingOff.signupCount ?? 0)} mit {persons(callingOff.signupPersons ?? 0)} werden storniert, und die Gäste
              bekommen eine E-Mail.
            </p>
            {callingOff.paymentMode === "online" && <p>Wer bezahlt hat, bekommt sein Geld zurück.</p>}
            <p>Das lässt sich nicht rückgängig machen.</p>
            {deleteError && <p role="alert" className="text-[var(--color-error)]">{deleteError}</p>}
          </div>
        )}
      </Modal>

      <Modal
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title="Veranstaltung löschen?"
        className="max-w-md"
        footer={
          deleting && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="pointer-coarse:h-11"
                disabled={deleteBusy}
                onClick={() => setDeleting(null)}
              >
                Abbrechen
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                className="pointer-coarse:h-11"
                disabled={deleteBusy}
                onClick={confirmDelete}
              >
                {deleteBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                {deleting.signups > 0 ? "Löschen und Gäste benachrichtigen" : "Löschen"}
              </Button>
            </div>
          )
        }
      >
        {deleting && (
          <div className="space-y-3 text-sm text-[var(--color-on-surface)] [overflow-wrap:anywhere]">
            <p>
              <strong>{deleting.event.title}</strong> am {formatDateTime(deleting.event.startsAt)} wird
              gelöscht. Das lässt sich nicht rückgängig machen.
            </p>
            {deleting.signups > 0 && (
              <>
                <p data-testid="delete-signups">
                  Für diese Veranstaltung gibt es {signupsWord(deleting.signups)} mit{" "}
                  {persons(deleting.persons)}. Sie werden mit gelöscht.
                </p>
                <p className="text-[var(--color-on-surface-variant)]">
                  Alle angemeldeten Gäste mit E-Mail-Adresse erhalten eine Nachricht, dass die
                  Veranstaltung abgesagt ist. Gästen ohne E-Mail-Adresse sagen Sie bitte selbst Bescheid.
                </p>
              </>
            )}
            {deleteError && (
              <p role="alert" className="text-[var(--color-error)]">
                {deleteError}
              </p>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
