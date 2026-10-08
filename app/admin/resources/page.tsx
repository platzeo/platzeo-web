"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import {
  Gamepad2,
  Plus,
  Pencil,
  Trash2,
  Loader2,
  Tag,
  Clock,
  CalendarClock,
  Users,
} from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Input, Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { priceLabelFor, formatPriceCents, type ResourcePriceMode } from "@/lib/resource-pricing";
import { useAsyncAction } from "@/components/admin/use-async-action";
import { DEFAULT_TIMEZONE } from "@/lib/dates";

type Tab = "resources" | "categories" | "bookings";

interface Category {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  icon: string | null;
  sortOrder: number;
  isActive: boolean;
}

interface ResourceRow {
  id: string;
  categoryId: string | null;
  name: string;
  description: string | null;
  imageUrl: string | null;
  quantity: number;
  maxPartySize: number;
  minDurationMinutes: number;
  maxDurationMinutes: number;
  slotIntervalMinutes: number;
  minAdvanceHours: number;
  maxAdvanceDays: number;
  bufferMinutes: number;
  priceMode: ResourcePriceMode;
  priceCents: number;
  taxRate: number;
  cancellationHours: number;
  confirmationMode: "instant" | "request";
  isOnlineBookable: boolean;
  isActive: boolean;
  useRestaurantHours: boolean;
  sortOrder: number;
}

interface OpeningHour {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  isActive: boolean;
}

interface BookingRow {
  id: string;
  startsAt: string;
  endsAt: string;
  partySize: number;
  status: "pending" | "confirmed" | "cancelled" | "completed" | "no_show";
  priceCents: number;
  notes: string | null;
  resource: { id: string; name: string } | null;
  guest: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string | null;
  } | null;
}

const DAY_NAMES = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

const EMPTY_RESOURCE: Omit<ResourceRow, "id"> = {
  categoryId: null,
  name: "",
  description: "",
  imageUrl: null,
  quantity: 1,
  maxPartySize: 4,
  minDurationMinutes: 60,
  maxDurationMinutes: 180,
  slotIntervalMinutes: 30,
  minAdvanceHours: 0,
  maxAdvanceDays: 60,
  bufferMinutes: 0,
  priceMode: "free",
  priceCents: 0,
  taxRate: 19,
  cancellationHours: 24,
  confirmationMode: "instant",
  isOnlineBookable: true,
  isActive: true,
  useRestaurantHours: true,
  sortOrder: 0,
};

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

// Booking times are shown on the restaurant's clock, whatever zone the browser is in.
function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("de-DE", {
    timeZone: DEFAULT_TIMEZONE,
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function ResourcesPage() {
  const [tab, setTab] = useState<Tab>("resources");
  const [categories, setCategories] = useState<Category[]>([]);
  const [resources, setResources] = useState<ResourceRow[]>([]);
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  // `loading` = first load only (full spinner); `refreshing` = silent
  // background refetch after a mutation (content + scroll stay put).
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const loadedRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  // Resource editor state
  const [resEditor, setResEditor] = useState(false);
  const [editingRes, setEditingRes] = useState<ResourceRow | null>(null);
  const [resForm, setResForm] = useState<Omit<ResourceRow, "id">>(EMPTY_RESOURCE);
  const [resHours, setResHours] = useState<OpeningHour[]>([]);
  const resSave = useAsyncAction();

  // Category editor state
  const [catEditor, setCatEditor] = useState(false);
  const [editingCat, setEditingCat] = useState<Category | null>(null);
  const [catForm, setCatForm] = useState<Omit<Category, "id">>({
    name: "",
    slug: "",
    description: "",
    icon: "Gamepad2",
    sortOrder: 0,
    isActive: true,
  });
  const [catSaving, setCatSaving] = useState(false);

  const reload = useCallback(async () => {
    const initial = !loadedRef.current;
    if (initial) setLoading(true);
    else setRefreshing(true);
    try {
      const [cats, res, bks] = await Promise.all([
        api.admin.listResourceCategories(),
        api.admin.listResources(),
        api.admin.listResourceBookings(),
      ]);
      setCategories(cats);
      setResources(res);
      setBookings(bks);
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
    reload();
  }, [reload]);

  // ── Resource ───────────────────────────────────────────────
  function openCreateResource() {
    setEditingRes(null);
    setResForm({
      ...EMPTY_RESOURCE,
      categoryId: categories[0]?.id ?? null,
    });
    setResHours([]);
    resSave.clearError();
    setResEditor(true);
  }

  async function openEditResource(r: ResourceRow) {
    setEditingRes(r);
    setResForm({
      categoryId: r.categoryId,
      name: r.name,
      description: r.description ?? "",
      imageUrl: r.imageUrl,
      quantity: r.quantity,
      maxPartySize: r.maxPartySize,
      minDurationMinutes: r.minDurationMinutes,
      maxDurationMinutes: r.maxDurationMinutes,
      slotIntervalMinutes: r.slotIntervalMinutes,
      minAdvanceHours: r.minAdvanceHours,
      maxAdvanceDays: r.maxAdvanceDays,
      bufferMinutes: r.bufferMinutes,
      priceMode: r.priceMode,
      priceCents: r.priceCents,
      taxRate: r.taxRate,
      cancellationHours: r.cancellationHours,
      confirmationMode: r.confirmationMode,
      isOnlineBookable: r.isOnlineBookable,
      isActive: r.isActive,
      useRestaurantHours: r.useRestaurantHours,
      sortOrder: r.sortOrder,
    });
    resSave.clearError();
    try {
      const hrs = await api.admin.getResourceHours(r.id);
      setResHours(hrs);
    } catch {
      setResHours([]);
    }
    setResEditor(true);
  }

  async function saveResource(e: React.FormEvent) {
    e.preventDefault();
    await resSave.run(async () => {
      const payload = { ...resForm };
      let saved: ResourceRow;
      if (editingRes) {
        saved = await api.admin.updateResource(editingRes.id, payload);
      } else {
        saved = await api.admin.createResource(payload);
      }
      // Persist opening hours only when not following restaurant hours.
      if (!resForm.useRestaurantHours) {
        await api.admin.updateResourceHours(
          saved.id,
          resHours as unknown as Record<string, unknown>[],
        );
      }
      setResEditor(false);
      reload();
    }, null);
  }

  async function deleteResource(r: ResourceRow) {
    if (!confirm(`Aktivität "${r.name}" löschen?`)) return;
    try {
      await api.admin.deleteResource(r.id);
      reload();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Löschen fehlgeschlagen");
    }
  }

  function addHourRow() {
    setResHours((rows) => [
      ...rows,
      { dayOfWeek: 0, startTime: "10:00", endTime: "22:00", isActive: true },
    ]);
  }

  function removeHourRow(idx: number) {
    setResHours((rows) => rows.filter((_, i) => i !== idx));
  }

  // ── Category ───────────────────────────────────────────────
  function openCreateCategory() {
    setEditingCat(null);
    setCatForm({
      name: "",
      slug: "",
      description: "",
      icon: "Gamepad2",
      sortOrder: 0,
      isActive: true,
    });
    setCatEditor(true);
  }

  function openEditCategory(c: Category) {
    setEditingCat(c);
    setCatForm({
      name: c.name,
      slug: c.slug,
      description: c.description ?? "",
      icon: c.icon ?? "Gamepad2",
      sortOrder: c.sortOrder,
      isActive: c.isActive,
    });
    setCatEditor(true);
  }

  async function saveCategory(e: React.FormEvent) {
    e.preventDefault();
    setCatSaving(true);
    try {
      const payload = {
        ...catForm,
        slug: catForm.slug || slugify(catForm.name),
      };
      if (editingCat) {
        await api.admin.updateResourceCategory(editingCat.id, payload);
      } else {
        await api.admin.createResourceCategory(payload);
      }
      setCatEditor(false);
      reload();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Fehler beim Speichern");
    } finally {
      setCatSaving(false);
    }
  }

  async function deleteCategory(c: Category) {
    if (!confirm(`Kategorie "${c.name}" löschen?`)) return;
    try {
      await api.admin.deleteResourceCategory(c.id);
      reload();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Löschen fehlgeschlagen");
    }
  }

  // ── Booking ────────────────────────────────────────────────
  async function setBookingStatus(b: BookingRow, status: BookingRow["status"]) {
    try {
      await api.admin.updateResourceBooking(b.id, { status });
      reload();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Aktion fehlgeschlagen");
    }
  }

  async function deleteBooking(b: BookingRow) {
    if (!confirm("Buchung wirklich löschen?")) return;
    try {
      await api.admin.deleteResourceBooking(b.id);
      reload();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Löschen fehlgeschlagen");
    }
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <AdminHeader
        title="Aktivitäten"
        subtitle="Billard, Dart und andere Ressourcen mit eigenen Stunden-Buchungen"
        action={
          tab === "resources" ? (
            <Button size="sm" variant="primary" onClick={openCreateResource}>
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Aktivität</span>
            </Button>
          ) : tab === "categories" ? (
            <Button size="sm" variant="primary" onClick={openCreateCategory}>
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Kategorie</span>
            </Button>
          ) : null
        }
      />
      <div className="px-4 sm:px-8 pt-4 border-b border-[var(--color-surface-container)]">
        <div className="flex items-center gap-1">
          {(["resources", "categories", "bookings"] as Tab[]).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={cn(
                "px-4 py-2 text-sm font-medium border-b-2 transition-colors",
                tab === t
                  ? "border-[var(--color-primary)] text-[var(--color-on-surface)]"
                  : "border-transparent text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]",
              )}
            >
              {t === "resources"
                ? "Aktivitäten"
                : t === "categories"
                  ? "Kategorien"
                  : "Buchungen"}
            </button>
          ))}
          {refreshing && (
            <Loader2 className="w-3.5 h-3.5 animate-spin ml-2 text-[var(--color-on-surface-variant)]" aria-label="Aktualisiere…" />
          )}
        </div>
      </div>
      <main className="flex-1 px-4 sm:px-8 py-6 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center py-16 text-[var(--color-on-surface-variant)]">
            <Loader2 className="w-5 h-5 animate-spin mr-2" />
            Lade…
          </div>
        ) : (
          <>
          {error && (
            <div className="rounded-lg bg-[var(--color-error-container)] text-[var(--color-on-error-container)] p-4 text-sm mb-4">
              {error}
            </div>
          )}
          {!loaded ? null : tab === "resources" ? (
          resources.length === 0 ? (
            <EmptyState
              icon={<Gamepad2 className="w-7 h-7 text-[var(--color-on-surface-variant)]" />}
              title="Noch keine Aktivitäten"
              hint="Lege z. B. einen Billardtisch oder eine Dartscheibe an. Vorher solltest du eine Kategorie erstellen, wenn du mehrere Sorten hast."
              action={
                <Button variant="primary" onClick={openCreateResource}>
                  <Plus className="w-4 h-4" />
                  Aktivität anlegen
                </Button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 max-w-5xl mx-auto">
              {resources.map((r) => {
                const cat = categories.find((c) => c.id === r.categoryId);
                const priceLbl = priceLabelFor(r.priceMode, r.priceCents);
                return (
                  <article
                    key={r.id}
                    className="bg-[var(--color-surface-container-lowest)] rounded-xl p-5 flex flex-col"
                    style={{ boxShadow: "var(--shadow-ambient)" }}
                  >
                    <div className="flex items-start justify-between gap-3 mb-2">
                      <div className="min-w-0">
                        <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] truncate">
                          {r.name}
                        </h3>
                        <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
                          {cat ? cat.name : "Ohne Kategorie"} ·{" "}
                          {r.quantity > 1 ? `${r.quantity}× · ` : ""}
                          max. {r.maxPartySize} Personen
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <Badge
                          variant={r.isActive ? "primary" : "muted"}
                        >
                          {r.isActive ? "aktiv" : "inaktiv"}
                        </Badge>
                        {!r.isOnlineBookable && (
                          <Badge variant="default">nur intern</Badge>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2 text-xs text-[var(--color-on-surface-variant)] mb-3">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {r.minDurationMinutes}–{r.maxDurationMinutes} min
                      </span>
                      <span>·</span>
                      <span>Slot {r.slotIntervalMinutes} min</span>
                      {priceLbl && (
                        <>
                          <span>·</span>
                          <span className="font-medium text-[var(--color-on-surface)]">
                            {priceLbl}
                          </span>
                        </>
                      )}
                      <span>·</span>
                      <span>
                        {r.confirmationMode === "request"
                          ? "Anfragemodus"
                          : "Sofortbestätigung"}
                      </span>
                    </div>
                    {r.description && (
                      <p className="text-sm text-[var(--color-on-surface-variant)] line-clamp-2 mb-3">
                        {r.description}
                      </p>
                    )}
                    <div className="flex gap-2 mt-auto">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => openEditResource(r)}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        Bearbeiten
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => deleteResource(r)}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          )
        ) : tab === "categories" ? (
          categories.length === 0 ? (
            <EmptyState
              icon={<Tag className="w-7 h-7 text-[var(--color-on-surface-variant)]" />}
              title="Noch keine Kategorien"
              hint="Kategorien gruppieren Aktivitäten auf der Buchungsseite (z. B. Billard, Dart)."
              action={
                <Button variant="primary" onClick={openCreateCategory}>
                  <Plus className="w-4 h-4" />
                  Kategorie anlegen
                </Button>
              }
            />
          ) : (
            <div className="space-y-2 max-w-2xl mx-auto">
              {categories.map((c) => (
                <div
                  key={c.id}
                  className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 flex items-center justify-between gap-3"
                  style={{ boxShadow: "var(--shadow-ambient)" }}
                >
                  <div className="min-w-0">
                    <p className="font-medium text-[var(--color-on-surface)] truncate">
                      {c.name}
                      {!c.isActive && (
                        <Badge variant="muted" className="ml-2">
                          inaktiv
                        </Badge>
                      )}
                    </p>
                    <p className="text-xs text-[var(--color-on-surface-variant)]">
                      /{c.slug}
                      {c.description ? ` · ${c.description}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => openEditCategory(c)}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => deleteCategory(c)}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )
        ) : bookings.length === 0 ? (
          <EmptyState
            icon={<CalendarClock className="w-7 h-7 text-[var(--color-on-surface-variant)]" />}
            title="Noch keine Buchungen"
            hint="Sobald Gäste Aktivitäten buchen, erscheinen sie hier."
          />
        ) : (
          <div className="space-y-2 max-w-4xl mx-auto">
            {bookings.map((b) => (
              <div
                key={b.id}
                className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4"
                style={{ boxShadow: "var(--shadow-ambient)" }}
              >
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <p className="font-medium text-[var(--color-on-surface)]">
                      {b.resource?.name ?? "Aktivität"}
                      <span className="text-[var(--color-on-surface-variant)] font-normal ml-2 text-sm">
                        · {b.guest ? `${b.guest.firstName} ${b.guest.lastName}` : "Gast"}
                      </span>
                    </p>
                    <p className="text-xs text-[var(--color-on-surface-variant)] mt-1 flex items-center gap-2 flex-wrap">
                      <CalendarClock className="w-3.5 h-3.5" />
                      {formatDateTime(b.startsAt)} – {new Date(b.endsAt).toLocaleTimeString("de-DE", { timeZone: DEFAULT_TIMEZONE, hour: "2-digit", minute: "2-digit" })}
                      <span>·</span>
                      <Users className="w-3.5 h-3.5" />
                      {b.partySize}
                      {b.priceCents > 0 && (
                        <>
                          <span>·</span>
                          <span className="font-medium text-[var(--color-on-surface)]">
                            {formatPriceCents(b.priceCents)}
                          </span>
                        </>
                      )}
                    </p>
                    {b.guest && (
                      <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
                        {b.guest.email}
                        {b.guest.phone ? ` · ${b.guest.phone}` : ""}
                      </p>
                    )}
                    {b.notes && (
                      <p className="text-xs text-[var(--color-on-surface-variant)] mt-1 italic">
                        {b.notes}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Select
                      value={b.status}
                      onChange={(e) =>
                        setBookingStatus(b, e.target.value as BookingRow["status"])
                      }
                      options={[
                        { value: "pending", label: "Offen" },
                        { value: "confirmed", label: "Bestätigt" },
                        { value: "completed", label: "Abgeschlossen" },
                        { value: "cancelled", label: "Storniert" },
                        { value: "no_show", label: "No-Show" },
                      ]}
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => deleteBooking(b)}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
          </>
        )}
      </main>

      {/* Resource editor modal */}
      <Modal
        open={resEditor}
        onClose={() => setResEditor(false)}
        title={editingRes ? "Aktivität bearbeiten" : "Neue Aktivität"}
        className="max-w-2xl"
      >
        <form onSubmit={saveResource} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <Input
                label="Name"
                required
                value={resForm.name}
                onChange={(e) =>
                  setResForm((f) => ({ ...f, name: e.target.value }))
                }
              />
            </div>
            <Select
              label="Kategorie"
              value={resForm.categoryId ?? ""}
              onChange={(e) =>
                setResForm((f) => ({
                  ...f,
                  categoryId: e.target.value || null,
                }))
              }
              options={[
                { value: "", label: "—" },
                ...categories.map((c) => ({ value: c.id, label: c.name })),
              ]}
            />
          </div>
          <div>
            <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-1">
              Beschreibung
            </label>
            <textarea
              rows={3}
              className="w-full text-sm bg-transparent border border-[var(--color-outline-variant)] rounded-md p-3 text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary)]"
              value={resForm.description ?? ""}
              onChange={(e) =>
                setResForm((f) => ({ ...f, description: e.target.value }))
              }
            />
          </div>
          <Input
            label="Bild-URL (optional)"
            value={resForm.imageUrl ?? ""}
            onChange={(e) =>
              setResForm((f) => ({
                ...f,
                imageUrl: e.target.value.trim() || null,
              }))
            }
            placeholder="https://..."
          />

          <fieldset className="border border-[var(--color-outline-variant)] rounded-lg p-4 space-y-3">
            <legend className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] px-2">
              Buchungs-Regeln
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Input
                type="number"
                label="Anzahl (parallel buchbar)"
                min={1}
                value={resForm.quantity}
                onChange={(e) =>
                  setResForm((f) => ({
                    ...f,
                    quantity: Math.max(1, parseInt(e.target.value, 10) || 1),
                  }))
                }
              />
              <Input
                type="number"
                label="Max. Personen"
                min={1}
                value={resForm.maxPartySize}
                onChange={(e) =>
                  setResForm((f) => ({
                    ...f,
                    maxPartySize: parseInt(e.target.value, 10) || 1,
                  }))
                }
              />
              <Input
                type="number"
                label="Min. Dauer (min)"
                min={15}
                step={15}
                value={resForm.minDurationMinutes}
                onChange={(e) =>
                  setResForm((f) => ({
                    ...f,
                    minDurationMinutes: parseInt(e.target.value, 10) || 60,
                  }))
                }
              />
              <Input
                type="number"
                label="Max. Dauer (min)"
                min={15}
                step={15}
                value={resForm.maxDurationMinutes}
                onChange={(e) =>
                  setResForm((f) => ({
                    ...f,
                    maxDurationMinutes: parseInt(e.target.value, 10) || 180,
                  }))
                }
              />
              <Input
                type="number"
                label="Slot-Intervall (min)"
                min={15}
                step={15}
                value={resForm.slotIntervalMinutes}
                onChange={(e) =>
                  setResForm((f) => ({
                    ...f,
                    slotIntervalMinutes: parseInt(e.target.value, 10) || 30,
                  }))
                }
              />
              <Input
                type="number"
                label="Puffer zw. Buchungen (min)"
                min={0}
                value={resForm.bufferMinutes}
                onChange={(e) =>
                  setResForm((f) => ({
                    ...f,
                    bufferMinutes: parseInt(e.target.value, 10) || 0,
                  }))
                }
              />
              <Input
                type="number"
                label="Stornofrist (Stunden)"
                min={0}
                value={resForm.cancellationHours}
                onChange={(e) =>
                  setResForm((f) => ({
                    ...f,
                    cancellationHours: parseInt(e.target.value, 10) || 0,
                  }))
                }
              />
              <Input
                type="number"
                label="Min. Vorlauf (h)"
                min={0}
                value={resForm.minAdvanceHours}
                onChange={(e) =>
                  setResForm((f) => ({
                    ...f,
                    minAdvanceHours: parseInt(e.target.value, 10) || 0,
                  }))
                }
              />
              <Input
                type="number"
                label="Max. Vorlauf (Tage)"
                min={1}
                value={resForm.maxAdvanceDays}
                onChange={(e) =>
                  setResForm((f) => ({
                    ...f,
                    maxAdvanceDays: parseInt(e.target.value, 10) || 60,
                  }))
                }
              />
              <Select
                label="Bestätigung"
                value={resForm.confirmationMode}
                onChange={(e) =>
                  setResForm((f) => ({
                    ...f,
                    confirmationMode: e.target.value as "instant" | "request",
                  }))
                }
                options={[
                  { value: "instant", label: "Sofort" },
                  { value: "request", label: "Anfrage" },
                ]}
              />
            </div>
          </fieldset>

          <fieldset className="border border-[var(--color-outline-variant)] rounded-lg p-4 space-y-3">
            <legend className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] px-2">
              Preis
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Select
                label="Preismodus"
                value={resForm.priceMode}
                onChange={(e) =>
                  setResForm((f) => ({
                    ...f,
                    priceMode: e.target.value as ResourcePriceMode,
                  }))
                }
                options={[
                  { value: "free", label: "Kostenlos" },
                  { value: "per_hour", label: "Pro Stunde" },
                  { value: "per_booking", label: "Pro Buchung" },
                  { value: "per_person", label: "Pro Person" },
                ]}
              />
              <Input
                type="number"
                label="Preis (€)"
                min={0}
                step="0.01"
                disabled={resForm.priceMode === "free"}
                value={
                  resForm.priceCents != null
                    ? (resForm.priceCents / 100).toFixed(2)
                    : ""
                }
                onChange={(e) =>
                  setResForm((f) => ({
                    ...f,
                    priceCents: e.target.value
                      ? Math.round(parseFloat(e.target.value) * 100)
                      : 0,
                  }))
                }
              />
              <Input
                type="number"
                label="MwSt. (%)"
                min={0}
                max={50}
                value={resForm.taxRate}
                onChange={(e) =>
                  setResForm((f) => ({
                    ...f,
                    taxRate: parseInt(e.target.value, 10) || 0,
                  }))
                }
              />
            </div>
            <p className="text-xs text-[var(--color-on-surface-variant)]">
              Hinweis: Preis wird dem Gast nur angezeigt, Bezahlung erfolgt vor Ort.
            </p>
          </fieldset>

          <fieldset className="border border-[var(--color-outline-variant)] rounded-lg p-4 space-y-3">
            <legend className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] px-2">
              Öffnungszeiten
            </legend>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={resForm.useRestaurantHours}
                onChange={(e) =>
                  setResForm((f) => ({
                    ...f,
                    useRestaurantHours: e.target.checked,
                  }))
                }
              />
              <span>Restaurant-Schichten verwenden</span>
            </label>
            {!resForm.useRestaurantHours && (
              <div className="space-y-2">
                {resHours.map((h, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <Select
                      value={String(h.dayOfWeek)}
                      onChange={(e) =>
                        setResHours((rows) =>
                          rows.map((r, i) =>
                            i === idx
                              ? { ...r, dayOfWeek: parseInt(e.target.value, 10) }
                              : r,
                          ),
                        )
                      }
                      options={DAY_NAMES.map((d, i) => ({
                        value: String(i),
                        label: d,
                      }))}
                    />
                    <Input
                      type="time"
                      value={h.startTime}
                      onChange={(e) =>
                        setResHours((rows) =>
                          rows.map((r, i) =>
                            i === idx ? { ...r, startTime: e.target.value } : r,
                          ),
                        )
                      }
                    />
                    <span className="text-[var(--color-on-surface-variant)]">
                      bis
                    </span>
                    <Input
                      type="time"
                      value={h.endTime}
                      onChange={(e) =>
                        setResHours((rows) =>
                          rows.map((r, i) =>
                            i === idx ? { ...r, endTime: e.target.value } : r,
                          ),
                        )
                      }
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => removeHourRow(idx)}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                ))}
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={addHourRow}
                >
                  <Plus className="w-3.5 h-3.5" />
                  Zeitfenster
                </Button>
              </div>
            )}
          </fieldset>

          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={resForm.isActive}
                onChange={(e) =>
                  setResForm((f) => ({ ...f, isActive: e.target.checked }))
                }
              />
              Aktiv
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={resForm.isOnlineBookable}
                onChange={(e) =>
                  setResForm((f) => ({
                    ...f,
                    isOnlineBookable: e.target.checked,
                  }))
                }
              />
              Online buchbar
            </label>
          </div>

          {resSave.error && (
            <div className="rounded-md bg-[var(--color-error-container)] text-[var(--color-on-error-container)] p-3 text-sm">
              {resSave.error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setResEditor(false)}
              disabled={resSave.pending}
            >
              Abbrechen
            </Button>
            <Button type="submit" variant="primary" disabled={resSave.pending}>
              {resSave.pending && <Loader2 className="w-4 h-4 animate-spin" />}
              Speichern
            </Button>
          </div>
        </form>
      </Modal>

      {/* Category editor */}
      <Modal
        open={catEditor}
        onClose={() => setCatEditor(false)}
        title={editingCat ? "Kategorie bearbeiten" : "Neue Kategorie"}
      >
        <form onSubmit={saveCategory} className="space-y-4">
          <Input
            label="Name"
            required
            value={catForm.name}
            onChange={(e) => {
              const name = e.target.value;
              setCatForm((f) => ({
                ...f,
                name,
                slug: editingCat ? f.slug : slugify(name),
              }));
            }}
          />
          <Input
            label="URL-Slug"
            required
            value={catForm.slug}
            onChange={(e) =>
              setCatForm((f) => ({ ...f, slug: slugify(e.target.value) }))
            }
          />
          <Input
            label="Beschreibung (optional)"
            value={catForm.description ?? ""}
            onChange={(e) =>
              setCatForm((f) => ({ ...f, description: e.target.value }))
            }
          />
          <Input
            label="Lucide-Icon-Name"
            value={catForm.icon ?? ""}
            onChange={(e) =>
              setCatForm((f) => ({ ...f, icon: e.target.value || null }))
            }
            placeholder="Gamepad2"
          />
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={catForm.isActive}
              onChange={(e) =>
                setCatForm((f) => ({ ...f, isActive: e.target.checked }))
              }
            />
            Aktiv
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setCatEditor(false)}
              disabled={catSaving}
            >
              Abbrechen
            </Button>
            <Button type="submit" variant="primary" disabled={catSaving}>
              {catSaving && <Loader2 className="w-4 h-4 animate-spin" />}
              Speichern
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function EmptyState({
  icon,
  title,
  hint,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  hint: string;
  action?: React.ReactNode;
}) {
  return (
    <div
      className="rounded-xl bg-[var(--color-surface-container-lowest)] p-12 text-center max-w-xl mx-auto"
      style={{ boxShadow: "var(--shadow-ambient)" }}
    >
      <div className="w-14 h-14 rounded-full bg-[var(--color-surface-container-high)] flex items-center justify-center mx-auto mb-4">
        {icon}
      </div>
      <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)] mb-2">
        {title}
      </h2>
      <p className="text-sm text-[var(--color-on-surface-variant)] mb-6">{hint}</p>
      {action}
    </div>
  );
}
