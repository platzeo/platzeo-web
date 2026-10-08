"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { use } from "react";
import {
  ChevronLeft,
  ExternalLink,
  Pencil,
  Ban,
  Check,
  Globe,
  Mail,
  MapPin,
  CalendarDays,
  Users,
  TrendingUp,
  Loader2,
  Plus,
  X,
  Store,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { api, ApiError } from "@/lib/api";
import { PLAN_LIST, PLANS as PLAN_DEFS, formatEur, planOf } from "@/lib/billing/plans";
import { ROLE_LABELS } from "@/components/account/account-settings";
import { cn } from "@/lib/utils";

type PlatformPlan = "starter" | "pro" | "kette";
type RestaurantStatus = "active" | "trial" | "suspended" | "setup";

const planConfig: Record<PlatformPlan, { label: string; class: string }> = {
  starter: { label: PLAN_DEFS.starter.name, class: "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)]" },
  pro:     { label: PLAN_DEFS.pro.name, class: "bg-[var(--color-tertiary-container)] text-[var(--color-tertiary)]" },
  kette:   { label: PLAN_DEFS.kette.name, class: "bg-[var(--color-primary)]/10 text-[var(--color-primary)]" },
};

const statusConfig: Record<RestaurantStatus, { label: string; dot: string; bg: string }> = {
  active:    { label: "Aktiv",       dot: "bg-[var(--color-status-confirmed)]", bg: "#e8f5e9" },
  trial:     { label: "Trial",       dot: "bg-[var(--color-status-pending)]",   bg: "#fff8e1" },
  setup:     { label: "Einrichtung", dot: "bg-[var(--color-status-seated)]",    bg: "#e3f2fd" },
  suspended: { label: "Gesperrt",    dot: "bg-[var(--color-status-no-show)]",   bg: "#fde8e8" },
};

const TABS = [
  { id: "overview",    label: "Übersicht" },
  { id: "settings",   label: "Einstellungen" },
  { id: "users",      label: "Nutzer" },
  { id: "billing",    label: "Billing" },
] as const;
type Tab = (typeof TABS)[number]["id"];

const PLANS = PLAN_LIST.map((p) => ({ value: p.id, label: `${p.name} · ${formatEur(p.priceCents)}/Monat` }));

const STATUSES = [
  { value: "active",    label: "Aktiv" },
  { value: "trial",     label: "Trial" },
  { value: "setup",     label: "Einrichtung" },
  { value: "suspended", label: "Gesperrt" },
];

const ROLES = [
  { value: "restaurant_owner", label: "Restaurant Owner" },
  { value: "manager",          label: "Manager" },
  { value: "host",             label: "Host" },
];

export default function RestaurantDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [restaurant, setRestaurant] = useState<any>(null);
  const [orgs, setOrgs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [enterError, setEnterError] = useState<string | null>(null);

  const [tab, setTab] = useState<Tab>("overview");
  const [editMode, setEditMode] = useState(false);

  // Settings form state
  const [settingsForm, setSettingsForm] = useState({
    name: "", slug: "", customDomain: "", plan: "starter", status: "active", orgId: "",
  });

  // Users tab
  const [restaurantUsers, setRestaurantUsers] = useState<any[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [showInvite, setShowInvite] = useState(false);
  const [inviteForm, setInviteForm] = useState({ firstName: "", lastName: "", email: "", role: "host" });
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Billing tab
  const [billing, setBilling] = useState<any>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const [r, orgList] = await Promise.all([
          api.platform.getRestaurant(id),
          api.platform.getOrganisations(),
        ]);
        if (cancelled) return;
        setRestaurant(r);
        setOrgs(orgList || []);
        setSettingsForm({
          name: r.name || "",
          slug: r.slug || "",
          customDomain: r.customDomain || "",
          plan: r.plan || "starter",
          status: r.status || "active",
          orgId: r.orgId || "",
        });
      } catch (err: any) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [id]);

  // Load users when switching to users tab
  useEffect(() => {
    if (tab === "users") loadRestaurantUsers();
    if (tab === "billing") loadBilling();
  }, [tab]);

  async function loadRestaurantUsers() {
    setUsersLoading(true);
    try {
      const data = await api.platform.getRestaurantUsers(id);
      setRestaurantUsers(data || []);
    } catch {
      setRestaurantUsers([]);
    } finally {
      setUsersLoading(false);
    }
  }

  async function loadBilling() {
    try {
      const data = await api.platform.getBilling();
      setBilling(data);
    } catch {}
  }

  async function handleSave() {
    setSaving(true);
    try {
      const updated = await api.platform.updateRestaurant(id, {
        name: settingsForm.name,
        slug: settingsForm.slug,
        customDomain: settingsForm.customDomain || null,
        plan: settingsForm.plan,
        status: settingsForm.status,
        orgId: settingsForm.orgId || null,
      });
      setRestaurant({ ...restaurant, ...updated });
      setEditMode(false);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusChange(newStatus: RestaurantStatus) {
    try {
      const updated = await api.platform.updateRestaurantStatus(id, newStatus);
      setRestaurant({ ...restaurant, ...updated });
      setSettingsForm((f) => ({ ...f, status: newStatus }));
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function handleInviteUser() {
    if (!inviteForm.email || !inviteForm.firstName || !inviteForm.lastName) return;
    setInviteLoading(true);
    setInviteError(null);
    try {
      let message: string;
      try {
        // Account + restaurant membership are created atomically server-side.
        const user = await api.platform.inviteUser({
          ...inviteForm,
          restaurantId: id,
          restaurantRole: inviteForm.role,
        });
        message = user.emailSent
          ? `Einladung an ${user.email} gesendet.`
          : `Nutzer angelegt, aber die Einladungs-E-Mail konnte nicht gesendet werden. Unter „Nutzer“ kann die Einladung erneut gesendet werden.`;
      } catch (err) {
        // The e-mail already has an account: attach it to this restaurant
        // instead of failing - that is what the admin wanted anyway.
        if (err instanceof ApiError && err.status === 409 && err.body.existingUserId) {
          await api.platform.assignUserRestaurant(err.body.existingUserId, id, inviteForm.role);
          message = `${inviteForm.email.trim()} hat bereits ein Konto und wurde diesem Restaurant zugewiesen.`;
        } else {
          throw err;
        }
      }
      setShowInvite(false);
      setInviteForm({ firstName: "", lastName: "", email: "", role: "host" });
      setNotice(message);
      await loadRestaurantUsers();
    } catch (err: any) {
      setInviteError(err.message);
    } finally {
      setInviteLoading(false);
    }
  }

  async function handleRemoveUser(userId: string) {
    try {
      await api.platform.removeUserRestaurant(userId, id);
      await loadRestaurantUsers();
    } catch (err: any) {
      setError(err.message);
    }
  }

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
      </div>
    );
  }

  if (error && !restaurant) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <p className="text-sm text-[var(--color-error)]">{error}</p>
      </div>
    );
  }

  const plan = (settingsForm.plan || restaurant.plan) as PlatformPlan;
  const status = (settingsForm.status || restaurant.status) as RestaurantStatus;
  const statusCfg = statusConfig[status];
  const planCfg   = planConfig[plan];

  const planPrice = formatEur(planOf(plan).priceCents);

  return (
    <div className="flex-1 flex flex-col">
      {/* Header */}
      <header className="pl-14 pr-4 md:px-8 py-4 sm:py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              href="/platform/restaurants"
              className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors flex-shrink-0"
            >
              <ChevronLeft className="w-4 h-4" />
            </Link>
            <div>
              <div className="flex items-center gap-3">
                <h1 className="font-display text-xl font-semibold text-[var(--color-on-surface)]">
                  {restaurant.name}
                </h1>
                <span className={`text-xs font-bold uppercase tracking-[0.05em] px-2 py-0.5 rounded-sm ${planCfg.class}`}>
                  {planCfg.label}
                </span>
                <span
                  className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.05em] px-2 py-0.5 rounded-sm"
                  style={{ background: statusCfg.bg, color: statusCfg.dot.replace("bg-[", "").replace("]", "") }}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${statusCfg.dot}`} />
                  {statusCfg.label}
                </span>
              </div>
              <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
                {restaurant.slug}.platzeo.de
                {restaurant.customDomain && ` · ${restaurant.customDomain}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <a
              href={`/${restaurant.slug}`}
              target="_blank"
              className="flex items-center gap-1.5 text-xs text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] transition-colors px-3 h-8 rounded-md hover:bg-[var(--color-surface-container)] border border-[var(--color-surface-container-high)]"
            >
              <ExternalLink className="w-3 h-3" />
              Buchungsseite
            </a>
            <Button
              size="sm"
              variant={editMode ? "primary" : "secondary"}
              onClick={() => editMode ? handleSave() : setEditMode(true)}
              disabled={saving}
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : editMode ? <><Check className="w-3.5 h-3.5" /> Speichern</> : <><Pencil className="w-3.5 h-3.5" /> Bearbeiten</>}
            </Button>
            {status !== "suspended" ? (
              <Button size="sm" variant="destructive" onClick={() => handleStatusChange("suspended")}>
                <Ban className="w-3.5 h-3.5" />
                Sperren
              </Button>
            ) : (
              <Button size="sm" variant="tertiary" onClick={() => handleStatusChange("active")}>
                <Check className="w-3.5 h-3.5" />
                Reaktivieren
              </Button>
            )}
          </div>
        </div>

        {/* Tabs */}
        <div className="flex gap-0 mt-4 -mb-5 border-b border-[var(--color-surface-container)]">
          {TABS.map(({ id: tid, label }) => (
            <button
              key={tid}
              onClick={() => setTab(tid)}
              className={cn(
                "px-4 py-2 text-sm font-medium border-b-2 transition-colors",
                tab === tid
                  ? "border-[var(--color-primary)] text-[var(--color-primary)]"
                  : "border-transparent text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]"
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {error && (
        <div className="mx-8 mt-4 p-3 rounded-lg bg-[var(--color-error-container)] text-sm text-[var(--color-error)] flex items-center justify-between">
          {error}
          <button onClick={() => setError(null)}><X className="w-4 h-4" /></button>
        </div>
      )}

      {notice && (
        <div className="mx-8 mt-4 p-3 rounded-lg bg-[var(--color-tertiary-container)] text-sm text-[var(--color-tertiary)] flex items-center justify-between">
          {notice}
          <button onClick={() => setNotice(null)}><X className="w-4 h-4" /></button>
        </div>
      )}

      <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 overflow-y-auto">

        {/* ── Overview tab ── */}
        {tab === "overview" && (
          <div className="space-y-6">
            <div className="grid grid-cols-3 gap-4">
              <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-5 flex items-start gap-4" style={{ boxShadow: "var(--shadow-ambient)" }}>
                <div className="w-10 h-10 rounded-md bg-[var(--color-primary)]/8 flex items-center justify-center flex-shrink-0">
                  <CalendarDays className="w-5 h-5 text-[var(--color-primary)]" />
                </div>
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">Reservierungen</p>
                  <p className="font-display text-2xl font-semibold text-[var(--color-on-surface)] mt-1">{restaurant.reservationCount || 0}</p>
                </div>
              </div>
              <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-5 flex items-start gap-4" style={{ boxShadow: "var(--shadow-ambient)" }}>
                <div className="w-10 h-10 rounded-md bg-[var(--color-tertiary-container)] flex items-center justify-center flex-shrink-0">
                  <TrendingUp className="w-5 h-5 text-[var(--color-tertiary)]" />
                </div>
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">Tische</p>
                  <p className="font-display text-2xl font-semibold text-[var(--color-on-surface)] mt-1">{restaurant.tableCount || 0}</p>
                </div>
              </div>
              <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-5 flex items-start gap-4" style={{ boxShadow: "var(--shadow-ambient)" }}>
                <div className="w-10 h-10 rounded-md bg-[var(--color-primary)]/8 flex items-center justify-center flex-shrink-0">
                  <Users className="w-5 h-5 text-[var(--color-primary)]" />
                </div>
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">Plan</p>
                  <p className="font-display text-2xl font-semibold text-[var(--color-on-surface)] mt-1">{planCfg.label}</p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-6">
              <div className="col-span-2 bg-[var(--color-surface-container-lowest)] rounded-lg" style={{ boxShadow: "var(--shadow-ambient)" }}>
                <div className="px-6 py-4 border-b border-[var(--color-surface-container)]">
                  <h3 className="font-display text-sm font-semibold text-[var(--color-on-surface)]">Kontaktinformationen</h3>
                </div>
                <div className="px-6 py-5 space-y-4">
                  {[
                    { icon: MapPin,      label: "Adresse",       value: `${restaurant.address || restaurant.city || ""}, Deutschland` },
                    { icon: Mail,        label: "Inhaber E-Mail", value: restaurant.ownerEmail || "-" },
                    { icon: Globe,       label: "Buchungsseite",  value: `${restaurant.slug}.platzeo.de` },
                    { icon: Globe,       label: "Custom Domain",  value: restaurant.customDomain ?? "Nicht konfiguriert" },
                  ].map(({ icon: Icon, label, value }) => (
                    <div key={label} className="flex items-center gap-4">
                      <div className="w-8 h-8 rounded-md bg-[var(--color-surface-container-low)] flex items-center justify-center flex-shrink-0">
                        <Icon className="w-3.5 h-3.5 text-[var(--color-on-surface-variant)]" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">{label}</p>
                        <p className="text-sm text-[var(--color-on-surface)] truncate">{value}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-4">
                <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-5 space-y-3" style={{ boxShadow: "var(--shadow-ambient)" }}>
                  <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">Account-Details</p>
                  {[
                    { label: "Erstellt",     value: restaurant.createdAt ? new Date(restaurant.createdAt).toLocaleDateString("de") : "-" },
                    { label: "Organisation", value: restaurant.orgName ?? "Einzelbetrieb" },
                    { label: "Trial endet",  value: restaurant.trialEndsAt ? new Date(restaurant.trialEndsAt).toLocaleDateString("de") : "-" },
                  ].map(({ label, value }) => (
                    <div key={label} className="flex justify-between text-sm">
                      <span className="text-[var(--color-on-surface-variant)]">{label}</span>
                      <span className="font-medium text-[var(--color-on-surface)]">{value}</span>
                    </div>
                  ))}
                </div>
                <button
                  onClick={async () => {
                    setEnterError(null);
                    try {
                      const res = await fetch("/api/platform/impersonate", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ restaurantId: id }),
                      });
                      if (!res.ok) {
                        const body = await res.json().catch(() => null);
                        setEnterError(body?.error ?? "Der Restaurant-Admin konnte nicht geöffnet werden.");
                        return;
                      }
                      window.location.href = "/admin/dashboard";
                    } catch {
                      setEnterError("Der Restaurant-Admin konnte nicht geöffnet werden.");
                    }
                  }}
                  className="flex items-center justify-center gap-2 w-full h-9 rounded-lg border-2 border-dashed border-[var(--color-outline-variant)] text-sm text-[var(--color-on-surface-variant)] hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Restaurant-Admin öffnen
                </button>
                {enterError && (
                  <p role="alert" className="text-sm text-[var(--color-error)]">
                    {enterError}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ── Settings tab ── */}
        {tab === "settings" && (
          <div className="max-w-lg space-y-6">
            <div className="space-y-5">
              <Input
                label="Name"
                value={settingsForm.name}
                onChange={(e) => setSettingsForm((f) => ({ ...f, name: e.target.value }))}
                disabled={!editMode}
              />
              <Input
                label="Slug"
                value={settingsForm.slug}
                onChange={(e) => setSettingsForm((f) => ({ ...f, slug: e.target.value }))}
                disabled={!editMode}
              />
              <Input
                label="Custom Domain"
                value={settingsForm.customDomain}
                onChange={(e) => setSettingsForm((f) => ({ ...f, customDomain: e.target.value }))}
                disabled={!editMode}
                placeholder="Noch nicht konfiguriert"
              />
              <Select
                label="Plan"
                value={settingsForm.plan}
                onChange={(e) => editMode && setSettingsForm((f) => ({ ...f, plan: e.target.value }))}
                options={PLANS}
              />
              <Select
                label="Status"
                value={settingsForm.status}
                onChange={(e) => editMode && setSettingsForm((f) => ({ ...f, status: e.target.value }))}
                options={STATUSES}
              />
              <Select
                label="Organisation"
                value={settingsForm.orgId}
                onChange={(e) => editMode && setSettingsForm((f) => ({ ...f, orgId: e.target.value }))}
                options={[
                  { value: "", label: "Kein Org-Account (Einzelbetrieb)" },
                  ...orgs.map((o) => ({ value: o.id, label: o.name })),
                ]}
              />
            </div>
            {editMode && (
              <Button onClick={handleSave} disabled={saving}>
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : "Änderungen speichern"}
              </Button>
            )}
          </div>
        )}

        {/* ── Users tab ── */}
        {tab === "users" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-sm text-[var(--color-on-surface-variant)]">Nutzer mit Zugriff auf dieses Restaurant</p>
              <Button size="sm" variant="secondary" onClick={() => setShowInvite(true)}>
                <Plus className="w-3.5 h-3.5" /> Nutzer einladen
              </Button>
            </div>
            <div className="bg-[var(--color-surface-container-lowest)] rounded-lg overflow-hidden" style={{ boxShadow: "var(--shadow-ambient)" }}>
              {usersLoading ? (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="w-5 h-5 animate-spin text-[var(--color-outline)]" />
                </div>
              ) : (
                <>
                  {restaurantUsers.map((u) => (
                    <div key={u.userId} className="flex items-center gap-4 px-6 py-4 border-b border-[var(--color-surface-container-low)] last:border-0 hover:bg-[var(--color-surface-container-low)] transition-colors">
                      <div className="w-8 h-8 rounded-full bg-[var(--color-primary)]/10 flex items-center justify-center flex-shrink-0">
                        <span className="text-xs font-bold text-[var(--color-primary)] uppercase">
                          {(u.firstName || "?")[0]}{(u.lastName || "?")[0]}
                        </span>
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">
                          {u.firstName} {u.lastName}
                        </p>
                        <p className="text-xs text-[var(--color-on-surface-variant)]">{u.email} · {ROLE_LABELS[u.role] ?? u.role}</p>
                      </div>
                      <button
                        onClick={() => handleRemoveUser(u.userId)}
                        className="text-xs text-[var(--color-error)] hover:underline"
                      >
                        Entfernen
                      </button>
                    </div>
                  ))}
                  {/* Also show owner if no users assigned */}
                  {restaurantUsers.length === 0 && restaurant.ownerEmail && (
                    <div className="flex items-center gap-4 px-6 py-4 border-b border-[var(--color-surface-container-low)] last:border-0">
                      <div className="w-8 h-8 rounded-full bg-[var(--color-primary)]/10 flex items-center justify-center flex-shrink-0">
                        <span className="text-xs font-bold text-[var(--color-primary)] uppercase">
                          {(restaurant.ownerEmail || "?")[0]}
                        </span>
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">{restaurant.ownerEmail}</p>
                        <p className="text-xs text-[var(--color-on-surface-variant)]">Restaurant Owner (Inhaber)</p>
                      </div>
                    </div>
                  )}
                  {restaurantUsers.length === 0 && !restaurant.ownerEmail && (
                    <p className="px-6 py-8 text-sm text-[var(--color-on-surface-variant)] text-center">Keine Nutzer zugewiesen</p>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {/* ── Billing tab ── */}
        {tab === "billing" && (
          <div className="max-w-lg space-y-6">
            <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-6" style={{ boxShadow: "var(--shadow-ambient)" }}>
              <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-4">Aktueller Plan</p>
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-display text-xl font-bold text-[var(--color-on-surface)]">
                    {planCfg.label}
                  </p>
                  <p className="text-sm text-[var(--color-on-surface-variant)] mt-1">
                    {planPrice} / Monat
                  </p>
                </div>
                <span className={`text-xs font-bold uppercase tracking-[0.05em] px-2 py-1 rounded-sm ${planCfg.class}`}>
                  {planCfg.label}
                </span>
              </div>
            </div>

            {billing && (
              <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-6" style={{ boxShadow: "var(--shadow-ambient)" }}>
                <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-4">Plattform-Übersicht</p>
                <div className="space-y-3">
                  <div className="flex justify-between text-sm">
                    <span className="text-[var(--color-on-surface-variant)]">Gesamt-MRR</span>
                    <span className="font-medium text-[var(--color-on-surface)]">{formatEur(billing.mrr?.cents ?? 0)}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-[var(--color-on-surface-variant)]">Zahlende Abonnements</span>
                    <span className="font-medium text-[var(--color-on-surface)]">{billing.mrr?.subscriptions ?? 0}</span>
                  </div>
                </div>
              </div>
            )}

            <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-6" style={{ boxShadow: "var(--shadow-ambient)" }}>
              <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-4">Account-Status</p>
              <div className="space-y-3">
                <div className="flex justify-between text-sm">
                  <span className="text-[var(--color-on-surface-variant)]">Status</span>
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.05em] px-2 py-0.5 rounded-sm"
                    style={{ background: statusCfg.bg }}>
                    <span className={`w-1.5 h-1.5 rounded-full ${statusCfg.dot}`} />
                    {statusCfg.label}
                  </span>
                </div>
                {restaurant.trialEndsAt && (
                  <div className="flex justify-between text-sm">
                    <span className="text-[var(--color-on-surface-variant)]">Trial endet</span>
                    <span className="font-medium text-[var(--color-on-surface)]">
                      {new Date(restaurant.trialEndsAt).toLocaleDateString("de")}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-sm">
                  <span className="text-[var(--color-on-surface-variant)]">Erstellt</span>
                  <span className="font-medium text-[var(--color-on-surface)]">
                    {restaurant.createdAt ? new Date(restaurant.createdAt).toLocaleDateString("de") : "-"}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* ── Invite User Modal ── */}
      <Modal open={showInvite} onClose={() => { setShowInvite(false); setInviteError(null); }} title="Nutzer einladen">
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
          {inviteError && (
            <div className="p-3 rounded-lg bg-[var(--color-error-container)] text-sm text-[var(--color-error)]">
              {inviteError}
            </div>
          )}
          <div className="flex gap-3 pt-2">
            <Button variant="secondary" onClick={() => { setShowInvite(false); setInviteError(null); }} className="flex-1">
              Abbrechen
            </Button>
            <Button
              onClick={handleInviteUser}
              disabled={!inviteForm.email || !inviteForm.firstName || !inviteForm.lastName || inviteLoading}
              className="flex-1"
            >
              {inviteLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : "Einladen"}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
