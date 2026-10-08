"use client";

import { useState, useEffect, useMemo } from "react";
import { Building2, Plus, Store, Loader2, Pencil, Trash2, X, Check, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { api } from "@/lib/api";
import { PLAN_LIST, PLANS as PLAN_DEFS } from "@/lib/billing/plans";

type PlatformPlan = "starter" | "pro" | "kette";

const planConfig: Record<PlatformPlan, { label: string; class: string }> = {
  starter: { label: PLAN_DEFS.starter.name, class: "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)]" },
  pro:     { label: PLAN_DEFS.pro.name, class: "bg-[var(--color-tertiary-container)] text-[var(--color-tertiary)]" },
  kette:   { label: PLAN_DEFS.kette.name, class: "bg-[var(--color-primary)]/10 text-[var(--color-primary)]" },
};

const PLANS = PLAN_LIST.map((p) => ({ value: p.id, label: p.name }));

export default function OrganisationsPage() {
  const [orgs, setOrgs] = useState<any[]>([]);
  const [restaurants, setRestaurants] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  // People who could own the selected organisation: members of its restaurants.
  const [ownerCandidates, setOwnerCandidates] = useState<any[]>([]);
  const [ownerSaving, setOwnerSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Create modal
  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState({ name: "", billingEmail: "", plan: "starter" });
  const [createLoading, setCreateLoading] = useState(false);

  // Detail/edit modal
  const [selectedOrg, setSelectedOrg] = useState<any>(null);
  const [editMode, setEditMode] = useState(false);
  const [editForm, setEditForm] = useState({ name: "", billingEmail: "", plan: "starter" });
  const [editLoading, setEditLoading] = useState(false);

  // Delete
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);

  // Search
  const [search, setSearch] = useState("");

  async function load() {
    try {
      const [o, r, u] = await Promise.all([
        api.platform.getOrganisations(),
        api.platform.getRestaurants(),
        api.platform.getUsers(),
      ]);
      setOrgs(o || []);
      setRestaurants(r || []);
      setUsers(u || []);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  const orgRestaurantsMap = (orgId: string) => restaurants.filter((r) => r.orgId === orgId);
  const unassignedRestaurants = restaurants.filter((r) => !r.orgId);
  const orgOwners = (orgId: string) => users.filter((u) => u.orgId === orgId && u.role === "org_owner");

  // Members of the organisation's restaurants, owners first. Platform
  // accounts keep their role and are not offered.
  async function loadOwnerCandidates(orgId: string) {
    setOwnerCandidates([]);
    try {
      const lists = await Promise.all(
        restaurants.filter((r) => r.orgId === orgId).map((r) => api.platform.getRestaurantUsers(r.id)),
      );
      const byId = new Map<string, any>();
      for (const member of lists.flat()) {
        if (member.accountRole === "platform_admin" || member.accountRole === "platform_support") continue;
        const known = byId.get(member.userId);
        if (!known || (member.role === "restaurant_owner" && known.role !== "restaurant_owner")) {
          byId.set(member.userId, member);
        }
      }
      setOwnerCandidates(
        [...byId.values()].sort(
          (a, b) =>
            Number(b.role === "restaurant_owner") - Number(a.role === "restaurant_owner") ||
            `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, "de"),
        ),
      );
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function handleAssignOwner(orgId: string, userId: string) {
    setOwnerSaving(true);
    try {
      await api.platform.updateUser(userId, { role: "org_owner", orgId });
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setOwnerSaving(false);
    }
  }

  const filteredOrgs = useMemo(() => {
    if (!search) return orgs;
    const q = search.toLowerCase();
    return orgs.filter(o =>
      o.name.toLowerCase().includes(q) ||
      o.billingEmail.toLowerCase().includes(q) ||
      o.plan.toLowerCase().includes(q)
    );
  }, [orgs, search]);

  async function handleCreate() {
    if (!createForm.name || !createForm.billingEmail) return;
    setCreateLoading(true);
    try {
      await api.platform.createOrganisation(createForm);
      setShowCreate(false);
      setCreateForm({ name: "", billingEmail: "", plan: "starter" });
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setCreateLoading(false);
    }
  }

  async function handleEdit() {
    if (!selectedOrg || !editForm.name || !editForm.billingEmail) return;
    setEditLoading(true);
    try {
      await api.platform.updateOrganisation(selectedOrg.id, editForm);
      setSelectedOrg(null);
      setEditMode(false);
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setEditLoading(false);
    }
  }

  async function handleDelete(orgId: string) {
    setDeleteLoading(true);
    try {
      await api.platform.deleteOrganisation(orgId);
      setDeleteConfirm(null);
      setSelectedOrg(null);
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setDeleteLoading(false);
    }
  }

  async function handleRemoveRestaurantFromOrg(restaurantId: string) {
    try {
      await api.platform.updateRestaurant(restaurantId, { orgId: null });
      await load();
      // Update the selected org's view
      if (selectedOrg) {
        const updated = orgs.find((o) => o.id === selectedOrg.id);
        if (updated) setSelectedOrg(updated);
      }
    } catch (err: any) {
      setError(err.message);
    }
  }

  function openDetail(org: any) {
    setSelectedOrg(org);
    setEditForm({ name: org.name, billingEmail: org.billingEmail, plan: org.plan });
    setEditMode(false);
    void loadOwnerCandidates(org.id);
  }

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col">
      <header className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pl-14 pr-4 md:px-8 py-4 sm:py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <div>
          <h1 className="font-display text-lg sm:text-xl font-semibold text-[var(--color-on-surface)]">Organisationen</h1>
          <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">{orgs.length} Org-Accounts</p>
        </div>
        <div className="flex items-center gap-3 w-full sm:w-auto">
          <div className="flex items-center gap-2 bg-[var(--color-surface-container-low)] rounded-md px-3 h-9 border border-[var(--color-surface-container-high)] flex-1 sm:w-56">
            <Search className="w-3.5 h-3.5 text-[var(--color-outline)] flex-shrink-0" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Suchen…"
              className="flex-1 text-sm bg-transparent outline-none text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)]"
            />
          </div>
          <Button size="sm" variant="primary" onClick={() => setShowCreate(true)}>
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Organisation erstellen</span>
            <span className="sm:hidden">Erstellen</span>
          </Button>
        </div>
      </header>

      {error && (
        <div className="mx-8 mt-4 p-3 rounded-lg bg-[var(--color-error-container)] text-sm text-[var(--color-error)] flex items-center justify-between">
          {error}
          <button onClick={() => setError(null)}><X className="w-4 h-4" /></button>
        </div>
      )}

      <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {filteredOrgs.map((org) => {
            const orgRests = orgRestaurantsMap(org.id);
            const totalRes = orgRests.reduce((s: number, r: any) => s + (r.reservationCount || 0), 0);
            const cfg = planConfig[org.plan as PlatformPlan] || planConfig.starter;
            return (
              <div
                key={org.id}
                onClick={() => openDetail(org)}
                className="bg-[var(--color-surface-container-lowest)] rounded-lg overflow-hidden cursor-pointer hover:shadow-lg transition-shadow"
                style={{ boxShadow: "var(--shadow-ambient)" }}
              >
                <div className="px-6 pt-5 pb-4 border-b border-[var(--color-surface-container)]">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-lg bg-[var(--color-surface-container-low)] flex items-center justify-center flex-shrink-0">
                        <Building2 className="w-5 h-5 text-[var(--color-on-surface-variant)]" />
                      </div>
                      <div>
                        <p className="font-display text-base font-semibold text-[var(--color-on-surface)]">{org.name}</p>
                        <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">{org.billingEmail}</p>
                        {org.restaurantCount > 0 && org.ownerCount === 0 && (
                          <p className="text-xs text-[var(--color-status-pending)] mt-1" data-testid="org-no-owner">
                            Kein Organisationsinhaber
                          </p>
                        )}
                      </div>
                    </div>
                    <span className={`text-xs font-bold uppercase tracking-[0.05em] px-2 py-0.5 rounded-sm flex-shrink-0 ${cfg.class}`}>
                      {cfg.label}
                    </span>
                  </div>
                </div>

                <div className="px-6 py-4 grid grid-cols-3 gap-4 border-b border-[var(--color-surface-container-low)]">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">Restaurants</p>
                    <p className="font-display text-xl font-semibold text-[var(--color-on-surface)] mt-0.5">{org.restaurantCount}</p>
                    {org.archivedCount > 0 && (
                      <p className="text-xs text-[var(--color-on-surface-variant)]">dazu {org.archivedCount} archiviert</p>
                    )}
                  </div>
                  <div>
                    <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">Res. / Monat</p>
                    <p className="font-display text-xl font-semibold text-[var(--color-on-surface)] mt-0.5">{totalRes}</p>
                  </div>
                  <div>
                    <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">Erstellt</p>
                    <p className="text-sm text-[var(--color-on-surface)] mt-1">
                      {new Date(org.createdAt).toLocaleDateString("de")}
                    </p>
                  </div>
                </div>

                <div className="px-6 py-3 space-y-1">
                  {orgRests.map((r: any) => (
                    <div key={r.id} className="flex items-center gap-2.5 py-1.5">
                      <Store className="w-3.5 h-3.5 text-[var(--color-outline)] flex-shrink-0" />
                      <p className="text-sm text-[var(--color-on-surface)] flex-1 truncate">{r.name}</p>
                      <span className="text-xs text-[var(--color-on-surface-variant)]">
                        {r.city}
                        {r.status === "archived" ? `${r.city ? ", " : ""}archiviert` : ""}
                      </span>
                      <span
                        className={`w-2 h-2 rounded-full flex-shrink-0 ${r.status === "active" ? "bg-[var(--color-status-confirmed)]" : r.status === "suspended" ? "bg-[var(--color-status-no-show)]" : r.status === "archived" ? "bg-[var(--color-outline)]" : "bg-[var(--color-status-pending)]"}`}
                      />
                    </div>
                  ))}
                </div>
              </div>
            );
          })}

          <button
            onClick={() => setShowCreate(true)}
            className="rounded-lg p-8 border-2 border-dashed border-[var(--color-outline-variant)] flex flex-col items-center justify-center gap-2 text-[var(--color-on-surface-variant)] hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] transition-colors min-h-[200px]"
          >
            <Plus className="w-6 h-6" />
            <span className="text-sm font-bold uppercase tracking-[0.05em]">Organisation hinzufügen</span>
          </button>
        </div>
      </main>

      {/* ── Create Organisation Modal ── */}
      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="Organisation erstellen">
        <div className="space-y-5">
          <Input
            label="Name *"
            value={createForm.name}
            onChange={(e) => setCreateForm((f) => ({ ...f, name: e.target.value }))}
            placeholder="z. B. Gastro GmbH"
          />
          <Input
            label="Billing E-Mail *"
            type="email"
            value={createForm.billingEmail}
            onChange={(e) => setCreateForm((f) => ({ ...f, billingEmail: e.target.value }))}
            placeholder="billing@gastro.de"
          />
          <Select
            label="Plan"
            value={createForm.plan}
            onChange={(e) => setCreateForm((f) => ({ ...f, plan: e.target.value }))}
            options={PLANS}
          />
          <div className="flex gap-3 pt-2">
            <Button variant="secondary" onClick={() => setShowCreate(false)} className="flex-1">
              Abbrechen
            </Button>
            <Button
              onClick={handleCreate}
              disabled={!createForm.name || !createForm.billingEmail || createLoading}
              className="flex-1"
            >
              {createLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : "Erstellen"}
            </Button>
          </div>
        </div>
      </Modal>

      {/* ── Organisation Detail/Edit Modal ── */}
      <Modal
        open={!!selectedOrg}
        onClose={() => { setSelectedOrg(null); setEditMode(false); }}
        title={selectedOrg?.name ?? "Organisation"}
        className="max-w-2xl"
      >
        {selectedOrg && (
          <div className="space-y-6">
            {/* Header actions */}
            <div className="flex items-center justify-end gap-2">
              {editMode ? (
                <>
                  <Button size="sm" variant="secondary" onClick={() => setEditMode(false)}>Abbrechen</Button>
                  <Button size="sm" onClick={handleEdit} disabled={editLoading}>
                    {editLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <><Check className="w-3.5 h-3.5" /> Speichern</>}
                  </Button>
                </>
              ) : (
                <>
                  <Button size="sm" variant="secondary" onClick={() => setEditMode(true)}>
                    <Pencil className="w-3.5 h-3.5" /> Bearbeiten
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => setDeleteConfirm(selectedOrg.id)}
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Löschen
                  </Button>
                </>
              )}
            </div>

            {/* Edit fields */}
            {editMode ? (
              <div className="space-y-5">
                <Input
                  label="Name"
                  value={editForm.name}
                  onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                />
                <Input
                  label="Billing E-Mail"
                  type="email"
                  value={editForm.billingEmail}
                  onChange={(e) => setEditForm((f) => ({ ...f, billingEmail: e.target.value }))}
                />
                <Select
                  label="Plan"
                  value={editForm.plan}
                  onChange={(e) => setEditForm((f) => ({ ...f, plan: e.target.value }))}
                  options={PLANS}
                />
              </div>
            ) : (
              <div className="space-y-3">
                {[
                  { label: "Billing E-Mail", value: selectedOrg.billingEmail },
                  { label: "Plan", value: planConfig[selectedOrg.plan as PlatformPlan]?.label ?? selectedOrg.plan },
                  { label: "Erstellt", value: new Date(selectedOrg.createdAt).toLocaleDateString("de") },
                ].map(({ label, value }) => (
                  <div key={label} className="flex justify-between text-sm py-2 border-b border-[var(--color-surface-container-low)] last:border-0">
                    <span className="text-[var(--color-on-surface-variant)]">{label}</span>
                    <span className="font-medium text-[var(--color-on-surface)]">{value}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Who owns the organisation */}
            <div data-testid="org-owner-section">
              <p className="text-sm font-medium text-[var(--color-on-surface)] mb-2">Organisationsinhaber</p>
              {orgOwners(selectedOrg.id).length > 0 ? (
                <ul className="space-y-1">
                  {orgOwners(selectedOrg.id).map((u) => (
                    <li key={u.id} className="text-sm text-[var(--color-on-surface)] break-words">
                      {`${u.firstName} ${u.lastName}`.trim() || u.email}
                      <span className="text-[var(--color-on-surface-variant)]"> · {u.email}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
                  Kein Organisationsinhaber. Solange das so ist, kann niemand aus der Organisation ein
                  weiteres Restaurant anlegen oder die Übersicht der Organisation öffnen.
                </p>
              )}
              {ownerCandidates.filter((c) => !orgOwners(selectedOrg.id).some((u) => u.id === c.userId)).length > 0 ? (
                <div className="mt-3">
                  <Select
                    id="org-owner-assign"
                    label="Inhaber zuweisen"
                    value=""
                    disabled={ownerSaving}
                    onChange={(e) => {
                      if (e.target.value) void handleAssignOwner(selectedOrg.id, e.target.value);
                    }}
                    options={[
                      { value: "", label: "Person auswählen …" },
                      ...ownerCandidates
                        .filter((c) => !orgOwners(selectedOrg.id).some((u) => u.id === c.userId))
                        .map((c) => ({
                          value: c.userId,
                          label: `${`${c.firstName} ${c.lastName}`.trim() || c.email} (${c.email}${c.role === "restaurant_owner" ? ", Inhaber eines Restaurants" : ""})`,
                        })),
                    ]}
                  />
                  <p className="mt-1.5 text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
                    Zur Auswahl stehen die Teammitglieder der Restaurants dieser Organisation. Die Person
                    erhält Inhaberrechte in allen Restaurants der Organisation.
                  </p>
                </div>
              ) : (
                orgOwners(selectedOrg.id).length === 0 && (
                  <p className="mt-2 text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
                    In den Restaurants dieser Organisation gibt es noch kein Teammitglied, das Inhaber
                    werden könnte. Laden Sie unter „Nutzer“ jemanden mit der Rolle Organisationsinhaber ein.
                  </p>
                )
              )}
            </div>

            {/* Restaurant list */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
                  Restaurants ({orgRestaurantsMap(selectedOrg.id).length})
                </p>
              </div>
              <div className="bg-[var(--color-surface-container-low)] rounded-lg overflow-hidden">
                {orgRestaurantsMap(selectedOrg.id).map((r: any) => (
                  <div key={r.id} className="flex items-center gap-3 px-4 py-3 border-b border-[var(--color-surface-container)] last:border-0">
                    <Store className="w-4 h-4 text-[var(--color-outline)] flex-shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">{r.name}</p>
                      <p className="text-xs text-[var(--color-on-surface-variant)]">
                        {r.city}
                        {r.status === "archived" ? `${r.city ? ", " : ""}archiviert` : ""}
                      </p>
                    </div>
                    <span
                      className={`w-2 h-2 rounded-full flex-shrink-0 ${r.status === "active" ? "bg-[var(--color-status-confirmed)]" : r.status === "suspended" ? "bg-[var(--color-status-no-show)]" : r.status === "archived" ? "bg-[var(--color-outline)]" : "bg-[var(--color-status-pending)]"}`}
                    />
                    <button
                      onClick={(e) => { e.stopPropagation(); handleRemoveRestaurantFromOrg(r.id); }}
                      className="text-xs text-[var(--color-error)] hover:underline"
                    >
                      Entfernen
                    </button>
                  </div>
                ))}
                {orgRestaurantsMap(selectedOrg.id).length === 0 && (
                  <p className="px-4 py-3 text-sm text-[var(--color-on-surface-variant)]">Keine Restaurants zugewiesen</p>
                )}
              </div>

              {/* Add restaurant to org */}
              {unassignedRestaurants.length > 0 && (
                <div className="mt-3">
                  <Select
                    label="Restaurant hinzufügen"
                    value=""
                    onChange={async (e) => {
                      if (!e.target.value) return;
                      try {
                        await api.platform.updateRestaurant(e.target.value, { orgId: selectedOrg.id });
                        await load();
                      } catch (err: any) {
                        setError(err.message);
                      }
                    }}
                    options={[
                      { value: "", label: "Restaurant auswählen..." },
                      ...unassignedRestaurants.map((r) => ({ value: r.id, label: `${r.name} (${r.city})` })),
                    ]}
                  />
                </div>
              )}
            </div>

            {/* Delete confirmation */}
            {deleteConfirm === selectedOrg.id && (
              <div className="p-4 rounded-lg bg-[var(--color-error-container)] space-y-3">
                <p className="text-sm text-[var(--color-error)]">
                  Organisation "{selectedOrg.name}" wirklich löschen?
                  {orgRestaurantsMap(selectedOrg.id).length > 0 && (
                    <> Diese Organisation hat {orgRestaurantsMap(selectedOrg.id).length} Restaurant{orgRestaurantsMap(selectedOrg.id).length !== 1 ? "s" : ""}. Alle werden von der Organisation getrennt.</>
                  )}
                  {" "}Diese Aktion kann nicht rückgängig gemacht werden.
                </p>
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setDeleteConfirm(null)}>Abbrechen</Button>
                  <Button size="sm" variant="destructive" onClick={() => handleDelete(selectedOrg.id)} disabled={deleteLoading}>
                    {deleteLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Endgültig löschen"}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
