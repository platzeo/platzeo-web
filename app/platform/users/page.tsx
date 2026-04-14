"use client";

import { useState, useEffect } from "react";
import { Plus, Loader2, X, Check, Pencil, UserX, Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { api } from "@/lib/api";

const roleConfig: Record<string, { label: string; class: string }> = {
  platform_admin:    { label: "Platform Admin",    class: "bg-[var(--color-primary)]/10 text-[var(--color-primary)]" },
  org_owner:         { label: "Org Owner",         class: "bg-[var(--color-tertiary-container)] text-[var(--color-tertiary)]" },
  restaurant_owner:  { label: "Restaurant Owner",  class: "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)]" },
  manager:           { label: "Manager",           class: "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)]" },
  host:              { label: "Host",              class: "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)]" },
};

const ROLES = [
  { value: "platform_admin",   label: "Platform Admin" },
  { value: "org_owner",        label: "Org Owner" },
  { value: "restaurant_owner", label: "Restaurant Owner" },
  { value: "manager",          label: "Manager" },
  { value: "host",             label: "Host" },
];

function timeAgo(isoDate: string | null) {
  if (!isoDate) return "Nie";
  const diff = Date.now() - new Date(isoDate).getTime();
  const hours = Math.floor(diff / 3_600_000);
  if (hours < 1) return "Gerade eben";
  if (hours < 24) return `vor ${hours}h`;
  const days = Math.floor(hours / 24);
  return `vor ${days}d`;
}

export default function UsersPage() {
  const [users, setUsers] = useState<any[]>([]);
  const [restaurants, setRestaurants] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  // Invite modal
  const [showInvite, setShowInvite] = useState(false);
  const [inviteForm, setInviteForm] = useState({ firstName: "", lastName: "", email: "", role: "host" });
  const [inviteLoading, setInviteLoading] = useState(false);

  // Detail modal
  const [selectedUser, setSelectedUser] = useState<any>(null);
  const [editMode, setEditMode] = useState(false);
  const [editRole, setEditRole] = useState("host");
  const [editLoading, setEditLoading] = useState(false);
  const [userRestaurants, setUserRestaurants] = useState<any[]>([]);
  const [restaurantsLoading, setRestaurantsLoading] = useState(false);

  async function load() {
    try {
      const [u, r] = await Promise.all([
        api.platform.getUsers(),
        api.platform.getRestaurants(),
      ]);
      setUsers(u || []);
      setRestaurants(r || []);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  async function loadUserRestaurants(userId: string) {
    setRestaurantsLoading(true);
    try {
      const data = await api.platform.getUserRestaurants(userId);
      setUserRestaurants(data || []);
    } catch {
      setUserRestaurants([]);
    } finally {
      setRestaurantsLoading(false);
    }
  }

  async function handleInvite() {
    if (!inviteForm.email || !inviteForm.firstName || !inviteForm.lastName) return;
    setInviteLoading(true);
    try {
      await api.platform.inviteUser(inviteForm);
      setShowInvite(false);
      setInviteForm({ firstName: "", lastName: "", email: "", role: "host" });
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setInviteLoading(false);
    }
  }

  async function handleRoleUpdate() {
    if (!selectedUser) return;
    setEditLoading(true);
    try {
      await api.platform.updateUser(selectedUser.id, { role: editRole });
      setEditMode(false);
      await load();
      setSelectedUser((u: any) => u ? { ...u, role: editRole } : null);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setEditLoading(false);
    }
  }

  async function handleAssignRestaurant(restaurantId: string) {
    if (!selectedUser || !restaurantId) return;
    try {
      await api.platform.assignUserRestaurant(selectedUser.id, restaurantId);
      await loadUserRestaurants(selectedUser.id);
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function handleRemoveRestaurant(restaurantId: string) {
    if (!selectedUser) return;
    try {
      await api.platform.removeUserRestaurant(selectedUser.id, restaurantId);
      await loadUserRestaurants(selectedUser.id);
    } catch (err: any) {
      setError(err.message);
    }
  }

  function openDetail(user: any) {
    setSelectedUser(user);
    setEditRole(user.role);
    setEditMode(false);
    loadUserRestaurants(user.id);
  }

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
      </div>
    );
  }

  const filteredUsers = search
    ? users.filter((u) =>
        `${u.firstName} ${u.lastName} ${u.email}`.toLowerCase().includes(search.toLowerCase())
      )
    : users;

  const assignedRestaurantIds = new Set(userRestaurants.map((ur) => ur.restaurantId));
  const availableRestaurants = restaurants.filter((r) => !assignedRestaurantIds.has(r.id));

  return (
    <div className="flex-1 flex flex-col">
      <header className="flex items-center justify-between pl-14 pr-4 md:px-8 py-4 sm:py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <div>
          <h1 className="font-display text-xl font-semibold text-[var(--color-on-surface)]">Nutzer</h1>
          <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">{users.length} Nutzer registriert</p>
        </div>
        <Button size="sm" variant="primary" onClick={() => setShowInvite(true)}>
          <Plus className="w-3.5 h-3.5" />
          Nutzer einladen
        </Button>
      </header>

      {error && (
        <div className="mx-8 mt-4 p-3 rounded-lg bg-[var(--color-error-container)] text-sm text-[var(--color-error)] flex items-center justify-between">
          {error}
          <button onClick={() => setError(null)}><X className="w-4 h-4" /></button>
        </div>
      )}

      <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8">
        {/* Search */}
        <div className="mb-4">
          <input
            type="text"
            placeholder="Nutzer suchen..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="input-underline w-full max-w-sm py-2 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent"
          />
        </div>

        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg overflow-hidden" style={{ boxShadow: "var(--shadow-ambient)" }}>
          <div className="overflow-x-auto">
          <div className="grid grid-cols-[1fr_180px_140px_100px] px-6 py-3 border-b border-[var(--color-surface-container)] min-w-[550px]">
            {["Nutzer", "E-Mail", "Rolle", "Letzter Login"].map((h) => (
              <span key={h} className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">{h}</span>
            ))}
          </div>

          {filteredUsers.map((user) => {
            const role = roleConfig[user.role] || roleConfig.host;
            return (
              <div
                key={user.id}
                onClick={() => openDetail(user)}
                className="grid grid-cols-[1fr_180px_140px_100px] px-6 py-4 border-b border-[var(--color-surface-container-low)] last:border-0 hover:bg-[var(--color-surface-container-low)] transition-colors cursor-pointer min-w-[550px]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-full bg-[var(--color-primary)]/10 flex items-center justify-center flex-shrink-0">
                    <span className="text-xs font-bold text-[var(--color-primary)]">
                      {(user.firstName || "?")[0]}{(user.lastName || "?")[0]}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">
                      {user.firstName} {user.lastName}
                    </p>
                    <p className="text-xs text-[var(--color-on-surface-variant)]">
                      Seit {new Date(user.createdAt).toLocaleDateString("de")}
                    </p>
                  </div>
                </div>
                <p className="self-center text-sm text-[var(--color-on-surface-variant)] truncate">{user.email}</p>
                <div className="self-center">
                  <span className={`text-xs font-bold uppercase tracking-[0.05em] px-2 py-0.5 rounded-sm ${role.class}`}>
                    {role.label}
                  </span>
                </div>
                <p className="self-center text-xs text-[var(--color-on-surface-variant)]">
                  {timeAgo(user.lastLoginAt)}
                </p>
              </div>
            );
          })}

          {filteredUsers.length === 0 && (
            <p className="px-6 py-8 text-sm text-[var(--color-on-surface-variant)] text-center">Keine Nutzer gefunden</p>
          )}
          </div>
        </div>
      </main>

      {/* ── Invite User Modal ── */}
      <Modal open={showInvite} onClose={() => setShowInvite(false)} title="Nutzer einladen">
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-4">
            <Input
              label="Vorname *"
              value={inviteForm.firstName}
              onChange={(e) => setInviteForm((f) => ({ ...f, firstName: e.target.value }))}
              placeholder="Maria"
            />
            <Input
              label="Nachname *"
              value={inviteForm.lastName}
              onChange={(e) => setInviteForm((f) => ({ ...f, lastName: e.target.value }))}
              placeholder="Müller"
            />
          </div>
          <Input
            label="E-Mail *"
            type="email"
            value={inviteForm.email}
            onChange={(e) => setInviteForm((f) => ({ ...f, email: e.target.value }))}
            placeholder="maria@example.de"
          />
          <Select
            label="Rolle"
            value={inviteForm.role}
            onChange={(e) => setInviteForm((f) => ({ ...f, role: e.target.value }))}
            options={ROLES}
          />
          <div className="flex gap-3 pt-2">
            <Button variant="secondary" onClick={() => setShowInvite(false)} className="flex-1">
              Abbrechen
            </Button>
            <Button
              onClick={handleInvite}
              disabled={!inviteForm.email || !inviteForm.firstName || !inviteForm.lastName || inviteLoading}
              className="flex-1"
            >
              {inviteLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : "Einladen"}
            </Button>
          </div>
        </div>
      </Modal>

      {/* ── User Detail Modal ── */}
      <Modal
        open={!!selectedUser}
        onClose={() => { setSelectedUser(null); setEditMode(false); }}
        title={selectedUser ? `${selectedUser.firstName} ${selectedUser.lastName}` : "Nutzer"}
        className="max-w-2xl"
      >
        {selectedUser && (
          <div className="space-y-6">
            {/* Actions */}
            <div className="flex items-center justify-end gap-2">
              {editMode ? (
                <>
                  <Button size="sm" variant="secondary" onClick={() => setEditMode(false)}>Abbrechen</Button>
                  <Button size="sm" onClick={handleRoleUpdate} disabled={editLoading}>
                    {editLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <><Check className="w-3.5 h-3.5" /> Speichern</>}
                  </Button>
                </>
              ) : (
                <Button size="sm" variant="secondary" onClick={() => setEditMode(true)}>
                  <Pencil className="w-3.5 h-3.5" /> Bearbeiten
                </Button>
              )}
            </div>

            {/* User info */}
            <div className="space-y-3">
              <div className="flex justify-between text-sm py-2 border-b border-[var(--color-surface-container-low)]">
                <span className="text-[var(--color-on-surface-variant)]">E-Mail</span>
                <span className="font-medium text-[var(--color-on-surface)]">{selectedUser.email}</span>
              </div>
              <div className="flex justify-between items-center text-sm py-2 border-b border-[var(--color-surface-container-low)]">
                <span className="text-[var(--color-on-surface-variant)]">Rolle</span>
                {editMode ? (
                  <select
                    value={editRole}
                    onChange={(e) => setEditRole(e.target.value)}
                    className="input-underline py-1 text-sm text-[var(--color-on-surface)] bg-transparent appearance-none cursor-pointer"
                  >
                    {ROLES.map((r) => (
                      <option key={r.value} value={r.value}>{r.label}</option>
                    ))}
                  </select>
                ) : (
                  <span className={`text-xs font-bold uppercase tracking-[0.05em] px-2 py-0.5 rounded-sm ${(roleConfig[selectedUser.role] || roleConfig.host).class}`}>
                    {(roleConfig[selectedUser.role] || roleConfig.host).label}
                  </span>
                )}
              </div>
              <div className="flex justify-between text-sm py-2 border-b border-[var(--color-surface-container-low)]">
                <span className="text-[var(--color-on-surface-variant)]">Organisation</span>
                <span className="font-medium text-[var(--color-on-surface)]">{selectedUser.orgName || "-"}</span>
              </div>
              <div className="flex justify-between text-sm py-2 border-b border-[var(--color-surface-container-low)]">
                <span className="text-[var(--color-on-surface-variant)]">Letzter Login</span>
                <span className="font-medium text-[var(--color-on-surface)]">{timeAgo(selectedUser.lastLoginAt)}</span>
              </div>
              <div className="flex justify-between text-sm py-2">
                <span className="text-[var(--color-on-surface-variant)]">Registriert</span>
                <span className="font-medium text-[var(--color-on-surface)]">
                  {new Date(selectedUser.createdAt).toLocaleDateString("de")}
                </span>
              </div>
            </div>

            {/* Restaurant assignments */}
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
                    {userRestaurants.map((ur) => (
                      <div key={ur.restaurantId} className="flex items-center gap-3 px-4 py-3 border-b border-[var(--color-surface-container)] last:border-0">
                        <Store className="w-4 h-4 text-[var(--color-outline)] flex-shrink-0" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">{ur.restaurantName}</p>
                          <p className="text-xs text-[var(--color-on-surface-variant)]">{ur.role}</p>
                        </div>
                        <button
                          onClick={() => handleRemoveRestaurant(ur.restaurantId)}
                          className="text-xs text-[var(--color-error)] hover:underline"
                        >
                          Entfernen
                        </button>
                      </div>
                    ))}
                    {userRestaurants.length === 0 && (
                      <p className="px-4 py-3 text-sm text-[var(--color-on-surface-variant)]">Keine Restaurants zugewiesen</p>
                    )}
                  </>
                )}
              </div>

              {availableRestaurants.length > 0 && (
                <div className="mt-3">
                  <Select
                    label="Restaurant zuweisen"
                    value=""
                    onChange={(e) => {
                      if (e.target.value) handleAssignRestaurant(e.target.value);
                    }}
                    options={[
                      { value: "", label: "Restaurant auswählen..." },
                      ...availableRestaurants.map((r) => ({ value: r.id, label: `${r.name} (${r.city})` })),
                    ]}
                  />
                </div>
              )}
            </div>

            {/* Deactivate */}
            {selectedUser.role !== "platform_admin" && (
              <div className="pt-2 border-t border-[var(--color-surface-container)]">
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={async () => {
                    try {
                      await api.platform.updateUser(selectedUser.id, { role: "host" });
                      setSelectedUser(null);
                      await load();
                    } catch (err: any) {
                      setError(err.message);
                    }
                  }}
                >
                  <UserX className="w-3.5 h-3.5" /> Nutzer deaktivieren
                </Button>
                <p className="text-xs text-[var(--color-on-surface-variant)] mt-1">Setzt die Rolle auf Host und entfernt Admin-Berechtigungen.</p>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
