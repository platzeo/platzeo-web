"use client";

import { use, useCallback, useEffect, useId, useState } from "react";
import Link from "next/link";
import { Ban, Check, ChevronLeft, ExternalLink, Loader2, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { RemoveDomainDialog } from "@/components/admin/custom-domain";
import { useAccess } from "@/components/access-provider";
import { PLANS as PLAN_DEFS, formatEur, isPlanId } from "@/lib/billing/plans";
import type { GateClosedReason } from "@/lib/billing/gate";
import type { PlatformInvitation } from "@/lib/platform/invitations";
import { ArchiveAction, ArchiveNotice, type ArchiveOutcome } from "@/components/platform/overview/archive-restaurant";
import {
  fmtDate,
  fmtDateTime,
  gateReasonText,
  platformRequest,
  plural,
  restaurantStatusText,
} from "@/components/platform/format";
import {
  MembershipRoleSelect,
  roleBody,
  roleValue,
} from "@/components/platform/membership-roles";
import { Cell, Row, Rows } from "@/components/platform/rows";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

type Restaurant = {
  id: string;
  name: string;
  slug: string;
  status: string;
  address: string | null;
  city: string | null;
  ownerEmail: string | null;
  orgId: string | null;
  orgName: string | null;
  orgPlan: string | null;
  customDomain: { name: string; state: "waiting" | "certificate" | "active" } | null;
  createdAt: string;
  archivedAt: string | null;
  tableCount: number;
  reservationCount: number;
  countedThisMonth: number;
  booking: { open: boolean; reasons: GateClosedReason[]; pausedReason: string | null };
  setup: { hasHours: boolean; hasTables: boolean } | null;
  lock: { reason: string | null; lockedAt: string; statusBefore: string | null } | null;
};

type Member = {
  userId: string;
  firstName: string;
  lastName: string;
  email: string;
  role: string;
  roleLabel: string;
  customRoleId: string | null;
  lastLoginAt: string | null;
  invitePending: boolean;
};

type Organisation = { id: string; name: string; plan: string };

const STATUS_DOT: Record<string, string> = {
  active: "bg-[var(--color-status-confirmed)]",
  trial: "bg-[var(--color-status-confirmed)]",
  setup: "bg-[var(--color-status-seated)]",
  suspended: "bg-[var(--color-status-no-show)]",
  archived: "bg-[var(--color-outline)]",
};

const linkClass =
  "text-[var(--color-primary)] underline decoration-[var(--color-outline-variant)] underline-offset-2 hover:decoration-[var(--color-primary)]";

const TABS = [
  { id: "overview", label: "Übersicht" },
  { id: "settings", label: "Einstellungen" },
  { id: "users", label: "Nutzer" },
  { id: "billing", label: "Abrechnung" },
] as const;
type Tab = (typeof TABS)[number]["id"];

const INVITATION_STATE: Record<string, string> = {
  pending: "Einladung offen",
  expired: "Einladung abgelaufen",
  declined: "Einladung abgelehnt",
};

const DOMAIN_STATE = {
  waiting: "wartet auf den DNS-Eintrag",
  certificate: "wartet auf das Zertifikat",
  active: "aktiv",
} as const;

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-[var(--color-on-surface-variant)]">{label}</dt>
      <dd className="text-sm text-[var(--color-on-surface)] break-words">{children}</dd>
    </div>
  );
}

function message(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export default function RestaurantDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const ids = useId();
  const { canAccount } = useAccess();
  const mayManage = canAccount("platform.restaurants.manage");
  const mayLock = canAccount("platform.restaurants.suspend");
  const mayManageUsers = canAccount("platform.users.manage") || canAccount("org.users.manage");
  const mayEnter =
    canAccount("platform.impersonate") || canAccount("platform.support.enter") || canAccount("org.restaurants.enter");
  const mayReadUsers = canAccount("platform.users.read") || canAccount("org.users.read");

  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
  const [orgs, setOrgs] = useState<Organisation[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // What archiving did; stays until it is closed (ArchiveNotice).
  const [archiveOutcome, setArchiveOutcome] = useState<ArchiveOutcome | null>(null);
  const [tab, setTab] = useState<Tab>("overview");

  // Settings form
  const [form, setForm] = useState({ name: "", slug: "", orgId: "" });
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [entering, setEntering] = useState(false);

  // Lock and unlock
  const [lockDialog, setLockDialog] = useState<"lock" | "unlock" | null>(null);
  const [lockReason, setLockReason] = useState("");
  const [lockBusy, setLockBusy] = useState(false);
  const [lockError, setLockError] = useState<string | null>(null);

  // Users tab
  const [members, setMembers] = useState<Member[] | null>(null);
  const [invitations, setInvitations] = useState<(PlatformInvitation & { manageable: boolean })[]>([]);
  const [busyUser, setBusyUser] = useState<string | null>(null);
  const [removeDomain, setRemoveDomain] = useState(false);
  const [removing, setRemoving] = useState<Member | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [showInvite, setShowInvite] = useState(false);
  const [invite, setInvite] = useState({ firstName: "", lastName: "", email: "", role: "role:host" });
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await platformRequest<Restaurant>(`/api/platform/restaurants/${id}`);
      setRestaurant(r);
      setForm({ name: r.name ?? "", slug: r.slug ?? "", orgId: r.orgId ?? "" });
      setLoadError(null);
      return r;
    } catch (err) {
      setLoadError(message(err, "Das Restaurant konnte nicht geladen werden."));
      return null;
    }
  }, [id]);

  useEffect(() => {
    void load();
    platformRequest<Organisation[]>("/api/platform/organisations")
      .then((list) => setOrgs(list ?? []))
      .catch(() => setOrgs([]));
  }, [load]);

  const loadUsers = useCallback(async () => {
    try {
      const [list, open] = await Promise.all([
        platformRequest<Member[]>(`/api/platform/restaurants/${id}/users`),
        platformRequest<(PlatformInvitation & { manageable: boolean })[]>(
          `/api/platform/invitations?restaurantId=${id}`,
        ),
      ]);
      setMembers(list ?? []);
      setInvitations(open ?? []);
    } catch (err) {
      setMembers([]);
      setError(message(err, "Die Nutzer konnten nicht geladen werden."));
    }
  }, [id]);

  useEffect(() => {
    if (tab === "users" && mayReadUsers) void loadUsers();
  }, [tab, mayReadUsers, loadUsers]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!restaurant) return;
    setSaving(true);
    setError(null);
    setFormErrors({});
    try {
      // No plan, no status and no own domain: the plan belongs to the
      // organisation, the status has its own actions, and the domain is
      // entered in the restaurant itself.
      const res = await fetch(`/api/platform/restaurants/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name,
          slug: form.slug,
          ...(form.orgId && form.orgId !== restaurant.orgId ? { orgId: form.orgId } : {}),
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setFormErrors((body?.errors as Record<string, string>) ?? {});
        setError(body?.error ?? "Die Änderungen konnten nicht gespeichert werden.");
        return;
      }
      await load();
      setNotice("Änderungen gespeichert.");
    } catch {
      setError("Der Server ist nicht erreichbar. Bitte versuchen Sie es erneut.");
    } finally {
      setSaving(false);
    }
  }

  async function sendLock() {
    if (!restaurant || !lockDialog) return;
    const reason = lockReason.trim();
    if (lockDialog === "lock" && reason.length < 5) {
      setLockError("Bitte geben Sie einen Grund an. Die Inhaberin oder der Inhaber liest ihn auf der Sperrseite.");
      return;
    }
    setLockBusy(true);
    setLockError(null);
    try {
      await platformRequest(`/api/platform/restaurants/${id}/status`, {
        method: "PATCH",
        json: { status: lockDialog === "lock" ? "suspended" : "active", reason },
      });
      const fresh = await load();
      setNotice(
        lockDialog === "lock"
          ? `${restaurant.name} ist gesperrt.`
          : fresh?.status === "setup"
            ? `${restaurant.name} ist wieder freigegeben und zurück in der Einrichtung. Online geht es über die ersten Schritte im Restaurant.`
            : `${restaurant.name} ist wieder freigegeben.`,
      );
      setLockDialog(null);
      setLockReason("");
    } catch (err) {
      setLockError(message(err, "Das hat nicht geklappt. Bitte versuchen Sie es erneut."));
    } finally {
      setLockBusy(false);
    }
  }

  /** Bring an archived restaurant back; the plan needs a free place. */
  async function restore() {
    if (!restaurant) return;
    setRestoring(true);
    setError(null);
    try {
      await platformRequest(`/api/platform/restaurants/${id}/restore`, { method: "POST" });
      await load();
      setNotice(`${restaurant.name} ist wiederhergestellt.`);
    } catch (err) {
      setError(message(err, "Das Restaurant konnte nicht wiederhergestellt werden."));
    } finally {
      setRestoring(false);
    }
  }

  async function enter() {
    setEntering(true);
    setError(null);
    try {
      await platformRequest("/api/platform/impersonate", { json: { restaurantId: id } });
      // A full load: the admin reads on the server whose restaurant this now is.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = "/admin/dashboard";
    } catch (err) {
      setError(message(err, "Der Restaurant-Admin konnte nicht geöffnet werden."));
      setEntering(false);
    }
  }

  async function changeRole(member: Member, value: string) {
    setBusyUser(member.userId);
    setError(null);
    try {
      await platformRequest(`/api/platform/users/${member.userId}/restaurants/${id}`, {
        method: "PATCH",
        json: roleBody(value),
      });
      await loadUsers();
    } catch (err) {
      setError(message(err, "Die Rolle konnte nicht geändert werden."));
    } finally {
      setBusyUser(null);
    }
  }

  async function removeMember() {
    if (!removing) return;
    setBusyUser(removing.userId);
    setRemoveError(null);
    try {
      await platformRequest(`/api/platform/users/${removing.userId}/restaurants/${id}`, { method: "DELETE" });
      setRemoving(null);
      await loadUsers();
    } catch (err) {
      setRemoveError(message(err, "Die Zuordnung konnte nicht entfernt werden."));
    } finally {
      setBusyUser(null);
    }
  }

  async function sendInvite(e: React.FormEvent) {
    e.preventDefault();
    setInviteBusy(true);
    setInviteError(null);
    try {
      const body = roleBody(invite.role);
      const sent = await platformRequest<{ email: string; emailSent: boolean }>("/api/platform/users/invite", {
        json: {
          firstName: invite.firstName.trim(),
          lastName: invite.lastName.trim(),
          email: invite.email.trim(),
          restaurantId: id,
          ...("customRoleId" in body ? body : { restaurantRole: body.role }),
        },
      });
      setShowInvite(false);
      setInvite({ firstName: "", lastName: "", email: "", role: "role:host" });
      setNotice(
        sent.emailSent
          ? `Einladung an ${sent.email} gesendet. Die Person gehört zum Team, sobald sie die Einladung angenommen hat.`
          : `Die Einladung für ${sent.email} ist angelegt, die E-Mail konnte aber nicht gesendet werden. Senden Sie sie in der Liste erneut.`,
      );
      await loadUsers();
    } catch (err) {
      setInviteError(message(err, "Die Einladung konnte nicht gesendet werden."));
    } finally {
      setInviteBusy(false);
    }
  }

  async function invitationAction(invitation: PlatformInvitation, action: "resend" | "withdraw") {
    setBusyUser(invitation.id);
    setError(null);
    try {
      if (action === "resend") {
        await platformRequest(`/api/platform/invitations/${invitation.id}/resend`, { method: "POST" });
        setNotice(`Einladung an ${invitation.email} erneut gesendet.`);
      } else {
        await platformRequest(`/api/platform/invitations/${invitation.id}`, { method: "DELETE" });
        setNotice(`Die Einladung für ${invitation.email} ist zurückgezogen.`);
      }
      await loadUsers();
    } catch (err) {
      setError(message(err, "Das hat nicht geklappt. Bitte versuchen Sie es erneut."));
    } finally {
      setBusyUser(null);
    }
  }

  if (!restaurant) {
    return (
      <div className="flex-1 flex items-center justify-center px-4">
        {loadError ? (
          <p role="alert" className="text-sm text-[var(--color-error)]">{loadError}</p>
        ) : (
          <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
        )}
      </div>
    );
  }

  const archived = restaurant.status === "archived";
  const locked = restaurant.status === "suspended";
  const inSetup = restaurant.status === "setup";
  // A restaurant has no plan of its own: the one that applies is its
  // organisation's, and it is changed there.
  const orgPlan = isPlanId(restaurant.orgPlan) ? PLAN_DEFS[restaurant.orgPlan] : null;
  const planLabel = orgPlan ? orgPlan.name : "Kein Tarif";
  const billingHref = restaurant.orgId ? `/platform/billing?org=${restaurant.orgId}` : null;
  const missing = restaurant.setup
    ? [!restaurant.setup.hasHours ? "Öffnungszeiten" : null, !restaurant.setup.hasTables ? "ein Tisch" : null].filter(Boolean)
    : [];
  const address = [restaurant.address, restaurant.city].filter(Boolean).join(", ");

  return (
    <div className="flex-1 flex flex-col min-w-0">
      <header className="px-4 md:px-8 pt-4 sm:pt-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <div className="flex min-w-0 items-start gap-2">
            <Link
              href="/platform/restaurants"
              aria-label="Zurück zur Restaurantliste"
              className="-ml-2 w-11 h-11 sm:pointer-fine:w-8 sm:pointer-fine:h-8 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors flex-shrink-0"
            >
              <ChevronLeft className="w-4 h-4" />
            </Link>
            <div className="min-w-0">
              <h1 className="font-display text-lg sm:text-xl font-semibold text-[var(--color-on-surface)] break-words">
                {restaurant.name}
              </h1>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[var(--color-on-surface-variant)]">
                <span className="break-all">{restaurant.slug}.platzeo.de</span>
                <span aria-hidden>·</span>
                <span className="inline-flex items-center gap-1.5" data-testid="restaurant-status">
                  <span className={`w-1.5 h-1.5 rounded-full ${STATUS_DOT[restaurant.status] ?? "bg-[var(--color-outline)]"}`} aria-hidden />
                  {restaurantStatusText(restaurant.status)}
                </span>
                <span aria-hidden>·</span>
                <span data-testid="restaurant-plan">
                  {orgPlan ? `Tarif ${planLabel}` : "ohne Organisation, kein Tarif"}
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {mayEnter && (
              <Button size="sm" variant="secondary" onClick={enter} disabled={entering} className="max-sm:h-11">
                {entering ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ExternalLink className="w-3.5 h-3.5" />}
                Restaurant-Admin öffnen
              </Button>
            )}
            {archived
              ? mayManage && (
                  <Button size="sm" variant="secondary" onClick={restore} disabled={restoring} className="max-sm:h-11">
                    {restoring ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                    Wiederherstellen
                  </Button>
                )
              : mayLock &&
                (locked ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="max-sm:h-11"
                    onClick={() => {
                      setLockReason("");
                      setLockError(null);
                      setLockDialog("unlock");
                    }}
                  >
                    <Check className="w-3.5 h-3.5" />
                    Reaktivieren
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="destructive"
                    className="max-sm:h-11"
                    onClick={() => {
                      setLockReason("");
                      setLockError(null);
                      setLockDialog("lock");
                    }}
                  >
                    <Ban className="w-3.5 h-3.5" />
                    Sperren
                  </Button>
                ))}
          </div>
        </div>

        <div role="tablist" aria-label="Bereiche" className="flex gap-0 mt-3 -mb-px -ml-12 md:ml-0 overflow-x-auto">
          {TABS.map(({ id: tid, label }) => (
            <button
              key={tid}
              role="tab"
              aria-selected={tab === tid}
              onClick={() => setTab(tid)}
              className={cn(
                "px-2 sm:px-4 min-h-11 text-sm font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer",
                tab === tid
                  ? "border-[var(--color-primary)] text-[var(--color-primary)]"
                  : "border-transparent text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 min-w-0">
        <div className="max-w-[1040px] space-y-6">
          {error && (
            <p role="alert" className="flex items-start justify-between gap-3 text-sm text-[var(--color-error)]">
              <span className="min-w-0 break-words">{error}</span>
              <button type="button" aria-label="Meldung schließen" onClick={() => setError(null)} className="flex-shrink-0 inline-flex items-center justify-center pointer-coarse:-my-3 pointer-coarse:h-11 pointer-coarse:w-11 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </p>
          )}
          {archiveOutcome && <ArchiveNotice outcome={archiveOutcome} onDismiss={() => setArchiveOutcome(null)} />}
          {notice && (
            <p role="status" className="flex items-start justify-between gap-3 text-sm text-[var(--color-primary)]">
              <span className="min-w-0 break-words">{notice}</span>
              <button type="button" aria-label="Meldung schließen" onClick={() => setNotice(null)} className="flex-shrink-0 inline-flex items-center justify-center pointer-coarse:-my-3 pointer-coarse:h-11 pointer-coarse:w-11 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </p>
          )}

          {/* ── Overview ── */}
          {tab === "overview" && (
            <div className="space-y-6">
              {locked && (
                <div
                  data-testid="lock-notice"
                  className="pl-4 text-sm leading-relaxed text-[var(--color-on-surface)]"
                  style={{ borderLeft: "4px solid var(--color-error)" }}
                >
                  <p className="font-medium">
                    Gesperrt{restaurant.lock ? ` seit ${fmtDateTime(restaurant.lock.lockedAt)}` : ""}
                  </p>
                  <p className="mt-0.5 text-[var(--color-on-surface-variant)] break-words">
                    {restaurant.lock?.reason
                      ? `Grund, wie ihn die Inhaberin oder der Inhaber liest: ${restaurant.lock.reason}`
                      : "Zu dieser Sperre ist kein Grund hinterlegt."}
                  </p>
                </div>
              )}
              {inSetup && (
                <div
                  data-testid="setup-notice"
                  className="pl-4 text-sm leading-relaxed text-[var(--color-on-surface)]"
                  style={{ borderLeft: "4px solid var(--color-outline-variant)" }}
                >
                  <p className="font-medium">In Einrichtung: Gäste können noch nicht online buchen</p>
                  <p className="mt-0.5 text-[var(--color-on-surface-variant)]">
                    {missing.length > 0
                      ? `Es ${missing.length === 1 ? "fehlt" : "fehlen"} noch: ${missing.join(" und ")}. Danach schaltet die Inhaberin oder der Inhaber die Buchungsseite über die ersten Schritte im Restaurant ein.`
                      : "Öffnungszeiten und Tische sind angelegt. Es fehlt nur noch der letzte Schritt im Restaurant: die Buchungsseite einschalten."}
                  </p>
                </div>
              )}

              <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-4">
                <Fact label="Online-Buchung">
                  <span data-testid="restaurant-booking">
                    {restaurant.booking.open ? (
                      "offen"
                    ) : (
                      <>
                        geschlossen
                        {restaurant.booking.reasons.length > 0 &&
                          `: ${restaurant.booking.reasons
                            .map((reason) => gateReasonText(reason, restaurant.booking.pausedReason))
                            .join(", ")}`}
                      </>
                    )}
                  </span>
                </Fact>
                <Fact label="Reservierungen">
                  <span data-testid="restaurant-reservations">{restaurant.reservationCount.toLocaleString("de-DE")}</span>{" "}
                  insgesamt, {plural(restaurant.countedThisMonth, "Online-Reservierung", "Online-Reservierungen")} in
                  diesem Monat
                </Fact>
                <Fact label="Tische">
                  <span data-testid="restaurant-tables">{restaurant.tableCount.toLocaleString("de-DE")}</span>
                </Fact>
                <Fact label="Organisation">
                  {restaurant.orgName ? (
                    billingHref && canAccount("platform.billing.read") ? (
                      <Link href={billingHref} className={linkClass}>
                        {restaurant.orgName}
                      </Link>
                    ) : (
                      restaurant.orgName
                    )
                  ) : (
                    "keine"
                  )}
                </Fact>
                <Fact label="Tarif der Organisation">{planLabel}</Fact>
                <Fact label="Angelegt am">{fmtDate(restaurant.createdAt)}</Fact>
                <Fact label="E-Mail der Inhaberin oder des Inhabers">{restaurant.ownerEmail || "–"}</Fact>
                <Fact label="Adresse">{address || "–"}</Fact>
                <Fact label="Buchungsseite">
                  <a href={`/${restaurant.slug}`} target="_blank" rel="noreferrer" className={`${linkClass} break-all`}>
                    {restaurant.slug}.platzeo.de
                  </a>
                </Fact>
              </dl>
            </div>
          )}

          {/* ── Settings ── */}
          {tab === "settings" && (
            <div className="max-w-lg space-y-6">
              <form onSubmit={save} className="space-y-5">
                <Input
                  label="Name"
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  disabled={!mayManage}
                  error={formErrors.name}
                />
                <div>
                  <Input
                    label="Web-Adresse"
                    value={form.slug}
                    onChange={(e) => setForm((f) => ({ ...f, slug: e.target.value }))}
                    disabled={!mayManage}
                    error={formErrors.slug}
                  />
                  <p className="mt-1.5 text-xs text-[var(--color-on-surface-variant)] [overflow-wrap:anywhere]">
                    {form.slug || "…"}.platzeo.de. Die bisherige Adresse leitet nach einer Änderung weiter.
                  </p>
                </div>
                <Select
                  label="Organisation"
                  value={form.orgId}
                  onChange={(e) => setForm((f) => ({ ...f, orgId: e.target.value }))}
                  disabled={!mayManage}
                  error={formErrors.orgId}
                  options={[
                    ...(restaurant.orgId ? [] : [{ value: "", label: "Keine Organisation" }]),
                    ...orgs.map((o) => ({ value: o.id, label: o.name })),
                  ]}
                />
                {mayManage && (
                  <Button type="submit" disabled={saving || !form.name.trim() || !form.slug.trim()}>
                    {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : "Änderungen speichern"}
                  </Button>
                )}
              </form>

              <div className="space-y-3 border-t border-[var(--color-surface-container)] pt-6 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
                <p>
                  <span className="text-[var(--color-on-surface)]">
                    Status: {restaurantStatusText(restaurant.status)}.
                  </span>{" "}
                  {archived
                    ? "Das Restaurant verlässt das Archiv über „Wiederherstellen“; dabei wird geprüft, ob der Tarif der Organisation einen freien Platz hat."
                    : locked
                      ? "Die Sperre heben Sie oben mit „Reaktivieren“ auf. Das Restaurant erhält dann den Stand zurück, den es vor der Sperre hatte."
                      : inSetup
                        ? "In Betrieb geht das Restaurant, wenn Öffnungszeiten und ein Tisch angelegt sind und die Buchungsseite im Restaurant eingeschaltet wird. Von hier aus lässt sich das nicht überspringen."
                        : "Der Status wird nicht von Hand gesetzt: gesperrt wird oben mit „Sperren“, außer Betrieb genommen unten mit „Archivieren“."}
                </p>
                <p data-testid="plan-of-organisation">
                  <span className="text-[var(--color-on-surface)]">Tarif: {planLabel}.</span>{" "}
                  {restaurant.orgId ? (
                    <>
                      Der Tarif gehört zur Organisation {restaurant.orgName ?? ""} und gilt für alle ihre
                      Restaurants. Geändert wird er{" "}
                      <Link href={billingHref ?? "/platform/billing"} className={linkClass}>
                        in der Abrechnung der Organisation
                      </Link>
                      .
                    </>
                  ) : (
                    "Dieses Restaurant gehört zu keiner Organisation und hat deshalb keinen Tarif. Ordnen Sie es oben einer Organisation zu."
                  )}
                </p>
                {restaurant.customDomain && (
                  <p className="[overflow-wrap:anywhere]">
                    <span className="text-[var(--color-on-surface)]">
                      Eigene Domain: {restaurant.customDomain.name}, {DOMAIN_STATE[restaurant.customDomain.state]}.
                    </span>{" "}
                    Geändert wird sie im Restaurant unter „Buchungsseite“.{" "}
                    {mayManage && (
                      <button
                        type="button"
                        onClick={() => setRemoveDomain(true)}
                        className={cn(linkClass, "cursor-pointer pointer-coarse:min-h-11")}
                      >
                        Domain entfernen
                      </button>
                    )}
                  </p>
                )}
                {restaurant.customDomain && (
                  <RemoveDomainDialog
                    open={removeDomain}
                    domain={restaurant.customDomain}
                    platzeoHost={`${restaurant.slug}.platzeo.de`}
                    onClose={() => setRemoveDomain(false)}
                    onConfirm={() => {
                      api.platform
                        .removeCustomDomain(id)
                        .then(() => {
                          setNotice("Die Domain ist entfernt.");
                          void load();
                        })
                        .catch((err: unknown) => setError(message(err, "Die Domain konnte nicht entfernt werden.")));
                    }}
                  />
                )}
              </div>

              {mayManage && !archived && !locked && (
                <div className="border-t border-[var(--color-surface-container)] pt-6">
                  <p className="text-sm font-semibold text-[var(--color-on-surface)]">Restaurant archivieren</p>
                  <p className="mt-1 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
                    Nimmt das Restaurant außer Betrieb, ohne etwas zu löschen, und gibt seinen Platz im Tarif frei.
                  </p>
                  <div className="mt-2">
                    <ArchiveAction
                      restaurant={{ id, name: restaurant.name }}
                      onDone={(outcome) => {
                        setNotice(null);
                        setArchiveOutcome(outcome);
                        void load();
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ── Users ── */}
          {tab === "users" && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
                <p className="text-sm text-[var(--color-on-surface-variant)] max-w-[62ch]">
                  Wer in diesem Restaurant arbeitet, mit der Rolle dort. Die Rolle im Restaurant bestimmt, was
                  die Person hier darf.
                </p>
                {mayManageUsers && !archived && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="max-sm:h-11"
                    onClick={() => {
                      setInviteError(null);
                      setShowInvite(true);
                    }}
                  >
                    <Plus className="w-3.5 h-3.5" /> Ins Team einladen
                  </Button>
                )}
              </div>

              {!mayReadUsers ? (
                <p className="text-sm text-[var(--color-on-surface-variant)]">Sie können die Nutzer dieses Restaurants nicht einsehen.</p>
              ) : members === null ? (
                <Loader2 className="w-5 h-5 animate-spin text-[var(--color-outline)]" />
              ) : members.length === 0 ? (
                <p className="text-sm text-[var(--color-on-surface-variant)]">
                  Diesem Restaurant ist noch niemand zugeordnet.
                </p>
              ) : (
                <Rows
                  label="Team des Restaurants"
                  columns="minmax(0,1.6fr) minmax(0,1.1fr) minmax(0,0.9fr) 6rem"
                  head={["Person", "Rolle im Restaurant", "Letzte Anmeldung", ""]}
                >
                  {members.map((m) => (
                    <Row key={m.userId} className="items-center">
                      <Cell className="break-words">
                        <span className="font-medium">{`${m.firstName} ${m.lastName}`.trim() || m.email}</span>
                        <span className="block text-xs text-[var(--color-on-surface-variant)] break-all">{m.email}</span>
                      </Cell>
                      <Cell label="Rolle im Restaurant">
                        {mayManageUsers ? (
                          <MembershipRoleSelect
                            restaurantId={id}
                            value={roleValue(m)}
                            disabled={busyUser === m.userId}
                            label={`Rolle von ${m.firstName} ${m.lastName} in diesem Restaurant`}
                            onChange={(value) => void changeRole(m, value)}
                          />
                        ) : (
                          m.roleLabel
                        )}
                      </Cell>
                      <Cell label="Letzte Anmeldung">
                        {m.lastLoginAt ? fmtDate(m.lastLoginAt) : m.invitePending ? "Konto noch nicht aktiviert" : "noch nie"}
                      </Cell>
                      <Cell>
                        {mayManageUsers && (
                          <button
                            type="button"
                            disabled={busyUser === m.userId}
                            onClick={() => {
                              setRemoveError(null);
                              setRemoving(m);
                            }}
                            className="min-h-11 sm:pointer-fine:min-h-0 text-sm text-[var(--color-error)] hover:underline underline-offset-2 cursor-pointer disabled:opacity-50"
                          >
                            Entfernen
                          </button>
                        )}
                      </Cell>
                    </Row>
                  ))}
                </Rows>
              )}

              {invitations.length > 0 && (
                <section aria-labelledby={`${ids}-inv`} className="space-y-3">
                  <h2 id={`${ids}-inv`} className="font-display text-base font-semibold text-[var(--color-on-surface)]">
                    Einladungen
                  </h2>
                  <Rows
                    label="Einladungen in dieses Restaurant"
                    columns="minmax(0,1.6fr) minmax(0,0.9fr) minmax(0,1.3fr) 13rem"
                    head={["Person", "Rolle", "Stand", ""]}
                  >
                    {invitations.map((i) => (
                      <Row key={i.id} className="items-center">
                        <Cell className="break-words">
                          <span className="font-medium">{`${i.firstName} ${i.lastName}`.trim()}</span>
                          <span className="block text-xs text-[var(--color-on-surface-variant)] break-all">{i.email}</span>
                        </Cell>
                        <Cell label="Rolle">{i.roleLabel}</Cell>
                        <Cell label="Stand">
                          {INVITATION_STATE[i.state] ?? i.state}
                          {i.state === "pending" && `, gültig bis ${fmtDateTime(i.expiresAt)}`}
                        </Cell>
                        <Cell className="flex flex-wrap gap-x-4">
                          {i.manageable && (
                            <>
                              <button
                                type="button"
                                disabled={busyUser === i.id}
                                onClick={() => void invitationAction(i, "resend")}
                                className="min-h-11 sm:pointer-fine:min-h-0 text-sm text-[var(--color-primary)] hover:underline underline-offset-2 cursor-pointer disabled:opacity-50"
                              >
                                Erneut senden
                              </button>
                              <button
                                type="button"
                                disabled={busyUser === i.id}
                                onClick={() => void invitationAction(i, "withdraw")}
                                className="min-h-11 sm:pointer-fine:min-h-0 text-sm text-[var(--color-error)] hover:underline underline-offset-2 cursor-pointer disabled:opacity-50"
                              >
                                {i.state === "declined" ? "Entfernen" : "Zurückziehen"}
                              </button>
                            </>
                          )}
                        </Cell>
                      </Row>
                    ))}
                  </Rows>
                </section>
              )}
            </div>
          )}

          {/* ── Billing ── */}
          {tab === "billing" && (
            <div className="max-w-[62ch] space-y-3 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
              <p>
                <span className="font-display text-xl font-semibold text-[var(--color-on-surface)]">{planLabel}</span>
                {orgPlan && (
                  <>
                    {" "}
                    · {formatEur(orgPlan.priceCents)} pro Monat für {restaurant.orgName ?? "die Organisation"},
                    nicht je Restaurant
                  </>
                )}
              </p>
              <p>
                Abgerechnet wird die Organisation, nicht das einzelne Restaurant: Tarif, Testphase, Abonnement
                und Paketguthaben stehen dort.
              </p>
              {billingHref && canAccount("platform.billing.read") ? (
                <p>
                  <Link href={billingHref} className={`${linkClass} inline-flex items-center pointer-coarse:min-h-11`}>
                    Abrechnung der Organisation {restaurant.orgName ?? ""} öffnen
                  </Link>
                </p>
              ) : (
                !restaurant.orgId && <p>Dieses Restaurant gehört zu keiner Organisation und wird nicht abgerechnet.</p>
              )}
            </div>
          )}
        </div>
      </main>

      {/* ── Lock / unlock ── */}
      <Modal
        open={lockDialog !== null}
        onClose={() => !lockBusy && setLockDialog(null)}
        title={lockDialog === "lock" ? "Restaurant sperren" : "Restaurant reaktivieren"}
        dirty={lockReason.trim().length > 0}
        error={lockError}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setLockDialog(null)} disabled={lockBusy} className="max-sm:h-11">
              Abbrechen
            </Button>
            <Button
              size="sm"
              variant={lockDialog === "lock" ? "destructive" : "primary"}
              onClick={sendLock}
              disabled={lockBusy}
              className="max-sm:h-11"
            >
              {lockBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {lockDialog === "lock" ? `${restaurant.name} sperren` : `${restaurant.name} reaktivieren`}
            </Button>
          </div>
        }
      >
        <div className="space-y-4 text-sm leading-relaxed text-[var(--color-on-surface)]">
          {lockDialog === "lock" ? (
            <p>
              {restaurant.name} wird sofort gesperrt. Inhaber und Team sehen statt des Verwaltungsbereichs eine
              Sperrseite, die Staff App, API-Schlüssel und verbundene Anwendungen werden abgewiesen, und Gäste
              können nicht mehr online buchen. Bestehende Reservierungen und alle Daten bleiben erhalten.
            </p>
          ) : (
            <p>
              {restaurant.name} wird wieder freigegeben: Team, Geräte und API-Schlüssel haben sofort wieder
              Zugriff.{" "}
              {restaurant.lock?.statusBefore === "setup" || (!restaurant.lock?.statusBefore && missing.length > 0)
                ? "Das Restaurant war noch in der Einrichtung und kehrt dorthin zurück. Gäste können erst buchen, wenn es über die ersten Schritte online geht."
                : "Die Buchungsseite ist wieder so erreichbar wie vor der Sperre."}
            </p>
          )}
          <div className="flex flex-col gap-1">
            <label htmlFor={`${ids}-reason`} className="text-xs text-[var(--color-on-surface-variant)]">
              {lockDialog === "lock"
                ? "Grund (die Inhaberin oder der Inhaber liest ihn auf der Sperrseite)"
                : "Anmerkung für das Aktivitätsprotokoll (freiwillig)"}
            </label>
            <textarea
              id={`${ids}-reason`}
              value={lockReason}
              onChange={(e) => setLockReason(e.target.value)}
              rows={3}
              maxLength={500}
              className="input-underline pointer-coarse:min-h-11 w-full py-2 text-sm pointer-coarse:text-base text-[var(--color-on-surface)] bg-transparent resize-y"
            />
          </div>
        </div>
      </Modal>

      {/* ── Remove a member ── */}
      <Modal
        open={removing !== null}
        onClose={() => busyUser === null && setRemoving(null)}
        title="Aus dem Restaurant entfernen"
        error={removeError}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setRemoving(null)} disabled={busyUser !== null} className="max-sm:h-11">
              Abbrechen
            </Button>
            <Button size="sm" variant="destructive" onClick={removeMember} disabled={busyUser !== null} className="max-sm:h-11">
              {busyUser !== null && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Entfernen
            </Button>
          </div>
        }
      >
        {removing && (
          <p className="text-sm leading-relaxed text-[var(--color-on-surface)]">
            {`${removing.firstName} ${removing.lastName}`.trim() || removing.email} verliert den Zugang zu{" "}
            {restaurant.name}. Angemeldete Geräte der Staff App und verbundene Anwendungen dieser Person werden
            für dieses Restaurant sofort abgemeldet. Das Konto selbst bleibt bestehen.
          </p>
        )}
      </Modal>

      {/* ── Invite ── */}
      <Modal
        open={showInvite}
        onClose={() => !inviteBusy && setShowInvite(false)}
        title="Ins Team einladen"
        dirty={!!(invite.firstName || invite.lastName || invite.email)}
        error={inviteError}
      >
        <form onSubmit={sendInvite} className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Vorname"
              value={invite.firstName}
              onChange={(e) => setInvite((f) => ({ ...f, firstName: e.target.value }))}
              autoComplete="off"
              required
            />
            <Input
              label="Nachname"
              value={invite.lastName}
              onChange={(e) => setInvite((f) => ({ ...f, lastName: e.target.value }))}
              autoComplete="off"
              required
            />
          </div>
          <Input
            label="E-Mail"
            type="email"
            value={invite.email}
            onChange={(e) => setInvite((f) => ({ ...f, email: e.target.value }))}
            autoComplete="off"
            required
          />
          <div className="flex flex-col gap-1">
            <label htmlFor={`${ids}-invite-role`} className="text-sm font-medium text-[var(--color-on-surface-variant)]">
              Rolle im Restaurant
            </label>
            <MembershipRoleSelect
              id={`${ids}-invite-role`}
              restaurantId={id}
              value={invite.role}
              onChange={(value) => setInvite((f) => ({ ...f, role: value }))}
            />
          </div>
          <p className="text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
            Die Person erhält eine E-Mail mit einem Link, der 72 Stunden gilt. Zum Team gehört sie erst, wenn
            sie die Einladung angenommen hat.
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setShowInvite(false)} disabled={inviteBusy} className="max-sm:h-11">
              Abbrechen
            </Button>
            <Button type="submit" size="sm" disabled={inviteBusy} className="max-sm:h-11">
              {inviteBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Einladung senden
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
