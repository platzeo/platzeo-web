"use client";

import { useState, useEffect, useCallback } from "react";
import { useSession } from "next-auth/react";
import {
  Plus,
  Loader2,
  X,
  Check,
  Pencil,
  Trash2,
  Store,
  KeyRound,
  Mail,
  Send,
  AlertTriangle,
  Lock,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { api, ApiError } from "@/lib/api";
import { ROLE_LABELS } from "@/components/account/account-settings";

// ── Roles ───────────────────────────────────────────────────────────

const roleBadgeClass: Record<string, string> = {
  platform_admin:   "bg-[var(--color-primary)]/10 text-[var(--color-primary)]",
  org_owner:        "bg-[var(--color-tertiary-container)] text-[var(--color-tertiary)]",
  restaurant_owner: "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)]",
  manager:          "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)]",
  host:             "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)]",
};

const PLATFORM_ROLE_OPTIONS = [
  { value: "platform_admin", label: ROLE_LABELS.platform_admin },
  { value: "org_owner",      label: ROLE_LABELS.org_owner },
];
const RESTAURANT_ROLE_OPTIONS = [
  { value: "restaurant_owner", label: ROLE_LABELS.restaurant_owner },
  { value: "manager",          label: ROLE_LABELS.manager },
  { value: "host",             label: ROLE_LABELS.host },
];

function RoleBadge({ role }: { role: string }) {
  return (
    <span className={`text-xs font-bold uppercase tracking-[0.05em] px-2 py-0.5 rounded-sm whitespace-nowrap ${roleBadgeClass[role] ?? roleBadgeClass.host}`}>
      {ROLE_LABELS[role] ?? role}
    </span>
  );
}

// ── Helpers ─────────────────────────────────────────────────────────

function timeAgo(isoDate: string | null) {
  if (!isoDate) return "Nie";
  const diff = Date.now() - new Date(isoDate).getTime();
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return "Gerade eben";
  if (minutes < 60) return `vor ${minutes} Min.`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `vor ${hours} Std.`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `vor ${days} Tg.`;
  return new Date(isoDate).toLocaleDateString("de");
}

function StatusCell({ user }: { user: any }) {
  if (user.invitePending) {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-status-pending)]">
        <Mail className="w-3 h-3" /> Eingeladen
      </span>
    );
  }
  if (!user.lastLoginAt) {
    return <span className="text-xs text-[var(--color-outline)]">Nie angemeldet</span>;
  }
  return <span className="text-xs text-[var(--color-on-surface-variant)]">{timeAgo(user.lastLoginAt)}</span>;
}

type Banner = { kind: "error" | "success" | "warning"; text: string } | null;

function BannerBox({ banner, onClose, className = "" }: { banner: Banner; onClose: () => void; className?: string }) {
  if (!banner) return null;
  const styles = {
    error:   "bg-[var(--color-error-container)] text-[var(--color-error)]",
    success: "bg-[var(--color-tertiary-container)] text-[var(--color-tertiary)]",
    warning: "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface)]",
  }[banner.kind];
  return (
    <div className={`p-3 rounded-lg text-sm flex items-start justify-between gap-3 ${styles} ${className}`}>
      <span className="flex items-start gap-2">
        {banner.kind === "warning" && <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />}
        {banner.text}
      </span>
      <button onClick={onClose} className="flex-shrink-0"><X className="w-4 h-4" /></button>
    </div>
  );
}

const EMPTY_INVITE = { firstName: "", lastName: "", email: "", role: "host", orgId: "", restaurantId: "" };

// ── Page ────────────────────────────────────────────────────────────

export default function UsersPage() {
  const { data: session } = useSession();
  const myId = session?.user?.id;
  const isPlatformAdmin = session?.user?.role === "platform_admin";

  const roleOptions = isPlatformAdmin
    ? [...PLATFORM_ROLE_OPTIONS, ...RESTAURANT_ROLE_OPTIONS]
    : RESTAURANT_ROLE_OPTIONS;

  const [users, setUsers] = useState<any[]>([]);
  const [restaurants, setRestaurants] = useState<any[]>([]);
  const [organisations, setOrganisations] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [pageBanner, setPageBanner] = useState<Banner>(null);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");

  // Invite modal
  const [showInvite, setShowInvite] = useState(false);
  const [inviteForm, setInviteForm] = useState(EMPTY_INVITE);
  const [inviteBanner, setInviteBanner] = useState<Banner>(null);
  const [inviteLoading, setInviteLoading] = useState(false);

  // Detail modal
  const [selectedUser, setSelectedUser] = useState<any>(null);
  const [modalBanner, setModalBanner] = useState<Banner>(null);
  const [editMode, setEditMode] = useState(false);
  const [editForm, setEditForm] = useState({ firstName: "", lastName: "", email: "", role: "host", orgId: "" });
  const [editLoading, setEditLoading] = useState(false);
  const [userRestaurants, setUserRestaurants] = useState<any[]>([]);
  const [restaurantsLoading, setRestaurantsLoading] = useState(false);
  const [busyRestaurantId, setBusyRestaurantId] = useState<string | null>(null);

  // Password / access
  const [pwMode, setPwMode] = useState(false);
  const [pwForm, setPwForm] = useState({ newPassword: "", confirm: "" });
  const [pwLoading, setPwLoading] = useState(false);
  const [resetLoading, setResetLoading] = useState(false);
  const [inviteResendLoading, setInviteResendLoading] = useState(false);

  // Delete
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteLoading, setDeleteLoading] = useState(false);

  const load = useCallback(async (): Promise<any[]> => {
    // Load independently: a failing side list (e.g. organisations for an
    // org owner) must not blank the whole page.
    const [u, r, o] = await Promise.allSettled([
      api.platform.getUsers(),
      api.platform.getRestaurants(),
      api.platform.getOrganisations(),
    ]);
    const list = u.status === "fulfilled" ? u.value || [] : [];
    if (u.status === "fulfilled") setUsers(list);
    else setPageBanner({ kind: "error", text: u.reason?.message || "Nutzer konnten nicht geladen werden" });
    setRestaurants(r.status === "fulfilled" ? r.value || [] : []);
    setOrganisations(o.status === "fulfilled" ? o.value || [] : []);
    setLoading(false);
    return list;
  }, []);

  useEffect(() => { load(); }, [load]);

  async function loadUserRestaurants(userId: string) {
    setRestaurantsLoading(true);
    try {
      const data = await api.platform.getUserRestaurants(userId);
      setUserRestaurants(data || []);
    } catch (err: any) {
      setUserRestaurants([]);
      setModalBanner({ kind: "error", text: err.message });
    } finally {
      setRestaurantsLoading(false);
    }
  }

  /** Re-fetch the list and keep the open detail modal in sync with it. */
  async function refresh(selectedId?: string) {
    const fresh = await load();
    if (selectedId) {
      const row = fresh.find((u: any) => u.id === selectedId);
      if (row) setSelectedUser(row);
    }
  }

  // ── Invite ──

  async function handleInvite() {
    setInviteBanner(null);
    if (!inviteForm.firstName.trim() || !inviteForm.lastName.trim() || !inviteForm.email.trim()) {
      setInviteBanner({ kind: "error", text: "Vorname, Nachname und E-Mail sind erforderlich" });
      return;
    }
    setInviteLoading(true);
    try {
      const created = await api.platform.inviteUser({
        firstName: inviteForm.firstName.trim(),
        lastName: inviteForm.lastName.trim(),
        email: inviteForm.email.trim(),
        role: inviteForm.role,
        orgId: inviteForm.orgId || null,
        restaurantId: inviteForm.restaurantId || null,
      });
      setShowInvite(false);
      setInviteForm(EMPTY_INVITE);
      setPageBanner(
        created.emailSent
          ? { kind: "success", text: `Einladung an ${created.email} gesendet.` }
          : { kind: "warning", text: `Konto für ${created.email} angelegt, aber die Einladungs-E-Mail konnte nicht gesendet werden. Bitte über „Einladung erneut senden“ erneut versuchen.` }
      );
      await load();
    } catch (err: any) {
      if (err instanceof ApiError && err.status === 409) {
        setInviteBanner({ kind: "error", text: `${err.message}. Bestehende Nutzer können über die Nutzerliste Restaurants zugewiesen werden.` });
      } else {
        setInviteBanner({ kind: "error", text: err.message });
      }
    } finally {
      setInviteLoading(false);
    }
  }

  // ── Detail: edit ──

  async function handleSaveEdit() {
    if (!selectedUser) return;
    setModalBanner(null);
    if (!editForm.firstName.trim() || !editForm.lastName.trim() || !editForm.email.trim()) {
      setModalBanner({ kind: "error", text: "Vorname, Nachname und E-Mail sind erforderlich" });
      return;
    }
    setEditLoading(true);
    try {
      const payload: Record<string, unknown> = {
        firstName: editForm.firstName.trim(),
        lastName: editForm.lastName.trim(),
        email: editForm.email.trim(),
        role: editForm.role,
      };
      if (isPlatformAdmin) payload.orgId = editForm.orgId || null;
      await api.platform.updateUser(selectedUser.id, payload);
      setEditMode(false);
      setModalBanner({ kind: "success", text: "Änderungen gespeichert." });
      await refresh(selectedUser.id);
    } catch (err: any) {
      setModalBanner({ kind: "error", text: err.message });
    } finally {
      setEditLoading(false);
    }
  }

  // ── Detail: password & access ──

  async function handleSetPassword() {
    if (!selectedUser) return;
    setModalBanner(null);
    if (pwForm.newPassword.length < 8) {
      setModalBanner({ kind: "error", text: "Das Passwort muss mindestens 8 Zeichen lang sein" });
      return;
    }
    if (pwForm.newPassword !== pwForm.confirm) {
      setModalBanner({ kind: "error", text: "Die Passwörter stimmen nicht überein" });
      return;
    }
    setPwLoading(true);
    try {
      await api.platform.setUserPassword(selectedUser.id, pwForm.newPassword);
      setPwMode(false);
      setPwForm({ newPassword: "", confirm: "" });
      setModalBanner({ kind: "success", text: "Passwort wurde gesetzt. Offene Reset-/Einladungslinks sind damit ungültig." });
      await refresh(selectedUser.id);
    } catch (err: any) {
      setModalBanner({ kind: "error", text: err.message });
    } finally {
      setPwLoading(false);
    }
  }

  async function handleSendReset() {
    if (!selectedUser) return;
    setModalBanner(null);
    setResetLoading(true);
    try {
      await api.platform.sendUserPasswordReset(selectedUser.id);
      setModalBanner({ kind: "success", text: `Reset-Link an ${selectedUser.email} gesendet (1 Stunde gültig).` });
    } catch (err: any) {
      setModalBanner({ kind: "error", text: err.message });
    } finally {
      setResetLoading(false);
    }
  }

  async function handleResendInvite() {
    if (!selectedUser) return;
    setModalBanner(null);
    setInviteResendLoading(true);
    try {
      await api.platform.resendUserInvite(selectedUser.id);
      setModalBanner({ kind: "success", text: `Einladung an ${selectedUser.email} gesendet (72 Stunden gültig).` });
      await refresh(selectedUser.id);
    } catch (err: any) {
      setModalBanner({ kind: "error", text: err.message });
    } finally {
      setInviteResendLoading(false);
    }
  }

  // ── Detail: delete ──

  async function handleDelete() {
    if (!selectedUser) return;
    setDeleteLoading(true);
    setModalBanner(null);
    try {
      await api.platform.deleteUser(selectedUser.id);
      const name = `${selectedUser.firstName} ${selectedUser.lastName}`;
      closeDetail();
      setPageBanner({ kind: "success", text: `${name} wurde gelöscht.` });
      await load();
    } catch (err: any) {
      setModalBanner({ kind: "error", text: err.message });
      setConfirmDelete(false);
    } finally {
      setDeleteLoading(false);
    }
  }

  // ── Detail: restaurant memberships ──

  async function handleAssignRestaurant(restaurantId: string) {
    if (!selectedUser || !restaurantId) return;
    setModalBanner(null);
    setBusyRestaurantId(restaurantId);
    try {
      await api.platform.assignUserRestaurant(selectedUser.id, restaurantId);
      await loadUserRestaurants(selectedUser.id);
      await refresh(selectedUser.id);
    } catch (err: any) {
      setModalBanner({ kind: "error", text: err.message });
    } finally {
      setBusyRestaurantId(null);
    }
  }

  async function handleChangeMembershipRole(restaurantId: string, role: string) {
    if (!selectedUser) return;
    setModalBanner(null);
    setBusyRestaurantId(restaurantId);
    try {
      await api.platform.updateUserRestaurantRole(selectedUser.id, restaurantId, role);
      setUserRestaurants((list) => list.map((ur) => (ur.restaurantId === restaurantId ? { ...ur, role } : ur)));
    } catch (err: any) {
      setModalBanner({ kind: "error", text: err.message });
    } finally {
      setBusyRestaurantId(null);
    }
  }

  async function handleRemoveRestaurant(restaurantId: string) {
    if (!selectedUser) return;
    setModalBanner(null);
    setBusyRestaurantId(restaurantId);
    try {
      await api.platform.removeUserRestaurant(selectedUser.id, restaurantId);
      await loadUserRestaurants(selectedUser.id);
      await refresh(selectedUser.id);
    } catch (err: any) {
      setModalBanner({ kind: "error", text: err.message });
    } finally {
      setBusyRestaurantId(null);
    }
  }

  // ── Modal open / close ──

  function openDetail(user: any) {
    setSelectedUser(user);
    setEditForm({
      firstName: user.firstName || "",
      lastName: user.lastName || "",
      email: user.email || "",
      role: user.role,
      orgId: user.orgId || "",
    });
    setEditMode(false);
    setPwMode(false);
    setPwForm({ newPassword: "", confirm: "" });
    setConfirmDelete(false);
    setModalBanner(null);
    loadUserRestaurants(user.id);
  }

  function closeDetail() {
    setSelectedUser(null);
    setEditMode(false);
    setPwMode(false);
    setConfirmDelete(false);
    setModalBanner(null);
  }

  function openInvite() {
    setInviteForm(EMPTY_INVITE);
    setInviteBanner(null);
    setShowInvite(true);
  }

  // ── Derived ──

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
      </div>
    );
  }

  const needle = search.trim().toLowerCase();
  const filteredUsers = users.filter((u) => {
    if (roleFilter && u.role !== roleFilter) return false;
    if (!needle) return true;
    return `${u.firstName} ${u.lastName} ${u.email} ${u.orgName ?? ""}`.toLowerCase().includes(needle);
  });

  const assignedRestaurantIds = new Set(userRestaurants.map((ur) => ur.restaurantId));
  const availableRestaurants = restaurants.filter((r) => !assignedRestaurantIds.has(r.id));
  const orgOptions = [
    { value: "", label: "Keine Organisation" },
    ...organisations.map((o) => ({ value: o.id, label: o.name })),
  ];
  const inviteRestaurantOptions = [
    { value: "", label: "Kein Restaurant (später zuweisen)" },
    ...restaurants
      .filter((r) => !inviteForm.orgId || r.orgId === inviteForm.orgId)
      .map((r) => ({ value: r.id, label: `${r.name}${r.city ? ` (${r.city})` : ""}` })),
  ];
  const pendingInvites = users.filter((u) => u.invitePending).length;
  const canManageSelected = !!selectedUser?.manageable;
  const isSelf = !!selectedUser && selectedUser.id === myId;

  return (
    <div className="flex-1 flex flex-col">
      <header className="flex items-center justify-between pl-14 pr-4 md:px-8 py-4 sm:py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <div>
          <h1 className="font-display text-xl font-semibold text-[var(--color-on-surface)]">Nutzer</h1>
          <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
            {users.length} Nutzer{pendingInvites > 0 ? ` · ${pendingInvites} offene Einladung${pendingInvites === 1 ? "" : "en"}` : ""}
          </p>
        </div>
        <Button size="sm" variant="primary" onClick={openInvite}>
          <Plus className="w-3.5 h-3.5" />
          Nutzer einladen
        </Button>
      </header>

      <BannerBox banner={pageBanner} onClose={() => setPageBanner(null)} className="mx-4 sm:mx-8 mt-4" />

      <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8">
        {/* Search & filter */}
        <div className="mb-4 flex flex-wrap items-end gap-4">
          <input
            type="text"
            placeholder="Name, E-Mail oder Organisation suchen..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="input-underline w-full max-w-sm py-2 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent"
          />
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="input-underline py-2 text-sm text-[var(--color-on-surface)] bg-transparent cursor-pointer"
          >
            <option value="">Alle Rollen</option>
            {roleOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>

        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg overflow-hidden" style={{ boxShadow: "var(--shadow-ambient)" }}>
          <div className="overflow-x-auto">
            <div className="grid grid-cols-[1fr_200px_150px_90px_120px] px-6 py-3 border-b border-[var(--color-surface-container)] min-w-[720px]">
              {["Nutzer", "E-Mail", "Rolle", "Restaurants", "Letzter Login"].map((h) => (
                <span key={h} className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">{h}</span>
              ))}
            </div>

            {filteredUsers.map((user) => (
              <div
                key={user.id}
                onClick={() => openDetail(user)}
                className="grid grid-cols-[1fr_200px_150px_90px_120px] px-6 py-4 border-b border-[var(--color-surface-container-low)] last:border-0 hover:bg-[var(--color-surface-container-low)] transition-colors cursor-pointer min-w-[720px]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-full bg-[var(--color-primary)]/10 flex items-center justify-center flex-shrink-0">
                    <span className="text-xs font-bold text-[var(--color-primary)] uppercase">
                      {(user.firstName || "?")[0]}{(user.lastName || "?")[0]}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">
                      {user.firstName} {user.lastName}
                      {user.id === myId && <span className="ml-2 text-xs font-normal text-[var(--color-outline)]">(Sie)</span>}
                    </p>
                    <p className="text-xs text-[var(--color-on-surface-variant)] truncate">
                      {user.orgName ? `${user.orgName} · ` : ""}Seit {new Date(user.createdAt).toLocaleDateString("de")}
                    </p>
                  </div>
                </div>
                <p className="self-center text-sm text-[var(--color-on-surface-variant)] truncate pr-3">{user.email}</p>
                <div className="self-center"><RoleBadge role={user.role} /></div>
                <p className="self-center text-sm text-[var(--color-on-surface-variant)]">
                  {user.restaurantCount ?? 0}
                </p>
                <div className="self-center"><StatusCell user={user} /></div>
              </div>
            ))}

            {filteredUsers.length === 0 && (
              <p className="px-6 py-8 text-sm text-[var(--color-on-surface-variant)] text-center">Keine Nutzer gefunden</p>
            )}
          </div>
        </div>
      </main>

      {/* ── Invite User Modal ── */}
      <Modal open={showInvite} onClose={() => setShowInvite(false)} title="Nutzer einladen">
        <form
          className="space-y-5"
          onSubmit={(e) => { e.preventDefault(); handleInvite(); }}
        >
          <BannerBox banner={inviteBanner} onClose={() => setInviteBanner(null)} />
          <div className="grid grid-cols-2 gap-4">
            <Input
              label="Vorname *"
              value={inviteForm.firstName}
              onChange={(e) => setInviteForm((f) => ({ ...f, firstName: e.target.value }))}
              placeholder="Maria"
              autoComplete="off"
            />
            <Input
              label="Nachname *"
              value={inviteForm.lastName}
              onChange={(e) => setInviteForm((f) => ({ ...f, lastName: e.target.value }))}
              placeholder="Müller"
              autoComplete="off"
            />
          </div>
          <Input
            label="E-Mail *"
            type="email"
            value={inviteForm.email}
            onChange={(e) => setInviteForm((f) => ({ ...f, email: e.target.value }))}
            placeholder="maria@example.de"
            autoComplete="off"
          />
          <div className="grid grid-cols-2 gap-4">
            <Select
              label="Rolle"
              value={inviteForm.role}
              onChange={(e) => setInviteForm((f) => ({ ...f, role: e.target.value }))}
              options={roleOptions}
            />
            {isPlatformAdmin && (
              <Select
                label="Organisation"
                value={inviteForm.orgId}
                onChange={(e) => setInviteForm((f) => ({ ...f, orgId: e.target.value, restaurantId: "" }))}
                options={orgOptions}
              />
            )}
          </div>
          <Select
            label="Restaurant"
            value={inviteForm.restaurantId}
            onChange={(e) => setInviteForm((f) => ({ ...f, restaurantId: e.target.value }))}
            options={inviteRestaurantOptions}
          />
          <p className="text-xs text-[var(--color-on-surface-variant)]">
            Der Nutzer erhält eine E-Mail mit einem 72 Stunden gültigen Link, um sein Passwort festzulegen.
          </p>
          <div className="flex gap-3 pt-2">
            <Button type="button" variant="secondary" onClick={() => setShowInvite(false)} className="flex-1">
              Abbrechen
            </Button>
            <Button
              type="submit"
              disabled={!inviteForm.email || !inviteForm.firstName || !inviteForm.lastName || inviteLoading}
              className="flex-1"
            >
              {inviteLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <><Send className="w-3.5 h-3.5" /> Einladen</>}
            </Button>
          </div>
        </form>
      </Modal>

      {/* ── User Detail Modal ── */}
      <Modal
        open={!!selectedUser}
        onClose={closeDetail}
        title={selectedUser ? `${selectedUser.firstName} ${selectedUser.lastName}` : "Nutzer"}
        className="max-w-2xl"
      >
        {selectedUser && (
          <div className="space-y-6">
            <BannerBox banner={modalBanner} onClose={() => setModalBanner(null)} />

            {!canManageSelected && (
              <div className="flex items-center gap-2 text-xs text-[var(--color-on-surface-variant)] bg-[var(--color-surface-container-low)] rounded-lg px-3 py-2">
                <Lock className="w-3.5 h-3.5" />
                Dieses Konto liegt außerhalb Ihres Verwaltungsbereichs und kann nur angesehen werden.
              </div>
            )}

            {/* Actions */}
            {canManageSelected && (
              <div className="flex items-center justify-end gap-2">
                {editMode ? (
                  <>
                    <Button size="sm" variant="secondary" onClick={() => { setEditMode(false); setModalBanner(null); }}>Abbrechen</Button>
                    <Button size="sm" onClick={handleSaveEdit} disabled={editLoading}>
                      {editLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <><Check className="w-3.5 h-3.5" /> Speichern</>}
                    </Button>
                  </>
                ) : (
                  <Button size="sm" variant="secondary" onClick={() => { setEditMode(true); setPwMode(false); setConfirmDelete(false); setModalBanner(null); }}>
                    <Pencil className="w-3.5 h-3.5" /> Bearbeiten
                  </Button>
                )}
              </div>
            )}

            {/* User info / edit form */}
            {editMode ? (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <Input
                    label="Vorname *"
                    value={editForm.firstName}
                    onChange={(e) => setEditForm((f) => ({ ...f, firstName: e.target.value }))}
                  />
                  <Input
                    label="Nachname *"
                    value={editForm.lastName}
                    onChange={(e) => setEditForm((f) => ({ ...f, lastName: e.target.value }))}
                  />
                </div>
                <Input
                  label="E-Mail (Login) *"
                  type="email"
                  value={editForm.email}
                  onChange={(e) => setEditForm((f) => ({ ...f, email: e.target.value }))}
                />
                <div className="grid grid-cols-2 gap-4">
                  <Select
                    label="Rolle"
                    value={editForm.role}
                    onChange={(e) => setEditForm((f) => ({ ...f, role: e.target.value }))}
                    options={roleOptions.some((o) => o.value === editForm.role)
                      ? roleOptions
                      : [{ value: editForm.role, label: ROLE_LABELS[editForm.role] ?? editForm.role }, ...roleOptions]}
                  />
                  {isPlatformAdmin && (
                    <Select
                      label="Organisation"
                      value={editForm.orgId}
                      onChange={(e) => setEditForm((f) => ({ ...f, orgId: e.target.value }))}
                      options={orgOptions}
                    />
                  )}
                </div>
                {isSelf && editForm.role !== selectedUser.role && (
                  <p className="text-xs text-[var(--color-error)]">
                    Achtung: Sie ändern Ihre eigene Rolle. Der Zugriff auf diesen Bereich kann dadurch verloren gehen.
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {[
                  ["E-Mail", selectedUser.email],
                  ["Organisation", selectedUser.orgName || "-"],
                  ["Letzter Login", selectedUser.lastLoginAt ? timeAgo(selectedUser.lastLoginAt) : "Nie"],
                  ["Registriert", new Date(selectedUser.createdAt).toLocaleDateString("de")],
                ].map(([label, value]) => (
                  <div key={label} className="flex justify-between gap-4 text-sm py-2 border-b border-[var(--color-surface-container-low)]">
                    <span className="text-[var(--color-on-surface-variant)]">{label}</span>
                    <span className="font-medium text-[var(--color-on-surface)] text-right break-all">{value}</span>
                  </div>
                ))}
                <div className="flex justify-between items-center text-sm py-2 border-b border-[var(--color-surface-container-low)]">
                  <span className="text-[var(--color-on-surface-variant)]">Rolle</span>
                  <RoleBadge role={selectedUser.role} />
                </div>
                <div className="flex justify-between items-center text-sm py-2">
                  <span className="text-[var(--color-on-surface-variant)]">Status</span>
                  <StatusCell user={selectedUser} />
                </div>
              </div>
            )}

            {/* Password & access */}
            {!editMode && canManageSelected && (
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-3">
                  Passwort & Zugang
                </p>
                {pwMode ? (
                  <form
                    className="space-y-4 bg-[var(--color-surface-container-low)] rounded-lg p-4"
                    onSubmit={(e) => { e.preventDefault(); handleSetPassword(); }}
                  >
                    <Input
                      label="Neues Passwort *"
                      type="password"
                      value={pwForm.newPassword}
                      onChange={(e) => setPwForm((f) => ({ ...f, newPassword: e.target.value }))}
                      placeholder="Mind. 8 Zeichen"
                      autoComplete="new-password"
                    />
                    <Input
                      label="Bestätigen *"
                      type="password"
                      value={pwForm.confirm}
                      onChange={(e) => setPwForm((f) => ({ ...f, confirm: e.target.value }))}
                      autoComplete="new-password"
                    />
                    <p className="text-xs text-[var(--color-on-surface-variant)]">
                      Das Passwort gilt sofort. Teilen Sie es dem Nutzer auf sicherem Weg mit - oder senden Sie stattdessen einen Reset-Link.
                    </p>
                    <div className="flex gap-2 justify-end">
                      <Button type="button" size="sm" variant="secondary" onClick={() => { setPwMode(false); setPwForm({ newPassword: "", confirm: "" }); setModalBanner(null); }}>
                        Abbrechen
                      </Button>
                      <Button type="submit" size="sm" disabled={pwLoading || !pwForm.newPassword || !pwForm.confirm}>
                        {pwLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <><Check className="w-3.5 h-3.5" /> Passwort setzen</>}
                      </Button>
                    </div>
                  </form>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" onClick={() => { setPwMode(true); setConfirmDelete(false); setModalBanner(null); }}>
                      <KeyRound className="w-3.5 h-3.5" /> Passwort setzen
                    </Button>
                    <Button size="sm" variant="secondary" onClick={handleSendReset} disabled={resetLoading}>
                      {resetLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <><Mail className="w-3.5 h-3.5" /> Reset-Link senden</>}
                    </Button>
                    {(selectedUser.invitePending || !selectedUser.lastLoginAt) && (
                      <Button size="sm" variant="secondary" onClick={handleResendInvite} disabled={inviteResendLoading}>
                        {inviteResendLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <><Send className="w-3.5 h-3.5" /> Einladung erneut senden</>}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Restaurant memberships */}
            {!editMode && (
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-3">
                  Restaurant-Zuweisungen
                </p>
                <div className="bg-[var(--color-surface-container-low)] rounded-lg overflow-hidden">
                  {restaurantsLoading ? (
                    <div className="flex items-center justify-center py-4">
                      <Loader2 className="w-4 h-4 animate-spin text-[var(--color-outline)]" />
                    </div>
                  ) : (
                    <>
                      {userRestaurants.map((ur) => {
                        const busy = busyRestaurantId === ur.restaurantId;
                        return (
                          <div key={ur.restaurantId} className="flex items-center gap-3 px-4 py-3 border-b border-[var(--color-surface-container)] last:border-0">
                            <Store className="w-4 h-4 text-[var(--color-outline)] flex-shrink-0" />
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">{ur.restaurantName}</p>
                              {ur.restaurantCity && <p className="text-xs text-[var(--color-on-surface-variant)]">{ur.restaurantCity}</p>}
                            </div>
                            {canManageSelected ? (
                              <>
                                <select
                                  value={ur.role}
                                  disabled={busy}
                                  onChange={(e) => handleChangeMembershipRole(ur.restaurantId, e.target.value)}
                                  className="input-underline py-1 text-xs text-[var(--color-on-surface)] bg-transparent cursor-pointer"
                                  title="Rolle in diesem Restaurant"
                                >
                                  {(RESTAURANT_ROLE_OPTIONS.some((o) => o.value === ur.role)
                                    ? RESTAURANT_ROLE_OPTIONS
                                    : [{ value: ur.role, label: ROLE_LABELS[ur.role] ?? ur.role }, ...RESTAURANT_ROLE_OPTIONS]
                                  ).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                                </select>
                                <button
                                  onClick={() => handleRemoveRestaurant(ur.restaurantId)}
                                  disabled={busy}
                                  className="text-xs text-[var(--color-error)] hover:underline disabled:opacity-50"
                                >
                                  {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : "Entfernen"}
                                </button>
                              </>
                            ) : (
                              <span className="text-xs text-[var(--color-on-surface-variant)]">{ROLE_LABELS[ur.role] ?? ur.role}</span>
                            )}
                          </div>
                        );
                      })}
                      {userRestaurants.length === 0 && (
                        <p className="px-4 py-3 text-sm text-[var(--color-on-surface-variant)]">
                          Keine Restaurants zugewiesen{canManageSelected && selectedUser.role !== "platform_admin" ? " - der Nutzer sieht nach dem Login kein Restaurant." : ""}
                        </p>
                      )}
                    </>
                  )}
                </div>

                {canManageSelected && availableRestaurants.length > 0 && (
                  <div className="mt-3">
                    <Select
                      label="Restaurant zuweisen"
                      value=""
                      disabled={busyRestaurantId !== null}
                      onChange={(e) => {
                        if (e.target.value) handleAssignRestaurant(e.target.value);
                      }}
                      options={[
                        { value: "", label: "Restaurant auswählen..." },
                        ...availableRestaurants.map((r) => ({ value: r.id, label: `${r.name}${r.city ? ` (${r.city})` : ""}` })),
                      ]}
                    />
                  </div>
                )}
              </div>
            )}

            {/* Delete */}
            {!editMode && canManageSelected && !isSelf && (
              <div className="pt-2 border-t border-[var(--color-surface-container)]">
                {confirmDelete ? (
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="text-sm text-[var(--color-on-surface)]">Diesen Nutzer endgültig löschen?</span>
                    <Button size="sm" variant="secondary" onClick={() => setConfirmDelete(false)}>Abbrechen</Button>
                    <Button size="sm" variant="destructive" onClick={handleDelete} disabled={deleteLoading}>
                      {deleteLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <><Trash2 className="w-3.5 h-3.5" /> Ja, löschen</>}
                    </Button>
                  </div>
                ) : (
                  <>
                    <Button size="sm" variant="destructive" onClick={() => { setConfirmDelete(true); setPwMode(false); }}>
                      <Trash2 className="w-3.5 h-3.5" /> Nutzer löschen
                    </Button>
                    <p className="text-xs text-[var(--color-on-surface-variant)] mt-1">
                      Entfernt das Konto und alle Restaurant-Zuweisungen dauerhaft.
                    </p>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
