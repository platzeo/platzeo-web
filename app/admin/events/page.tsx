"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import {
  PartyPopper,
  Plus,
  Pencil,
  Trash2,
  Users,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  CalendarClock,
} from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Input, Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api";
import { useAsyncAction } from "@/components/admin/use-async-action";

interface EventRow {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  imageUrl: string | null;
  startsAt: string;
  endsAt: string;
  published: boolean;
  signupEnabled: boolean;
  signupCapacity: number | null;
  signupClosesAt: string | null;
  signupPriceCents: number | null;
  blockEnabled: boolean;
  blockWholeHouse: boolean;
  blockedTableIds: string[];
  signupCount?: number;
}

interface TableRow {
  id: string;
  name: string;
}

interface SignupRow {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  partySize: number;
  notes: string | null;
  status: "pending" | "confirmed" | "cancelled";
  createdAt: string;
}

const EMPTY_FORM: Omit<EventRow, "id" | "signupCount"> = {
  title: "",
  slug: "",
  description: "",
  imageUrl: null,
  startsAt: "",
  endsAt: "",
  published: false,
  signupEnabled: false,
  signupCapacity: null,
  signupClosesAt: null,
  signupPriceCents: null,
  blockEnabled: false,
  blockWholeHouse: false,
  blockedTableIds: [],
};

function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromLocalInput(local: string): string {
  if (!local) return "";
  // Browsers give us "YYYY-MM-DDTHH:MM" — interpret as local time and serialise as ISO.
  const d = new Date(local);
  if (isNaN(d.getTime())) return "";
  return d.toISOString();
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .substring(0, 80);
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("de-DE", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function EventsPage() {
  const [events, setEvents] = useState<EventRow[]>([]);
  const [tables, setTables] = useState<TableRow[]>([]);
  // `loading` = first load only (full spinner); `refreshing` = silent
  // background refetch after a mutation (content + scroll stay put).
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const loadedRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<EventRow | null>(null);
  const [form, setForm] = useState<Omit<EventRow, "id" | "signupCount">>(EMPTY_FORM);
  const formSave = useAsyncAction();

  const [signupsFor, setSignupsFor] = useState<EventRow | null>(null);
  const [signups, setSignups] = useState<SignupRow[]>([]);
  const [signupsLoading, setSignupsLoading] = useState(false);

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
      setError(null);
      loadedRef.current = true;
      setLoaded(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Fehler beim Laden");
    } finally {
      if (initial) setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    formSave.clearError();
    setEditorOpen(true);
  }

  function openEdit(ev: EventRow) {
    setEditing(ev);
    setForm({
      title: ev.title,
      slug: ev.slug,
      description: ev.description ?? "",
      imageUrl: ev.imageUrl,
      startsAt: ev.startsAt,
      endsAt: ev.endsAt,
      published: ev.published,
      signupEnabled: ev.signupEnabled,
      signupCapacity: ev.signupCapacity,
      signupClosesAt: ev.signupClosesAt,
      signupPriceCents: ev.signupPriceCents,
      blockEnabled: ev.blockEnabled,
      blockWholeHouse: ev.blockWholeHouse,
      blockedTableIds: ev.blockedTableIds ?? [],
    });
    formSave.clearError();
    setEditorOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    await formSave.run(async () => {
      const payload = {
        title: form.title.trim(),
        slug: form.slug.trim() || slugify(form.title),
        description: form.description ?? "",
        imageUrl: form.imageUrl,
        startsAt: form.startsAt,
        endsAt: form.endsAt,
        published: form.published,
        signupEnabled: form.signupEnabled,
        signupCapacity: form.signupEnabled ? form.signupCapacity : null,
        signupClosesAt: form.signupEnabled ? form.signupClosesAt : null,
        signupPriceCents: form.signupEnabled ? form.signupPriceCents : null,
        blockEnabled: form.blockEnabled,
        blockWholeHouse: form.blockEnabled ? form.blockWholeHouse : false,
        blockedTableIds:
          form.blockEnabled && !form.blockWholeHouse ? form.blockedTableIds : [],
      };
      if (editing) {
        await api.admin.updateEvent(editing.id, payload);
      } else {
        await api.admin.createEvent(payload);
      }
      setEditorOpen(false);
      await load();
    }, null);
  }

  async function handleDelete(ev: EventRow) {
    if (!confirm(`Veranstaltung "${ev.title}" löschen?`)) return;
    try {
      await api.admin.deleteEvent(ev.id);
      await load();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Löschen fehlgeschlagen");
    }
  }

  async function togglePublished(ev: EventRow) {
    try {
      await api.admin.updateEvent(ev.id, { published: !ev.published });
      await load();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Aktion fehlgeschlagen");
    }
  }

  async function openSignups(ev: EventRow) {
    setSignupsFor(ev);
    setSignupsLoading(true);
    try {
      const rows = await api.admin.listEventSignups(ev.id);
      setSignups(rows);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Anmeldungen konnten nicht geladen werden");
      setSignupsFor(null);
    } finally {
      setSignupsLoading(false);
    }
  }

  async function setSignupStatus(s: SignupRow, status: SignupRow["status"]) {
    if (!signupsFor) return;
    try {
      await api.admin.updateEventSignup(signupsFor.id, s.id, { status });
      const rows = await api.admin.listEventSignups(signupsFor.id);
      setSignups(rows);
      // refresh counts in parent list
      load();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Aktion fehlgeschlagen");
    }
  }

  async function deleteSignup(s: SignupRow) {
    if (!signupsFor) return;
    if (!confirm(`Anmeldung von ${s.firstName} ${s.lastName} löschen?`)) return;
    try {
      await api.admin.deleteEventSignup(signupsFor.id, s.id);
      const rows = await api.admin.listEventSignups(signupsFor.id);
      setSignups(rows);
      load();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Löschen fehlgeschlagen");
    }
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <AdminHeader
        title="Veranstaltungen"
        subtitle="Konzerte, Themenabende, Privatfeiern – mit Anmeldung oder Tisch-Sperre"
        action={
          <Button size="sm" variant="primary" onClick={openCreate}>
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Veranstaltung</span>
          </Button>
        }
      />
      <main className="flex-1 px-4 sm:px-8 py-6 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center py-16 text-[var(--color-on-surface-variant)]">
            <Loader2 className="w-5 h-5 animate-spin mr-2" />
            Lade Veranstaltungen…
          </div>
        ) : (
          <>
          {error && (
            <div className="rounded-lg bg-[var(--color-error-container)] text-[var(--color-on-error-container)] p-4 text-sm mb-4">
              {error}
            </div>
          )}
          {refreshing && (
            <div className="flex items-center gap-2 text-xs text-[var(--color-on-surface-variant)] mb-3">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Aktualisiere…
            </div>
          )}
          {!loaded ? null : events.length === 0 ? (
          <div className="rounded-xl bg-[var(--color-surface-container-lowest)] p-12 text-center max-w-xl mx-auto" style={{ boxShadow: "var(--shadow-ambient)" }}>
            <div className="w-14 h-14 rounded-full bg-[var(--color-surface-container-high)] flex items-center justify-center mx-auto mb-4">
              <PartyPopper className="w-7 h-7 text-[var(--color-on-surface-variant)]" />
            </div>
            <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)] mb-2">
              Noch keine Veranstaltungen
            </h2>
            <p className="text-sm text-[var(--color-on-surface-variant)] mb-6">
              Erstelle deine erste Veranstaltung – z. B. einen Themenabend, eine
              Verkostung oder eine Privatfeier.
            </p>
            <Button variant="primary" onClick={openCreate}>
              <Plus className="w-4 h-4" />
              Veranstaltung erstellen
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 max-w-5xl mx-auto">
            {events.map((ev) => (
              <article
                key={ev.id}
                className="bg-[var(--color-surface-container-lowest)] rounded-xl overflow-hidden flex flex-col"
                style={{ boxShadow: "var(--shadow-ambient)" }}
              >
                {ev.imageUrl ? (
                  <div
                    className="h-32 bg-cover bg-center"
                    style={{ backgroundImage: `url(${ev.imageUrl})` }}
                  />
                ) : (
                  <div className="h-32 gradient-primary flex items-center justify-center">
                    <PartyPopper className="w-10 h-10 text-white/60" />
                  </div>
                )}
                <div className="p-5 flex flex-col flex-1">
                  <div className="flex items-start justify-between gap-3 mb-2">
                    <div className="min-w-0">
                      <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] truncate">
                        {ev.title}
                      </h3>
                      <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5 flex items-center gap-1">
                        <CalendarClock className="w-3 h-3" />
                        {formatDateTime(ev.startsAt)}
                      </p>
                    </div>
                    <Badge variant={ev.published ? "primary" : "muted"}>
                      {ev.published ? "veröffentlicht" : "Entwurf"}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap gap-2 mb-3">
                    {ev.signupEnabled && (
                      <Badge variant="tertiary">
                        Anmeldung
                        {ev.signupCapacity != null
                          ? ` ${ev.signupCount ?? 0} / ${ev.signupCapacity}`
                          : ev.signupCount
                            ? ` ${ev.signupCount}`
                            : ""}
                      </Badge>
                    )}
                    {ev.blockEnabled && (
                      <Badge variant="default" className="gap-1">
                        <Lock className="w-3 h-3" />
                        {ev.blockWholeHouse
                          ? "Ganzes Haus blockiert"
                          : `${ev.blockedTableIds.length} Tisch(e) blockiert`}
                      </Badge>
                    )}
                  </div>
                  {ev.description && (
                    <p className="text-sm text-[var(--color-on-surface-variant)] line-clamp-2 mb-4">
                      {ev.description}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2 mt-auto">
                    {ev.signupEnabled && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => openSignups(ev)}
                      >
                        <Users className="w-3.5 h-3.5" />
                        Anmeldungen
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => togglePublished(ev)}
                      title={ev.published ? "Verbergen" : "Veröffentlichen"}
                    >
                      {ev.published ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => openEdit(ev)}>
                      <Pencil className="w-3.5 h-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleDelete(ev)}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
          </>
        )}
      </main>

      <Modal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editing ? "Veranstaltung bearbeiten" : "Neue Veranstaltung"}
        className="max-w-2xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <Input
            label="Titel"
            value={form.title}
            onChange={(e) => {
              const title = e.target.value;
              setForm((f) => ({
                ...f,
                title,
                slug: editing ? f.slug : slugify(title),
              }));
            }}
            required
            maxLength={200}
          />
          <Input
            label="URL-Slug"
            value={form.slug}
            onChange={(e) =>
              setForm((f) => ({ ...f, slug: slugify(e.target.value) }))
            }
            required
            placeholder="z.b. weinverkostung-mai"
          />
          <div>
            <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-1">
              Beschreibung
            </label>
            <textarea
              className="w-full text-sm bg-transparent border border-[var(--color-outline-variant)] rounded-md p-3 text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary)]"
              rows={4}
              maxLength={5000}
              value={form.description ?? ""}
              onChange={(e) =>
                setForm((f) => ({ ...f, description: e.target.value }))
              }
            />
          </div>
          <Input
            label="Bild-URL (optional)"
            value={form.imageUrl ?? ""}
            onChange={(e) =>
              setForm((f) => ({
                ...f,
                imageUrl: e.target.value.trim() || null,
              }))
            }
            placeholder="https://..."
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              type="datetime-local"
              label="Beginn"
              required
              value={toLocalInput(form.startsAt)}
              onChange={(e) =>
                setForm((f) => ({ ...f, startsAt: fromLocalInput(e.target.value) }))
              }
            />
            <Input
              type="datetime-local"
              label="Ende"
              required
              value={toLocalInput(form.endsAt)}
              onChange={(e) =>
                setForm((f) => ({ ...f, endsAt: fromLocalInput(e.target.value) }))
              }
            />
          </div>

          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={form.published}
              onChange={(e) =>
                setForm((f) => ({ ...f, published: e.target.checked }))
              }
            />
            <span className="text-[var(--color-on-surface)]">
              Auf der Buchungsseite veröffentlichen
            </span>
          </label>

          <fieldset className="border border-[var(--color-outline-variant)] rounded-lg p-4 space-y-3">
            <legend className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] px-2">
              Anmeldung
            </legend>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={form.signupEnabled}
                onChange={(e) =>
                  setForm((f) => ({ ...f, signupEnabled: e.target.checked }))
                }
              />
              <span>Gäste können sich für dieses Event anmelden</span>
            </label>
            {form.signupEnabled && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <Input
                  type="number"
                  label="Kapazität"
                  min={1}
                  value={form.signupCapacity ?? ""}
                  placeholder="unbegrenzt"
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      signupCapacity: e.target.value
                        ? parseInt(e.target.value, 10)
                        : null,
                    }))
                  }
                />
                <Input
                  type="datetime-local"
                  label="Anmeldeschluss"
                  value={toLocalInput(form.signupClosesAt)}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      signupClosesAt: e.target.value
                        ? fromLocalInput(e.target.value)
                        : null,
                    }))
                  }
                />
                <Input
                  type="number"
                  label="Preis (€)"
                  min={0}
                  step="0.01"
                  value={
                    form.signupPriceCents != null
                      ? (form.signupPriceCents / 100).toFixed(2)
                      : ""
                  }
                  placeholder="kostenlos"
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      signupPriceCents: e.target.value
                        ? Math.round(parseFloat(e.target.value) * 100)
                        : null,
                    }))
                  }
                />
              </div>
            )}
          </fieldset>

          <fieldset className="border border-[var(--color-outline-variant)] rounded-lg p-4 space-y-3">
            <legend className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] px-2">
              Tisch-Sperre
            </legend>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={form.blockEnabled}
                onChange={(e) =>
                  setForm((f) => ({ ...f, blockEnabled: e.target.checked }))
                }
              />
              <span>Reservierungen während des Events einschränken</span>
            </label>
            {form.blockEnabled && (
              <>
                <Select
                  label="Umfang"
                  value={form.blockWholeHouse ? "whole" : "tables"}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      blockWholeHouse: e.target.value === "whole",
                      blockedTableIds:
                        e.target.value === "whole" ? [] : f.blockedTableIds,
                    }))
                  }
                  options={[
                    { value: "whole", label: "Ganzes Haus blockieren" },
                    { value: "tables", label: "Nur ausgewählte Tische blockieren" },
                  ]}
                />
                {!form.blockWholeHouse && (
                  <div>
                    <p className="text-xs text-[var(--color-on-surface-variant)] mb-2">
                      Tische auswählen (Online-Buchungen für diese Tische werden
                      während des Events deaktiviert):
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-40 overflow-y-auto">
                      {tables.map((t) => {
                        const checked = form.blockedTableIds.includes(t.id);
                        return (
                          <label
                            key={t.id}
                            className="flex items-center gap-2 text-sm cursor-pointer px-2 py-1.5 rounded hover:bg-[var(--color-surface-container-low)]"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setForm((f) => ({
                                  ...f,
                                  blockedTableIds: e.target.checked
                                    ? [...f.blockedTableIds, t.id]
                                    : f.blockedTableIds.filter(
                                        (id) => id !== t.id,
                                      ),
                                }))
                              }
                            />
                            <span>{t.name}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            )}
          </fieldset>

          {formSave.error && (
            <div className="rounded-lg bg-[var(--color-error-container)] text-[var(--color-on-error-container)] p-3 text-sm">
              {formSave.error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setEditorOpen(false)}
              disabled={formSave.pending}
            >
              Abbrechen
            </Button>
            <Button type="submit" variant="primary" disabled={formSave.pending}>
              {formSave.pending && <Loader2 className="w-4 h-4 animate-spin" />}
              Speichern
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={!!signupsFor}
        onClose={() => setSignupsFor(null)}
        title={signupsFor ? `Anmeldungen – ${signupsFor.title}` : ""}
        className="max-w-3xl"
      >
        {signupsLoading ? (
          <div className="flex items-center justify-center py-10 text-[var(--color-on-surface-variant)]">
            <Loader2 className="w-5 h-5 animate-spin mr-2" />
            Lade Anmeldungen…
          </div>
        ) : signups.length === 0 ? (
          <p className="text-sm text-[var(--color-on-surface-variant)] py-6 text-center">
            Noch keine Anmeldungen.
          </p>
        ) : (
          <div className="space-y-2">
            {signups.map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between gap-3 p-3 rounded-lg bg-[var(--color-surface-container-low)]"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">
                    {s.firstName} {s.lastName}
                    <span className="text-[var(--color-on-surface-variant)] font-normal ml-2">
                      · {s.partySize} {s.partySize === 1 ? "Person" : "Personen"}
                    </span>
                  </p>
                  <p className="text-xs text-[var(--color-on-surface-variant)] truncate">
                    {s.email}
                    {s.phone ? ` · ${s.phone}` : ""}
                  </p>
                  {s.notes && (
                    <p className="text-xs text-[var(--color-on-surface-variant)] mt-1 italic">
                      „{s.notes}&ldquo;
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Select
                    value={s.status}
                    onChange={(e) =>
                      setSignupStatus(s, e.target.value as SignupRow["status"])
                    }
                    options={[
                      { value: "confirmed", label: "Bestätigt" },
                      { value: "pending", label: "Offen" },
                      { value: "cancelled", label: "Storniert" },
                    ]}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => deleteSignup(s)}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}
