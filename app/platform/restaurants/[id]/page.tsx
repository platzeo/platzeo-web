"use client";

import { useState } from "react";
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
  Phone,
  MapPin,
  CalendarDays,
  Users,
  TrendingUp,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { platformRestaurants, platformOrgs, type PlatformPlan, type RestaurantStatus } from "@/lib/mock-platform-data";
import { cn } from "@/lib/utils";

const planConfig: Record<PlatformPlan, { label: string; class: string }> = {
  starter: { label: "Starter",  class: "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface-variant)]" },
  pro:     { label: "Pro",      class: "bg-[var(--color-tertiary-container)] text-[var(--color-tertiary)]" },
  kette:   { label: "Kette",    class: "bg-[var(--color-primary)]/10 text-[var(--color-primary)]" },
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

const PLANS = [
  { value: "starter", label: "Starter - €29/Monat" },
  { value: "pro",     label: "Pro - €79/Monat" },
  { value: "kette",   label: "Kette - Auf Anfrage" },
];

const STATUSES = [
  { value: "active",    label: "Aktiv" },
  { value: "trial",     label: "Trial" },
  { value: "setup",     label: "Einrichtung" },
  { value: "suspended", label: "Gesperrt" },
];

export default function RestaurantDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const restaurant = platformRestaurants.find((r) => r.id === id) ?? platformRestaurants[0];
  const org = platformOrgs.find((o) => o.id === restaurant.orgId);

  const [tab, setTab] = useState<Tab>("overview");
  const [editMode, setEditMode] = useState(false);
  const [plan, setPlan] = useState(restaurant.plan);
  const [status, setStatus] = useState(restaurant.status);

  const statusCfg = statusConfig[status];
  const planCfg   = planConfig[plan];

  return (
    <div className="flex-1 flex flex-col">
      {/* Header */}
      <header className="px-8 py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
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
                {/* Plan badge */}
                <span className={`text-xs font-bold uppercase tracking-[0.05em] px-2 py-0.5 rounded-sm ${planCfg.class}`}>
                  {planCfg.label}
                </span>
                {/* Status */}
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
              onClick={() => setEditMode((v) => !v)}
            >
              {editMode ? <><Check className="w-3.5 h-3.5" /> Speichern</> : <><Pencil className="w-3.5 h-3.5" /> Bearbeiten</>}
            </Button>
            {status !== "suspended" ? (
              <Button size="sm" variant="destructive" onClick={() => setStatus("suspended")}>
                <Ban className="w-3.5 h-3.5" />
                Sperren
              </Button>
            ) : (
              <Button size="sm" variant="tertiary" onClick={() => setStatus("active")}>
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

      <main className="flex-1 px-8 py-8 overflow-y-auto">

        {/* ── Overview tab ── */}
        {tab === "overview" && (
          <div className="space-y-6">
            {/* Stats row */}
            <div className="grid grid-cols-3 gap-4">
              <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-5 flex items-start gap-4" style={{ boxShadow: "var(--shadow-ambient)" }}>
                <div className="w-10 h-10 rounded-md bg-[var(--color-primary)]/8 flex items-center justify-center flex-shrink-0">
                  <CalendarDays className="w-5 h-5 text-[var(--color-primary)]" />
                </div>
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">Reservierungen / Monat</p>
                  <p className="font-display text-2xl font-semibold text-[var(--color-on-surface)] mt-1">{restaurant.reservationsThisMonth}</p>
                </div>
              </div>
              <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-5 flex items-start gap-4" style={{ boxShadow: "var(--shadow-ambient)" }}>
                <div className="w-10 h-10 rounded-md bg-[var(--color-tertiary-container)] flex items-center justify-center flex-shrink-0">
                  <TrendingUp className="w-5 h-5 text-[var(--color-tertiary)]" />
                </div>
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">Wachstum</p>
                  <p className="font-display text-2xl font-semibold text-[var(--color-on-surface)] mt-1">+12%</p>
                </div>
              </div>
              <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-5 flex items-start gap-4" style={{ boxShadow: "var(--shadow-ambient)" }}>
                <div className="w-10 h-10 rounded-md bg-[var(--color-primary)]/8 flex items-center justify-center flex-shrink-0">
                  <Users className="w-5 h-5 text-[var(--color-primary)]" />
                </div>
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">Gäste (Covers)</p>
                  <p className="font-display text-2xl font-semibold text-[var(--color-on-surface)] mt-1">{restaurant.reservationsThisMonth * 3}</p>
                </div>
              </div>
            </div>

            {/* Two columns: details + quick info */}
            <div className="grid grid-cols-3 gap-6">
              {/* Contact details */}
              <div className="col-span-2 bg-[var(--color-surface-container-lowest)] rounded-lg" style={{ boxShadow: "var(--shadow-ambient)" }}>
                <div className="px-6 py-4 border-b border-[var(--color-surface-container)]">
                  <h3 className="font-display text-sm font-semibold text-[var(--color-on-surface)]">Kontaktinformationen</h3>
                </div>
                <div className="px-6 py-5 space-y-4">
                  {[
                    { icon: MapPin,      label: "Adresse",       value: `${restaurant.city}, Deutschland` },
                    { icon: Mail,        label: "Inhaber E-Mail", value: restaurant.ownerEmail },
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

              {/* Quick info */}
              <div className="space-y-4">
                <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-5 space-y-3" style={{ boxShadow: "var(--shadow-ambient)" }}>
                  <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">Account-Details</p>
                  {[
                    { label: "Erstellt",     value: restaurant.createdAt },
                    { label: "Organisation", value: org?.name ?? "Einzelbetrieb" },
                    { label: "Trial endet",  value: restaurant.trialEndsAt ?? "-" },
                  ].map(({ label, value }) => (
                    <div key={label} className="flex justify-between text-sm">
                      <span className="text-[var(--color-on-surface-variant)]">{label}</span>
                      <span className="font-medium text-[var(--color-on-surface)]">{value}</span>
                    </div>
                  ))}
                </div>
                <a
                  href="/admin/dashboard"
                  className="flex items-center justify-center gap-2 w-full h-9 rounded-lg border-2 border-dashed border-[var(--color-outline-variant)] text-sm text-[var(--color-on-surface-variant)] hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Restaurant-Admin öffnen
                </a>
              </div>
            </div>
          </div>
        )}

        {/* ── Settings tab ── */}
        {tab === "settings" && (
          <div className="max-w-lg space-y-6">
            <div className="space-y-5">
              <Input label="Name" defaultValue={restaurant.name} disabled={!editMode} />
              <Input label="Slug" defaultValue={restaurant.slug} disabled={!editMode} />
              <Input label="Custom Domain" defaultValue={restaurant.customDomain ?? ""} disabled={!editMode} placeholder="Noch nicht konfiguriert" />
              <Select
                label="Plan"
                value={plan}
                onChange={(e) => editMode && setPlan(e.target.value as PlatformPlan)}
                options={PLANS}
              />
              <Select
                label="Status"
                value={status}
                onChange={(e) => editMode && setStatus(e.target.value as RestaurantStatus)}
                options={STATUSES}
              />
              <Select
                label="Organisation"
                defaultValue={restaurant.orgId ?? ""}
                options={[
                  { value: "", label: "Kein Org-Account (Einzelbetrieb)" },
                  ...platformOrgs.map((o) => ({ value: o.id, label: o.name })),
                ]}
              />
            </div>
            {editMode && (
              <Button onClick={() => setEditMode(false)}>Änderungen speichern</Button>
            )}
          </div>
        )}

        {/* ── Users tab ── */}
        {tab === "users" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-sm text-[var(--color-on-surface-variant)]">Nutzer mit Zugriff auf dieses Restaurant</p>
              <Button size="sm" variant="secondary">Nutzer einladen</Button>
            </div>
            <div className="bg-[var(--color-surface-container-lowest)] rounded-lg overflow-hidden" style={{ boxShadow: "var(--shadow-ambient)" }}>
              {[
                { name: `${restaurant.ownerEmail.split("@")[0]}`, email: restaurant.ownerEmail, role: "Restaurant Owner" },
                { name: "a.richter",  email: "a.richter@bella-italia.de", role: "Manager" },
                { name: "service01",  email: "service01@gmail.com",        role: "Host / Empfang" },
              ].map((u, i) => (
                <div key={i} className="flex items-center gap-4 px-6 py-4 border-b border-[var(--color-surface-container-low)] last:border-0 hover:bg-[var(--color-surface-container-low)] transition-colors">
                  <div className="w-8 h-8 rounded-full bg-[var(--color-primary)]/10 flex items-center justify-center flex-shrink-0">
                    <span className="text-xs font-bold text-[var(--color-primary)] uppercase">{u.name[0]}</span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">{u.email}</p>
                    <p className="text-xs text-[var(--color-on-surface-variant)]">{u.role}</p>
                  </div>
                  <button className="text-xs text-[var(--color-error)] hover:underline">Entfernen</button>
                </div>
              ))}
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
                    {planConfig[plan].label}
                  </p>
                  <p className="text-sm text-[var(--color-on-surface-variant)] mt-1">
                    {plan === "starter" ? "€29" : plan === "pro" ? "€79" : "Auf Anfrage"} / Monat
                  </p>
                </div>
                <span className={`text-xs font-bold uppercase tracking-[0.05em] px-2 py-1 rounded-sm ${planCfg.class}`}>
                  {planCfg.label}
                </span>
              </div>
            </div>
            <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-6 space-y-3" style={{ boxShadow: "var(--shadow-ambient)" }}>
              <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">Rechnungen</p>
              {["Apr 2025", "Mär 2025", "Feb 2025"].map((month) => (
                <div key={month} className="flex items-center justify-between text-sm">
                  <span className="text-[var(--color-on-surface-variant)]">{month}</span>
                  <div className="flex items-center gap-3">
                    <span className="font-medium text-[var(--color-on-surface)]">
                      {plan === "starter" ? "€29,00" : plan === "pro" ? "€79,00" : "individuell"}
                    </span>
                    <span className="text-xs text-[var(--color-status-confirmed)] font-bold uppercase">Bezahlt</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
