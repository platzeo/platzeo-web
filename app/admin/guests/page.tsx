"use client";

import { useState, useEffect, useMemo, useCallback, useId } from "react";
import {
  Search,
  Loader2,
  ChevronUp,
  ChevronDown,
  Save,
  AlertTriangle,
  Sparkles,
  Star,
  Mail,
  Download,
  Trash2,
} from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Drawer } from "@/components/ui/drawer";
import { useAccess } from "@/components/access-provider";
import { STATUS_LABELS, germanDate, personsLabel } from "@/components/admin/reservation-format";
import { api, ApiError } from "@/lib/api";
import type { GuestDetail, GuestListItem } from "@/lib/api-types";
import { adminErrorMessage } from "@/lib/admin-errors";
import { displayEmail } from "@/lib/guest-placeholder";
import { saveFile } from "@/lib/save-file";
import { matchesSearch, parseSearch } from "@/lib/search";
import { useAdminStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import type { ReservationStatus } from "@/lib/types";
import { Duplicates } from "./duplicates";

// A guest of the list and the profile that opens next to it, as the server sends them.
type GuestRow = GuestListItem;
type LoyaltyCardSummary = NonNullable<GuestListItem["loyaltyCard"]>;
type LoyaltyCardDetail = NonNullable<GuestDetail["loyaltyCard"]>;

type SortKey =
  | "name"
  | "email"
  | "phone"
  | "noShowCount"
  | "reservationCount"
  | "loyalty";
type SortDir = "asc" | "desc";
type Filter = "all" | "frequent" | "noShows" | "loyalty";

const FILTERS: [Filter, string][] = [
  ["all", "Alle"],
  ["frequent", "Stammgäste"],
  ["loyalty", "Treueprogramm"],
  ["noShows", "No-Shows"],
];

const COLUMNS: [SortKey, string][] = [
  ["name", "Gast"],
  ["email", "E-Mail"],
  ["phone", "Telefon"],
  ["loyalty", "Treue"],
  ["noShowCount", "No-Shows"],
  ["reservationCount", "Res."],
];

/** The same choices as the column headers, for widths that have no header row. */
const SORT_CHOICES: [string, SortKey, SortDir][] = [
  ["Name (A–Z)", "name", "asc"],
  ["Meiste Reservierungen", "reservationCount", "desc"],
  ["Meiste No-Shows", "noShowCount", "desc"],
  ["Treuekarte: Fortschritt", "loyalty", "desc"],
];

/**
 * The list is laid out by the width it really has (container queries): next
 * to the sidebar a tablet in portrait has about 520 px for it, far less than
 * its viewport says. From 768 px on there is room for the table.
 */
const GRID =
  "@3xl:grid @3xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1.3fr)_minmax(0,1fr)_132px_76px_44px] @3xl:gap-x-4 @3xl:items-center";

/** Colour of the dot in front of a reservation status. */
const STATUS_COLORS: Record<string, string> = {
  pending: "var(--color-status-pending)",
  confirmed: "var(--color-status-confirmed)",
  seated: "var(--color-status-seated)",
  completed: "var(--color-status-completed)",
  cancelled: "var(--color-status-cancelled)",
  no_show: "var(--color-status-no-show)",
};

const LOYALTY_STATUS: Record<string, { label: string; color: string }> = {
  active: { label: "Aktiv", color: "var(--color-primary)" },
  blocked: { label: "Gesperrt", color: "var(--color-error)" },
  expired: { label: "Abgelaufen", color: "var(--color-outline)" },
};

/** Rows the list draws at first and with every "show more": an import can bring 20,000 guests. */
const LIST_PAGE = 200;

/** How many reservations the drawer shows before "show all". */
const HISTORY_PREVIEW = 8;

/** "19:00:00" → "19:00 Uhr" */
function clock(time: string) {
  return `${time.slice(0, 5)} Uhr`;
}

/** An instant as a day in the restaurant's time zone: "24.07.2026". */
function dayOf(iso: string) {
  return new Date(iso).toLocaleDateString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Europe/Berlin",
  });
}

function fullName(g: { firstName: string; lastName: string }) {
  return `${g.firstName} ${g.lastName}`.trim() || "Gast";
}

function initials(g: { firstName: string; lastName: string }) {
  return `${g.firstName.trim().charAt(0)}${g.lastName.trim().charAt(0)}`.toUpperCase() || "?";
}

function loyaltyProgress(card: LoyaltyCardSummary | LoyaltyCardDetail | null) {
  if (!card) return null;
  const program =
    "program" in card
      ? card.program
      : {
          mode: card.mode,
          stampsRequired: card.stampsRequired,
          rewardPointsCost: card.rewardPointsCost,
        };
  if (program.mode === "stamp") {
    const required = program.stampsRequired || 0;
    return {
      current: card.stampCount,
      required,
      pct: required > 0 ? Math.min(100, (card.stampCount / required) * 100) : 0,
      label: `${card.stampCount}/${required}`,
    };
  }
  const required = program.rewardPointsCost || 0;
  return {
    current: card.pointsBalance,
    required,
    pct:
      required > 0 ? Math.min(100, (card.pointsBalance / required) * 100) : 0,
    label:
      required > 0
        ? `${card.pointsBalance}/${required}`
        : `${card.pointsBalance}`,
  };
}

// Module-level so it isn't remounted on every render of the page.
function SortIcon({
  col,
  sortKey,
  sortDir,
}: {
  col: SortKey;
  sortKey: SortKey;
  sortDir: SortDir;
}) {
  if (sortKey !== col) return null;
  return sortDir === "asc" ? (
    <ChevronUp className="w-3 h-3 inline ml-0.5" />
  ) : (
    <ChevronDown className="w-3 h-3 inline ml-0.5" />
  );
}

/** A status as plain text behind a dot of its colour. */
function DotLabel({ color, children }: { color: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--color-on-surface-variant)] whitespace-nowrap">
      <span aria-hidden className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: color }} />
      {children}
    </span>
  );
}

function SectionHeading({ children, id }: { children: React.ReactNode; id?: string }) {
  return (
    <h3 id={id} className="text-sm font-semibold text-[var(--color-on-surface)] mb-3">
      {children}
    </h3>
  );
}

/**
 * The guest ticked the newsletter box at an online booking but is not
 * subscribed in our record (V2A-301): the newsletter service asks them to
 * confirm, and only it knows the answer.
 */
function NewsletterWish({ at, onWithdraw }: { at: string | null; onWithdraw?: () => Promise<void> }) {
  if (!at) return null;
  return (
    <div className="flex items-start gap-2 text-sm text-[var(--color-on-surface-variant)]">
      <Mail className="w-4 h-4 mt-0.5 flex-shrink-0" aria-hidden />
      <div className="min-w-0">
        <p>Newsletter bei der Buchung am {dayOf(at)} gewünscht</p>
        {onWithdraw && <Unsubscribe onWithdraw={onWithdraw} />}
      </div>
    </div>
  );
}

/** "Abbestellen" on the guest's word, after a second click. */
function Unsubscribe({ onWithdraw }: { onWithdraw: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const linkButton =
    "inline-flex min-h-11 pointer-fine:min-h-0 items-center text-xs font-medium underline underline-offset-2 disabled:opacity-60";
  if (!asking) {
    return (
      <button type="button" className={cn(linkButton, "text-[var(--color-on-surface-variant)]")} onClick={() => setAsking(true)}>
        Abbestellen
      </button>
    );
  }
  return (
    <p className="flex flex-wrap items-center gap-x-3 text-xs text-[var(--color-on-surface-variant)]">
      <span>Newsletter für diesen Gast abbestellen?</span>
      <button
        type="button"
        className={cn(linkButton, "text-[var(--color-error)]")}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await onWithdraw();
          } finally {
            setBusy(false);
            setAsking(false);
          }
        }}
      >
        {busy ? "Wird abbestellt…" : "Abbestellen"}
      </button>
      <button type="button" className={linkButton} disabled={busy} onClick={() => setAsking(false)}>
        Abbrechen
      </button>
    </p>
  );
}

/**
 * The guest's newsletter consent: when it was given and the sentence next to
 * the box (MF-13, migration 0069); older consents have neither on record.
 * With `onWithdraw` staff can withdraw it.
 */
function NewsletterConsent({
  at,
  text,
  onWithdraw,
}: {
  at: string | null;
  text: string | null;
  onWithdraw?: () => Promise<void>;
}) {
  const moment = at
    ? `${dayOf(at)}, ${new Date(at).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" })} Uhr`
    : null;
  return (
    <div className="flex items-start gap-2 text-sm text-[var(--color-on-surface)]">
      <Mail className="w-4 h-4 mt-0.5 text-[var(--color-status-confirmed)] flex-shrink-0" aria-hidden />
      <div className="min-w-0">
        <p>Newsletter abonniert{moment ? ` am ${moment}` : ""}</p>
        <p className="text-xs text-[var(--color-on-surface-variant)] break-words">
          {text
            ? `Zugestimmt mit dem Satz: „${text}“`
            : at
              ? "Mit welchem Satz zugestimmt wurde, ist nicht erfasst."
              : "Wann und mit welchem Satz zugestimmt wurde, ist nicht erfasst."}
        </p>
        {onWithdraw && <Unsubscribe onWithdraw={onWithdraw} />}
      </div>
    </div>
  );
}

/** A field of the profile for somebody who may look but not change. */
function ReadOnlyField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-semibold text-[var(--color-on-surface-variant)]">{label}</dt>
      <dd className="text-sm text-[var(--color-on-surface)] mt-1 break-words whitespace-pre-line">{value || "–"}</dd>
    </div>
  );
}

function Stat({ value, label, alert }: { value: React.ReactNode; label: string; alert?: boolean }) {
  return (
    <div className="flex flex-col-reverse justify-end">
      <dt className="text-xs text-[var(--color-on-surface-variant)]">{label}</dt>
      <dd
        className={cn(
          "font-display text-lg font-semibold",
          alert ? "text-[var(--color-error)]" : "text-[var(--color-on-surface)]",
        )}
      >
        {value}
      </dd>
    </div>
  );
}

// Inputs and buttons are 44 px high where fingers are used; with a mouse the
// toolbar stays compact. 16 px text keeps iOS from zooming into a field.
const TOUCH_FIELD = "h-11 text-base pointer-fine:text-sm";
const SELECT =
  "h-11 pointer-fine:h-9 w-full min-w-0 rounded-md bg-[var(--color-surface-container)] px-3 text-base pointer-fine:text-sm text-[var(--color-on-surface)] cursor-pointer";

export default function GuestsPage() {
  const { can } = useAccess();
  const { showNotice } = useAdminStore();
  const canUpdate = can("guests.update");
  const canExport = can("guests.export");
  const canDelete = can("guests.delete");
  const canManage = can("guests.manage");

  const [guests, setGuests] = useState<GuestRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [filter, setFilter] = useState<Filter>("all");
  const [listLength, setListLength] = useState(LIST_PAGE);

  // Detail drawer
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<GuestDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [showAllHistory, setShowAllHistory] = useState(false);

  // Editing
  const [editFirstName, setEditFirstName] = useState("");
  const [editLastName, setEditLastName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editAllergies, setEditAllergies] = useState("");
  const [editVip, setEditVip] = useState(false);
  const [editDirty, setEditDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);

  // Export and delete
  const [exporting, setExporting] = useState<"json" | "csv" | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const exportHeadingId = useId();
  const deleteHeadingId = useId();
  const notesId = useId();

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const data = await api.admin.getGuests();
        if (!cancelled) setGuests(data || []);
      } catch (err) {
        if (!cancelled) setError(adminErrorMessage(err, "Die Gäste konnten nicht geladen werden."));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  // Load detail when selected
  useEffect(() => {
    setDetail(null);
    setDetailError(null);
    setShowAllHistory(false);
    setEditDirty(false);
    setSaveError(null);
    setEmailError(null);
    setExportError(null);
    setConfirmDelete(false);
    setDeleteError(null);
    if (!selectedId) return;
    let cancelled = false;
    setDetailLoading(true);
    api.admin
      .getGuest(selectedId)
      .then((data: GuestDetail) => {
        if (cancelled) return;
        setDetail(data);
        setEditFirstName(data.firstName);
        setEditLastName(data.lastName);
        setEditEmail(displayEmail(data.email));
        setEditPhone(data.phone || "");
        setEditNotes(data.notes || "");
        setEditAllergies(data.allergies || "");
        setEditVip(data.vip);
      })
      .catch((err) => {
        if (cancelled) return;
        setDetailError(
          err instanceof ApiError && err.status === 404
            ? "Diesen Gast gibt es nicht mehr."
            : adminErrorMessage(err, "Der Gast konnte nicht geladen werden."),
        );
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // `reloadKey`: a merge changed the guest that is open.
  }, [selectedId, reloadKey]);

  const filtered = useMemo(() => {
    let list = guests;

    if (filter === "frequent")
      list = list.filter((g) => g.reservationCount >= 5);
    if (filter === "noShows") list = list.filter((g) => g.noShowCount > 0);
    if (filter === "loyalty") list = list.filter((g) => !!g.loyaltyCard);

    // Umlauts, apostrophes, word order and phone notation are the search's
    // business (lib/search.ts). A placeholder address is not an address.
    const query = parseSearch(search);
    if (!query.empty) {
      list = list.filter((g) =>
        matchesSearch(query, [g.firstName, g.lastName, displayEmail(g.email)], g.phone),
      );
    }

    list = [...list].sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case "name":
          cmp = fullName(a).localeCompare(fullName(b), "de");
          break;
        case "email":
          cmp = displayEmail(a.email).localeCompare(displayEmail(b.email), "de");
          break;
        case "phone":
          cmp = (a.phone || "").localeCompare(b.phone || "");
          break;
        case "noShowCount":
          cmp = a.noShowCount - b.noShowCount;
          break;
        case "reservationCount":
          cmp = a.reservationCount - b.reservationCount;
          break;
        case "loyalty": {
          const ap = loyaltyProgress(a.loyaltyCard)?.pct ?? -1;
          const bp = loyaltyProgress(b.loyaltyCard)?.pct ?? -1;
          cmp = ap - bp;
          break;
        }
      }
      return sortDir === "asc" ? cmp : -cmp;
    });

    return list;
  }, [guests, search, sortKey, sortDir, filter]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  const handleEditChange = useCallback(() => {
    setEditDirty(true);
    setSaveError(null);
  }, []);

  // The guest asked to get no more newsletter: the consent goes, with its
  // time and sentence (MF-13).
  async function withdrawNewsletter() {
    if (!detail) return;
    try {
      await api.admin.updateGuest(detail.id, { marketingConsent: false });
      setDetail((prev) =>
        prev ? { ...prev, marketingConsent: false, marketingConsentAt: null, marketingConsentText: null, newsletterWishAt: null } : null,
      );
      showNotice({ text: `Newsletter für ${fullName(detail)} abbestellt` });
    } catch (err) {
      setSaveError(adminErrorMessage(err, "Der Newsletter konnte nicht abbestellt werden."));
    }
  }

  async function saveEdit() {
    if (!detail || saving) return;
    setSaving(true);
    setSaveError(null);
    setEmailError(null);
    try {
      const updated = await api.admin.updateGuest(detail.id, {
        firstName: editFirstName,
        lastName: editLastName,
        email: editEmail,
        phone: editPhone,
        notes: editNotes || null,
        allergies: editAllergies || null,
        vip: editVip,
      });
      const next = {
        firstName: updated.firstName as string,
        lastName: updated.lastName as string,
        email: updated.email as string,
        phone: (updated.phone as string | null) ?? "",
        vip: updated.vip,
      };
      setGuests((prev) => prev.map((g) => (g.id === detail.id ? { ...g, ...next } : g)));
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              ...next,
              notes: updated.notes ?? null,
              allergies: updated.allergies ?? null,
              // The newsletter was ordered for the old address and ends with it.
              ...(next.email === prev.email
                ? {}
                : { marketingConsent: false, marketingConsentAt: null, marketingConsentText: null, newsletterWishAt: null }),
            }
          : null,
      );
      setEditFirstName(next.firstName);
      setEditLastName(next.lastName);
      setEditEmail(displayEmail(next.email));
      setEditPhone(next.phone);
      setEditDirty(false);
      showNotice({ text: `${fullName(next)} gespeichert` });
    } catch (err) {
      const message = adminErrorMessage(err, "Der Gast konnte nicht gespeichert werden.");
      if (err instanceof ApiError && err.fieldErrors?.email) setEmailError(err.fieldErrors.email);
      else setSaveError(message);
    } finally {
      setSaving(false);
    }
  }

  async function exportData(format: "json" | "csv") {
    if (!detail || exporting) return;
    setExporting(format);
    setExportError(null);
    try {
      const file = await api.admin.exportGuest(detail.id, format);
      const filename = file.filename ?? `Gastdaten.${format}`;
      saveFile(file.blob, filename);
      showNotice({ text: `Export gespeichert: ${filename}` });
    } catch (err) {
      setExportError(adminErrorMessage(err, "Der Export konnte nicht erstellt werden."));
    } finally {
      setExporting(null);
    }
  }

  async function deleteGuest() {
    if (!detail || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.admin.deleteGuest(detail.id);
      const name = fullName(detail);
      const kept = detail.reservations.length;
      setGuests((prev) => prev.filter((g) => g.id !== detail.id));
      setEditDirty(false);
      setSelectedId(null);
      showNotice({
        text:
          kept > 0
            ? `${name} wurde gelöscht. ${kept === 1 ? "Die Reservierung bleibt" : `Die ${kept} Reservierungen bleiben`} ohne persönliche Daten erhalten.`
            : `${name} wurde gelöscht.`,
      });
    } catch (err) {
      // The server says what stands in the way (a reservation still ahead).
      setDeleteError(adminErrorMessage(err, "Der Gast konnte nicht gelöscht werden."));
    } finally {
      setDeleting(false);
    }
  }

  // Stats from detail
  const visits = detail?.reservations?.filter((r) => r.status === "completed" || r.status === "seated") ?? [];
  const reservationTotal = detail?.reservations?.length ?? 0;
  const avgPartySize = reservationTotal
    ? Math.round((detail!.reservations.reduce((sum, r) => sum + r.partySize, 0) / reservationTotal) * 10) / 10
    : 0;
  const totalGuestsServed = visits.reduce((sum, r) => sum + r.partySize, 0);
  const cancelledCount = detail?.reservations?.filter((r) => r.status === "cancelled").length ?? 0;
  const noShowRate = detail && reservationTotal > 0 ? Math.round((detail.noShowCount / reservationTotal) * 100) : 0;
  // Newest first, whatever order the server sent.
  const history = useMemo(
    () =>
      [...(detail?.reservations ?? [])].sort(
        (a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time),
      ),
    [detail],
  );
  const lastVisit = history.find((r) => r.status === "completed" || r.status === "seated");
  const shownHistory = showAllHistory ? history : history.slice(0, HISTORY_PREVIEW);
  const detailProgress = loyaltyProgress(detail?.loyaltyCard ?? null);
  const loyaltyStatus = detail?.loyaltyCard ? (LOYALTY_STATUS[detail.loyaltyCard.status] ?? null) : null;
  const sortChoice = SORT_CHOICES.findIndex(([, key, dir]) => key === sortKey && dir === sortDir);
  const narrowed = filter !== "all" || search.trim() !== "";

  return (
    <div className="flex-1 flex flex-col min-w-0">
      <AdminHeader
        title="Gäste"
        subtitle={loading || error ? undefined : guests.length === 1 ? "1 Gast" : `${guests.length} Gäste`}
      />

      <main className="@container flex-1 min-w-0 px-4 sm:px-8 py-4 sm:py-6 flex flex-col gap-4 sm:gap-5">
        {/* Search + filters */}
        <div className="flex items-center gap-3 flex-wrap">
          <label
            className="flex items-center gap-2 bg-[var(--color-surface-container-lowest)] rounded-md px-3 h-[46px] pointer-fine:h-9 border border-[var(--color-surface-container-high)] w-full @xl:w-auto @xl:max-w-sm @xl:flex-1"
            style={{ boxShadow: "var(--shadow-ambient)" }}
          >
            <Search className="w-4 h-4 text-[var(--color-outline)] flex-shrink-0" aria-hidden />
            <span className="sr-only">Gäste suchen</span>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Name, E-Mail oder Telefon…"
              autoComplete="off"
              className="flex-1 min-w-0 h-full text-base pointer-fine:text-sm bg-transparent outline-none text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)]"
            />
          </label>

          <div
            role="radiogroup"
            aria-label="Gäste filtern"
            className="hidden @md:inline-flex items-center gap-0.5 p-0.5 rounded-md bg-[var(--color-surface-container)]"
          >
            {FILTERS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={filter === key}
                onClick={() => setFilter(key)}
                className={cn(
                  "h-11 pointer-fine:h-8 px-3 rounded text-sm pointer-fine:text-xs font-medium whitespace-nowrap transition-colors cursor-pointer",
                  filter === key
                    ? "bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)] shadow-sm"
                    : "text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {/* A phone has no room for four choices side by side. */}
          <label className="@md:hidden flex-1 min-w-0 flex flex-col gap-1 text-xs text-[var(--color-on-surface-variant)]">
            <span>Anzeigen</span>
            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value as Filter)}
              className={SELECT}
            >
              {FILTERS.map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>

          {/* Without the header row there is nothing to tap for sorting. */}
          <label className="@3xl:hidden flex-1 min-w-0 @md:flex-none flex flex-col @md:flex-row @md:items-center gap-1 @md:gap-2 text-xs @md:text-sm text-[var(--color-on-surface-variant)]">
            <span>Sortierung</span>
            <select
              value={sortChoice >= 0 ? sortChoice : 0}
              onChange={(e) => {
                const choice = SORT_CHOICES[Number(e.target.value)];
                setSortKey(choice[1]);
                setSortDir(choice[2]);
              }}
              className={SELECT}
            >
              {SORT_CHOICES.map(([label], index) => (
                <option key={label} value={index}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {loading ? (
          <div className="flex-1 flex items-center justify-center" role="status" aria-label="Gäste werden geladen">
            <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
          </div>
        ) : error ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center">
            <p className="text-sm text-[var(--color-error)] max-w-md" role="alert">
              {error}
            </p>
            <Button variant="secondary" className="h-11" onClick={() => setReloadKey((k) => k + 1)}>
              Erneut versuchen
            </Button>
          </div>
        ) : (
          <>
            <div
              className="bg-[var(--color-surface-container-lowest)] rounded-lg overflow-hidden"
              style={{ boxShadow: "var(--shadow-ambient)" }}
            >
              {/* Header: only where the table has room */}
              <div className={cn("hidden px-6 border-b border-[var(--color-surface-container)]", GRID)}>
                {COLUMNS.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => toggleSort(key)}
                    title={key === "reservationCount" ? "Reservierungen" : undefined}
                    className="min-h-11 text-xs font-semibold text-[var(--color-on-surface-variant)] text-left hover:text-[var(--color-on-surface)] transition-colors flex items-center whitespace-nowrap cursor-pointer"
                  >
                    {label}
                    <SortIcon col={key} sortKey={sortKey} sortDir={sortDir} />
                  </button>
                ))}
              </div>

              {/* Rows */}
              {filtered.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 gap-2 px-6 text-center">
                  <p className="text-sm text-[var(--color-on-surface-variant)]">
                    {guests.length === 0 ? "Noch keine Gäste" : "Keine Gäste gefunden"}
                  </p>
                  {narrowed && (
                    <Button
                      variant="tertiary"
                      className="h-11"
                      onClick={() => {
                        setSearch("");
                        setFilter("all");
                      }}
                    >
                      Suche und Filter zurücksetzen
                    </Button>
                  )}
                </div>
              ) : (
                filtered.slice(0, listLength).map((guest) => {
                  const progress = loyaltyProgress(guest.loyaltyCard);
                  const email = displayEmail(guest.email);
                  const name = fullName(guest);
                  return (
                    <button
                      key={guest.id}
                      type="button"
                      data-guest-row
                      onClick={() => setSelectedId(guest.id)}
                      className={cn(
                        "w-full flex items-center gap-3 px-4 sm:px-6 py-3 min-h-14 border-b border-[var(--color-surface-container-low)] last:border-0 hover:bg-[var(--color-surface-container-low)] transition-colors text-left cursor-pointer",
                        GRID,
                        selectedId === guest.id && "bg-[var(--color-surface-container-low)]",
                      )}
                    >
                      {/* Who it is: always there, at every width */}
                      <span className="flex items-center gap-3 min-w-0 flex-1">
                        <span
                          aria-hidden
                          className="w-8 h-8 rounded-full bg-[var(--color-primary)]/10 flex items-center justify-center flex-shrink-0 text-xs font-bold text-[var(--color-primary)]"
                        >
                          {initials(guest)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2 min-w-0">
                            <span
                              data-guest-name
                              className="text-sm font-medium text-[var(--color-on-surface)] min-w-0 break-words line-clamp-2"
                              title={name}
                            >
                              {name}
                            </span>
                            {guest.vip && <Star className="w-3.5 h-3.5 text-[var(--color-primary)] flex-shrink-0" aria-label="VIP" />}
                            {guest.loyaltyCard && (
                              <Sparkles
                                className="@3xl:hidden w-3.5 h-3.5 text-[var(--color-primary)] flex-shrink-0"
                                aria-label="Treuekarte"
                              />
                            )}
                            {guest.noShowCount > 0 && (
                              <AlertTriangle
                                className="@3xl:hidden w-3.5 h-3.5 text-[var(--color-error)] flex-shrink-0"
                                aria-label={`${guest.noShowCount} No-Shows`}
                              />
                            )}
                          </span>
                          {/* Contact below the name while there are no columns for it */}
                          <span className="@3xl:hidden flex gap-1.5 min-w-0 text-xs text-[var(--color-on-surface-variant)]">
                            <span className="truncate min-w-0">{email || guest.phone || "Keine Kontaktdaten"}</span>
                            {email && guest.phone ? (
                              <span className="hidden @md:inline flex-shrink-0 whitespace-nowrap">· {guest.phone}</span>
                            ) : null}
                          </span>
                        </span>
                      </span>

                      <span
                        className="hidden @3xl:block text-sm text-[var(--color-on-surface-variant)] truncate"
                        title={email || undefined}
                      >
                        {email || "–"}
                      </span>
                      <span className="hidden @3xl:block text-sm text-[var(--color-on-surface-variant)] truncate">
                        {guest.phone || "–"}
                      </span>
                      <span className="hidden @3xl:flex items-center min-w-0">
                        {progress && guest.loyaltyCard ? (
                          <span className="flex items-center gap-2 w-full">
                            <Sparkles className="w-3.5 h-3.5 text-[var(--color-primary)] flex-shrink-0" aria-hidden />
                            <span className="flex-1 min-w-0">
                              <span className="block h-1.5 rounded-full bg-[var(--color-surface-container)] overflow-hidden">
                                <span
                                  className={cn(
                                    "block h-full rounded-full",
                                    guest.loyaltyCard.status === "active"
                                      ? "bg-[var(--color-primary)]"
                                      : "bg-[var(--color-outline)]",
                                  )}
                                  style={{ width: `${progress.pct}%` }}
                                />
                              </span>
                              <span className="block text-[11px] mt-0.5 text-[var(--color-on-surface-variant)] truncate">
                                {progress.label}
                                {guest.loyaltyCard.redeemedCount > 0
                                  ? ` · ${guest.loyaltyCard.redeemedCount}× eingelöst`
                                  : ""}
                              </span>
                            </span>
                          </span>
                        ) : (
                          <span className="text-xs text-[var(--color-outline)]">–</span>
                        )}
                      </span>
                      <span
                        className={cn(
                          "hidden @3xl:block text-sm",
                          guest.noShowCount > 0
                            ? "font-semibold text-[var(--color-error)]"
                            : "text-[var(--color-outline)]",
                        )}
                      >
                        {guest.noShowCount > 0 ? guest.noShowCount : "–"}
                      </span>

                      {/* Reservations: a column in the table, a labelled figure in the short row */}
                      <span className="flex-shrink-0 text-right @3xl:text-left">
                        <span className="font-display text-sm font-semibold text-[var(--color-on-surface)]">
                          {guest.reservationCount}
                        </span>
                        <span className="@3xl:hidden block text-[11px] leading-tight text-[var(--color-on-surface-variant)]">
                          Res.
                        </span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            {filtered.length > listLength && (
              <Button variant="secondary" className="self-center h-11" onClick={() => setListLength((n) => n + LIST_PAGE)}>
                Weitere Gäste anzeigen
              </Button>
            )}
            <p className="text-xs text-[var(--color-on-surface-variant)]" aria-live="polite">
              {narrowed
                ? `${filtered.length} von ${guests.length} ${guests.length === 1 ? "Gast" : "Gästen"}`
                : guests.length === 1
                  ? "1 Gast"
                  : `${guests.length} Gäste`}
            </p>
          </>
        )}
      </main>

      {/* Detail drawer */}
      <Drawer
        open={!!selectedId}
        onClose={() => setSelectedId(null)}
        title="Gast-Details"
        width="max-w-md"
        dirty={editDirty}
      >
        {detailLoading ? (
          <div className="flex items-center justify-center py-16" role="status" aria-label="Gast wird geladen">
            <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
          </div>
        ) : detail ? (
          <div className="space-y-8">
            {/* Profile */}
            {canUpdate ? (
              <form
                className="space-y-4"
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                  if (editDirty) void saveEdit();
                }}
              >
                <div className="grid grid-cols-2 gap-3">
                  <Input
                    id="guest-first-name"
                    label="Vorname"
                    value={editFirstName}
                    autoComplete="off"
                    className={TOUCH_FIELD}
                    onChange={(e) => {
                      setEditFirstName(e.target.value);
                      handleEditChange();
                    }}
                  />
                  <Input
                    id="guest-last-name"
                    label="Nachname"
                    value={editLastName}
                    autoComplete="off"
                    className={TOUCH_FIELD}
                    onChange={(e) => {
                      setEditLastName(e.target.value);
                      handleEditChange();
                    }}
                  />
                </div>
                <Input
                  id="guest-email"
                  label="E-Mail"
                  type="email"
                  inputMode="email"
                  value={editEmail}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="Keine E-Mail-Adresse hinterlegt"
                  error={emailError ?? undefined}
                  aria-invalid={emailError ? true : undefined}
                  className={TOUCH_FIELD}
                  onChange={(e) => {
                    setEditEmail(e.target.value);
                    setEmailError(null);
                    handleEditChange();
                  }}
                />
                {detail.marketingConsent && (
                  <NewsletterConsent
                    at={detail.marketingConsentAt}
                    text={detail.marketingConsentText}
                    onWithdraw={withdrawNewsletter}
                  />
                )}
                <NewsletterWish at={detail.newsletterWishAt} onWithdraw={withdrawNewsletter} />
                <Input
                  id="guest-phone"
                  label="Telefon"
                  type="tel"
                  inputMode="tel"
                  value={editPhone}
                  autoComplete="off"
                  className={TOUCH_FIELD}
                  onChange={(e) => {
                    setEditPhone(e.target.value);
                    handleEditChange();
                  }}
                />
                <Input
                  id="guest-allergies"
                  label="Allergien"
                  value={editAllergies}
                  maxLength={500}
                  autoComplete="off"
                  className={TOUCH_FIELD}
                  onChange={(e) => {
                    setEditAllergies(e.target.value);
                    handleEditChange();
                  }}
                />
                <label className="flex items-center gap-3 min-h-11 text-sm text-[var(--color-on-surface)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editVip}
                    onChange={(e) => {
                      setEditVip(e.target.checked);
                      handleEditChange();
                    }}
                    className="w-5 h-5 accent-[var(--color-primary)]"
                  />
                  VIP
                </label>
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor={notesId}
                    className="text-sm font-medium text-[var(--color-on-surface-variant)]"
                  >
                    Notizen
                  </label>
                  <textarea
                    id={notesId}
                    value={editNotes}
                    onChange={(e) => {
                      setEditNotes(e.target.value);
                      handleEditChange();
                    }}
                    rows={3}
                    className="w-full rounded-md border border-[var(--color-outline-variant)] bg-[var(--color-surface-container-lowest)] px-3 py-2 text-base pointer-fine:text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] focus:outline-none focus:border-[var(--color-primary)]"
                    placeholder="Notizen zum Gast…"
                  />
                </div>

                {saveError && (
                  <p className="text-sm text-[var(--color-error)]" role="alert">
                    {saveError}
                  </p>
                )}
                {editDirty && (
                  <Button type="submit" disabled={saving} className="w-full h-11">
                    {saving ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Speichern…
                      </>
                    ) : (
                      <>
                        <Save className="w-4 h-4" />
                        Änderungen speichern
                      </>
                    )}
                  </Button>
                )}
              </form>
            ) : (
              <div className="space-y-4">
                <dl className="space-y-4">
                  <ReadOnlyField label="Name" value={fullName(detail)} />
                  <ReadOnlyField label="E-Mail" value={displayEmail(detail.email)} />
                  <ReadOnlyField label="Telefon" value={detail.phone || ""} />
                  {detail.vip && <ReadOnlyField label="VIP" value="Ja" />}
                  {detail.allergies && <ReadOnlyField label="Allergien" value={detail.allergies} />}
                  <ReadOnlyField label="Notizen" value={detail.notes || ""} />
                </dl>
                {detail.marketingConsent && (
                  <NewsletterConsent at={detail.marketingConsentAt} text={detail.marketingConsentText} />
                )}
                <NewsletterWish at={detail.newsletterWishAt} />
                <p className="text-xs text-[var(--color-on-surface-variant)]">
                  Sie können Gästedaten ansehen, aber nicht ändern.
                </p>
              </div>
            )}

            {/* Not over unsaved changes: the profile loads again after a merge. */}
            {canManage && !editDirty && (
              <Duplicates
                key={`${detail.id}-${reloadKey}`}
                self={{
                  id: detail.id,
                  firstName: detail.firstName,
                  lastName: detail.lastName,
                  email: displayEmail(detail.email),
                  phone: detail.phone ?? "",
                  notes: detail.notes ?? "",
                  noShowCount: detail.noShowCount,
                  reservationCount: detail.reservations.length,
                  hasCard: !!detail.loyaltyCard,
                }}
                onMerged={(keptId) => {
                  setReloadKey((k) => k + 1);
                  setSelectedId(keptId);
                  showNotice({ text: "Gäste zusammengeführt" });
                }}
              />
            )}

            {/* Stats */}
            <section>
              <SectionHeading>Statistik</SectionHeading>
              <dl className="grid grid-cols-3 gap-x-3 gap-y-4">
                <Stat value={reservationTotal} label="Reservierungen" />
                <Stat value={visits.length} label="Besuche" />
                <Stat value={totalGuestsServed} label="Personen gesamt" />
                <Stat value={String(avgPartySize).replace(".", ",")} label="Personen im Schnitt" />
                <Stat
                  alert={detail.noShowCount > 0}
                  value={
                    <>
                      {detail.noShowCount}
                      {detail.noShowCount > 0 ? (
                        <span className="text-xs font-normal"> ({noShowRate} %)</span>
                      ) : null}
                    </>
                  }
                  label="No-Shows"
                />
                <Stat value={cancelledCount} label="Storniert" />
              </dl>
              {lastVisit && (
                <p className="text-sm text-[var(--color-on-surface-variant)] mt-4">
                  Letzter Besuch:{" "}
                  <span className="text-[var(--color-on-surface)] font-medium">
                    {germanDate(lastVisit.date)}, {clock(lastVisit.time)}
                  </span>
                </p>
              )}
            </section>

            {/* Loyalty card */}
            <section>
              <SectionHeading>Treueprogramm</SectionHeading>
              {detail.loyaltyCard ? (
                <div className="rounded-lg bg-[var(--color-surface-container-low)] p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[var(--color-on-surface)] break-words">
                        {detail.loyaltyCard.program.rewardTitle ||
                          (detail.loyaltyCard.program.mode === "stamp" ? "Stempelkarte" : "Punktekarte")}
                      </p>
                      <p className="text-xs text-[var(--color-on-surface-variant)] font-mono mt-0.5">
                        {detail.loyaltyCard.cardNumber}
                      </p>
                    </div>
                    <DotLabel color={loyaltyStatus?.color ?? "var(--color-outline)"}>
                      {loyaltyStatus?.label ?? detail.loyaltyCard.status}
                    </DotLabel>
                  </div>

                  {detailProgress && (
                    <div>
                      <div className="flex items-center justify-between text-xs text-[var(--color-on-surface-variant)] mb-1">
                        <span>{detail.loyaltyCard.program.mode === "stamp" ? "Stempel" : "Punkte"}</span>
                        <span className="font-medium text-[var(--color-on-surface)]">{detailProgress.label}</span>
                      </div>
                      <div className="h-2 rounded-full bg-[var(--color-surface-container-high)] overflow-hidden">
                        <div
                          className={cn(
                            "h-full rounded-full",
                            detail.loyaltyCard.status === "active"
                              ? "bg-[var(--color-primary)]"
                              : "bg-[var(--color-outline)]",
                          )}
                          style={{ width: `${detailProgress.pct}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <dl className="grid grid-cols-3 gap-2 pt-1">
                    <div>
                      <dt className="text-xs text-[var(--color-on-surface-variant)]">Eingelöst</dt>
                      <dd className="text-sm font-medium text-[var(--color-on-surface)]">
                        {detail.loyaltyCard.redeemedCount}×
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-[var(--color-on-surface-variant)]">Ausgestellt</dt>
                      <dd className="text-sm font-medium text-[var(--color-on-surface)]">
                        {dayOf(detail.loyaltyCard.issuedAt)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-[var(--color-on-surface-variant)]">Zuletzt genutzt</dt>
                      <dd className="text-sm font-medium text-[var(--color-on-surface)]">
                        {detail.loyaltyCard.lastUsedAt ? dayOf(detail.loyaltyCard.lastUsedAt) : "–"}
                      </dd>
                    </div>
                  </dl>
                  {detail.loyaltyCard.expiresAt && (
                    <p className="text-xs text-[var(--color-on-surface-variant)]">
                      Läuft ab am{" "}
                      <span className="text-[var(--color-on-surface)] font-medium">
                        {dayOf(detail.loyaltyCard.expiresAt)}
                      </span>
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-sm text-[var(--color-on-surface-variant)]">Keine Treuekarte</p>
              )}
            </section>

            {/* Reservations, newest first */}
            <section>
              <SectionHeading>Reservierungen</SectionHeading>
              {history.length === 0 ? (
                <p className="text-sm text-[var(--color-on-surface-variant)]">Keine Reservierungen</p>
              ) : (
                <>
                  <ul className="space-y-3" data-guest-history>
                    {shownHistory.map((r) => (
                      <li key={r.id} className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[var(--color-on-surface)]">
                            {germanDate(r.date)}, {clock(r.time)}
                          </p>
                          <p className="text-xs text-[var(--color-on-surface-variant)]">
                            {personsLabel(r.partySize)}
                            {r.table ? ` · ${r.table.name}` : ""}
                          </p>
                        </div>
                        <DotLabel color={STATUS_COLORS[r.status] ?? "var(--color-outline)"}>
                          {STATUS_LABELS[r.status as ReservationStatus] ?? r.status}
                        </DotLabel>
                      </li>
                    ))}
                  </ul>
                  {history.length > HISTORY_PREVIEW && (
                    <Button
                      variant="tertiary"
                      className="h-11 mt-2 -ml-5"
                      onClick={() => setShowAllHistory((v) => !v)}
                      aria-expanded={showAllHistory}
                    >
                      {showAllHistory ? "Weniger anzeigen" : `Alle ${history.length} anzeigen`}
                    </Button>
                  )}
                </>
              )}
            </section>

            {/* Requests under data protection law */}
            {(canExport || canDelete) && (
              <section className="space-y-6 pt-6 border-t border-[var(--color-surface-container)]">
                {canExport && (
                  <div role="group" aria-labelledby={exportHeadingId}>
                    <SectionHeading id={exportHeadingId}>Daten exportieren</SectionHeading>
                    <p className="text-sm text-[var(--color-on-surface-variant)] -mt-2 mb-3">
                      Alles, was zu diesem Gast gespeichert ist: Profil, Reservierungen, Treuekarte, Anmeldungen und
                      Buchungen. Zum Beispiel für eine Auskunft nach der DSGVO.
                    </p>
                    <div className="grid grid-cols-2 gap-3">
                      <Button
                        variant="secondary"
                        className="h-11 px-3"
                        disabled={exporting !== null}
                        onClick={() => exportData("csv")}
                      >
                        {exporting === "csv" ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Download className="w-4 h-4" />
                        )}
                        Als CSV-Datei
                      </Button>
                      <Button
                        variant="secondary"
                        className="h-11 px-3"
                        disabled={exporting !== null}
                        onClick={() => exportData("json")}
                      >
                        {exporting === "json" ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Download className="w-4 h-4" />
                        )}
                        Als JSON-Datei
                      </Button>
                    </div>
                    {exportError && (
                      <p className="text-sm text-[var(--color-error)] mt-3" role="alert">
                        {exportError}
                      </p>
                    )}
                  </div>
                )}

                {canDelete && (
                  <div role="group" aria-labelledby={deleteHeadingId}>
                    <SectionHeading id={deleteHeadingId}>Gast löschen</SectionHeading>
                    {!confirmDelete ? (
                      <>
                        <p className="text-sm text-[var(--color-on-surface-variant)] -mt-2 mb-3">
                          Entfernt den Gast und seine persönlichen Daten. Die Reservierungen bleiben für die
                          Statistik erhalten, ohne Namen und Kontaktdaten.
                        </p>
                        <Button
                          variant="destructive"
                          className="h-11 w-full"
                          onClick={() => {
                            setConfirmDelete(true);
                            setDeleteError(null);
                          }}
                        >
                          <Trash2 className="w-4 h-4" />
                          Gast löschen
                        </Button>
                      </>
                    ) : (
                      <div
                        role="alertdialog"
                        aria-label={`${fullName(detail)} löschen`}
                        className="-mt-1 border-l-4 border-[var(--color-error)] pl-4 space-y-3"
                      >
                        <p className="text-sm font-semibold text-[var(--color-on-surface)] break-words">
                          {fullName(detail)} wirklich löschen?
                        </p>
                        <ul className="text-sm text-[var(--color-on-surface)] space-y-1.5 list-disc pl-5">
                          <li>Name, E-Mail, Telefon und Notizen werden gelöscht.</li>
                          {reservationTotal > 0 && (
                            <li>
                              {reservationTotal === 1
                                ? "Die Reservierung bleibt"
                                : `Die ${reservationTotal} Reservierungen bleiben`}{" "}
                              für die Statistik erhalten, ohne persönliche Daten, Notizen und Anlass.
                            </li>
                          )}
                          {detail.loyaltyCard && <li>Die Treuekarte wird mit ihrem Guthaben gelöscht.</li>}
                          <li className="font-semibold">Das lässt sich nicht rückgängig machen.</li>
                        </ul>
                        {editDirty && (
                          <p className="text-sm text-[var(--color-on-surface-variant)]">
                            Ihre ungespeicherten Änderungen an diesem Gast gehen dabei verloren.
                          </p>
                        )}
                        {deleteError && (
                          <p className="text-sm text-[var(--color-error)] font-medium" role="alert">
                            {deleteError}
                          </p>
                        )}
                        <div className="flex flex-col-reverse gap-3 pt-1 sm:grid sm:grid-cols-2">
                          <Button
                            variant="secondary"
                            className="h-11 px-3"
                            autoFocus
                            disabled={deleting}
                            onClick={() => {
                              setConfirmDelete(false);
                              setDeleteError(null);
                            }}
                          >
                            Abbrechen
                          </Button>
                          <Button variant="destructive" className="h-11 px-3" disabled={deleting} onClick={deleteGuest}>
                            {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                            Endgültig löschen
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </section>
            )}
          </div>
        ) : (
          <p className="text-sm text-[var(--color-on-surface-variant)] py-8 text-center" role={detailError ? "alert" : undefined}>
            {detailError ?? "Gast nicht gefunden"}
          </p>
        )}
      </Drawer>
    </div>
  );
}
