"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { KeyRound, Loader2, Mail, Plus, Search, Send, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { useAccess } from "@/components/access-provider";
import {
  ACCOUNT_LEVELS,
  accountLevelDescription,
  accountLevelLabel,
  type AccountLevel,
} from "@/lib/platform/account-roles";
import type { PlatformInvitation } from "@/lib/platform/invitations";
import { matchesSearch } from "@/lib/search";
import {
  fmtDate,
  fmtDateTime,
  fmtRelativeDay,
  PlatformRequestError,
  platformRequest,
  plural,
} from "@/components/platform/format";
import {
  MembershipRoleSelect,
  roleBody,
  roleValue,
} from "@/components/platform/membership-roles";
import { Cell, Row, Rows } from "@/components/platform/rows";
import { TwoFactorRule } from "@/components/organisation/two-factor-rule";

type Membership = {
  restaurantId: string;
  restaurantName: string;
  role: string;
  roleLabel: string;
  customRoleId: string | null;
};

type User = {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  orgId: string | null;
  orgName: string | null;
  accountLevel: AccountLevel;
  accountLevelLabel: string;
  memberships: Membership[];
  lastLoginAt: string | null;
  createdAt: string;
  invitePending: boolean;
  twoFactor: boolean;
  manageable: boolean;
};

type UserRestaurant = Membership & {
  restaurantCity: string | null;
  restaurantStatus: string;
  orgName: string | null;
};

type Restaurant = { id: string; name: string; city: string | null; status: string; orgId: string | null; orgName: string | null };
type Organisation = { id: string; name: string };
type Invitation = PlatformInvitation & { manageable: boolean };
/** A new login address that waits for the person's confirmation. */
type PendingEmail = { newEmail: string; expiresAt: string };
type AccountAnswer = {
  email: string;
  pendingEmail: PendingEmail | null;
  emailChangeRequested?: boolean;
  mailed?: boolean;
};

const PAGE_SIZE = 25;

const INVITATION_STATE: Record<string, string> = {
  pending: "offen",
  expired: "abgelaufen",
  declined: "abgelehnt",
};

const labelClass = "text-sm font-medium text-[var(--color-on-surface-variant)]";
const selectClass =
  "input-underline w-full min-h-11 sm:pointer-fine:min-h-0 py-2 pr-6 text-sm pointer-coarse:text-base text-[var(--color-on-surface)] bg-transparent cursor-pointer disabled:opacity-60";
const quietButton =
  "min-h-11 sm:pointer-fine:min-h-0 text-sm hover:underline underline-offset-2 cursor-pointer disabled:opacity-50";

const personLabel = (p: { firstName: string; lastName: string; email: string }) =>
  `${p.firstName} ${p.lastName}`.trim() || p.email;

function message(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function loginText(user: Pick<User, "lastLoginAt" | "invitePending">, now: Date): string {
  if (user.lastLoginAt) return `zuletzt ${fmtRelativeDay(user.lastLoginAt, now)}`;
  return user.invitePending ? "Konto noch nicht aktiviert" : "noch nie angemeldet";
}

function restaurantLabel(r: Restaurant): string {
  return [r.name, r.city].filter(Boolean).join(", ") + (r.orgName ? ` · ${r.orgName}` : "");
}

export default function UsersPage() {
  const ids = useId();
  const { data: session } = useSession();
  const myId = session?.user?.id;
  const { canAccount } = useAccess();
  // Roles above the restaurants are the platform's to give and to take.
  const platformWide = canAccount("platform.users.manage");
  const mayManage = platformWide || canAccount("org.users.manage");
  const maySetPassword = canAccount("platform.users.set_password") || canAccount("org.users.set_password");
  const mayAttach = canAccount("platform.memberships.manage") || canAccount("org.memberships.manage");

  const [users, setUsers] = useState<User[] | null>(null);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [organisations, setOrganisations] = useState<Organisation[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [levelFilter, setLevelFilter] = useState<"" | AccountLevel>("");
  const [page, setPage] = useState(1);
  const [now] = useState(() => new Date());

  // Invite
  const [showInvite, setShowInvite] = useState(false);
  const [inviteKind, setInviteKind] = useState<"team" | "account">("team");
  const [invite, setInvite] = useState({
    firstName: "",
    lastName: "",
    email: "",
    restaurantId: "",
    role: "role:host",
    accountRole: "org_owner" as Exclude<AccountLevel, "none">,
    orgId: "",
  });
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);

  // Detail
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [edit, setEdit] = useState({ firstName: "", lastName: "", email: "", orgId: "", accountRole: "none" as AccountLevel });
  const [memberships, setMemberships] = useState<UserRestaurant[] | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailNotice, setDetailNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [attach, setAttach] = useState({ restaurantId: "", role: "role:host" });
  const [removing, setRemoving] = useState<string | null>(null);
  const [pwMode, setPwMode] = useState(false);
  const [pw, setPw] = useState({ newPassword: "", confirm: "" });
  // The reason for a reset of the second step; null while nobody asked for one.
  const [resetReason, setResetReason] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pendingEmail, setPendingEmail] = useState<PendingEmail | null>(null);
  // The account the dialog shows: an answer for another one is dropped.
  const openId = useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      // The side lists are extras; without them the page still works.
      const [u, r, o, i] = await Promise.all([
        platformRequest<User[]>("/api/platform/users"),
        platformRequest<Restaurant[]>("/api/platform/restaurants").catch(() => [] as Restaurant[]),
        platformRequest<Organisation[]>("/api/platform/organisations").catch(() => [] as Organisation[]),
        platformRequest<Invitation[]>("/api/platform/invitations").catch(() => [] as Invitation[]),
      ]);
      setUsers(u ?? []);
      setRestaurants(r ?? []);
      setOrganisations(o ?? []);
      setInvitations(i ?? []);
      setLoadError(null);
    } catch (err) {
      setLoadError(message(err, "Die Nutzer konnten nicht geladen werden."));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = users?.find((u) => u.id === selectedId) ?? null;

  const loadMemberships = useCallback(async (userId: string) => {
    try {
      setMemberships(await platformRequest<UserRestaurant[]>(`/api/platform/users/${userId}/restaurants`));
    } catch (err) {
      setMemberships([]);
      setDetailError(message(err, "Die Restaurants der Person konnten nicht geladen werden."));
    }
  }, []);

  /** The waiting address is not part of the list; the account's own read has it. */
  const loadPendingEmail = useCallback(async (userId: string) => {
    const account = await platformRequest<AccountAnswer>(`/api/platform/users/${userId}`).catch(() => null);
    if (openId.current !== userId || !account) return null;
    setPendingEmail(account.pendingEmail ?? null);
    return account;
  }, []);

  const filtered = useMemo(() => {
    if (!users) return [];
    return users.filter(
      (u) =>
        (!levelFilter || u.accountLevel === levelFilter) &&
        matchesSearch(search, [
          u.firstName,
          u.lastName,
          u.email,
          u.orgName ?? "",
          ...u.memberships.map((m) => m.restaurantName),
        ]),
    );
  }, [users, search, levelFilter]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const shown = filtered.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  function open(user: User) {
    setSelectedId(user.id);
    setEdit({
      firstName: user.firstName ?? "",
      lastName: user.lastName ?? "",
      email: user.email ?? "",
      orgId: user.orgId ?? "",
      accountRole: user.accountLevel,
    });
    setMemberships(null);
    setDetailError(null);
    setDetailNotice(null);
    setAttach({ restaurantId: "", role: "role:host" });
    setRemoving(null);
    setPwMode(false);
    setPw({ newPassword: "", confirm: "" });
    setResetReason(null);
    setConfirmDelete(false);
    setPendingEmail(null);
    openId.current = user.id;
    void loadMemberships(user.id);
    void loadPendingEmail(user.id);
  }

  function close() {
    if (busy) return;
    openId.current = null;
    setSelectedId(null);
  }

  /** Run one change of the open account, then refresh list and dialog. */
  async function act(key: string, run: () => Promise<string | null>, fallback: string) {
    if (!selected) return;
    setBusy(key);
    setDetailError(null);
    setDetailNotice(null);
    try {
      const done = await run();
      await Promise.all([load(), loadMemberships(selected.id)]);
      if (done) setDetailNotice(done);
    } catch (err) {
      setDetailError(message(err, fallback));
    } finally {
      setBusy(null);
    }
  }

  async function sendInvite(e: React.FormEvent) {
    e.preventDefault();
    setInviteBusy(true);
    setInviteError(null);
    try {
      const person = {
        firstName: invite.firstName.trim(),
        lastName: invite.lastName.trim(),
        email: invite.email.trim(),
      };
      if (inviteKind === "team") {
        if (!invite.restaurantId) {
          setInviteError("Bitte wählen Sie ein Restaurant.");
          return;
        }
        const body = roleBody(invite.role);
        const sent = await platformRequest<{ email: string; emailSent: boolean }>("/api/platform/users/invite", {
          json: {
            ...person,
            restaurantId: invite.restaurantId,
            ...("customRoleId" in body ? body : { restaurantRole: body.role }),
          },
        });
        const where = restaurants.find((r) => r.id === invite.restaurantId)?.name ?? "das Restaurant";
        setNotice(
          sent.emailSent
            ? `Einladung an ${sent.email} gesendet. Die Person gehört zum Team von ${where}, sobald sie die Einladung angenommen hat.`
            : `Die Einladung für ${sent.email} ist angelegt, die E-Mail konnte aber nicht gesendet werden. Senden Sie sie unter „Einladungen“ erneut.`,
        );
      } else {
        const sent = await platformRequest<{ email: string; emailSent: boolean }>("/api/platform/users/invite", {
          json: {
            ...person,
            accountRole: invite.accountRole,
            ...(invite.accountRole === "org_owner" ? { orgId: invite.orgId || null } : {}),
          },
        });
        setNotice(
          sent.emailSent
            ? `Konto für ${sent.email} angelegt und Einladung gesendet (72 Stunden gültig).`
            : `Konto für ${sent.email} angelegt, die Einladung konnte aber nicht gesendet werden. Senden Sie sie im Konto erneut.`,
        );
      }
      setShowInvite(false);
      setInvite((f) => ({ ...f, firstName: "", lastName: "", email: "" }));
      await load();
    } catch (err) {
      setInviteError(message(err, "Die Einladung konnte nicht gesendet werden."));
    } finally {
      setInviteBusy(false);
    }
  }

  async function invitationAction(invitation: Invitation, action: "resend" | "withdraw") {
    setBusy(invitation.id);
    setPageError(null);
    try {
      if (action === "resend") {
        await platformRequest(`/api/platform/invitations/${invitation.id}/resend`, { method: "POST" });
        setNotice(`Einladung an ${invitation.email} erneut gesendet.`);
      } else {
        await platformRequest(`/api/platform/invitations/${invitation.id}`, { method: "DELETE" });
        setNotice(`Die Einladung für ${invitation.email} ist zurückgezogen.`);
      }
      await load();
    } catch (err) {
      setPageError(message(err, "Das hat nicht geklappt. Bitte versuchen Sie es erneut."));
    } finally {
      setBusy(null);
    }
  }

  async function saveAccount(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    await act(
      "account",
      async () => {
        const saved = await platformRequest<AccountAnswer | null>(`/api/platform/users/${selected.id}`, {
          method: "PUT",
          json: {
            firstName: edit.firstName.trim(),
            lastName: edit.lastName.trim(),
            email: edit.email.trim(),
            // Only platform staff move an account or change its role above
            // the restaurants; everybody else sends neither.
            ...(platformWide ? { orgId: edit.orgId || null, accountRole: edit.accountRole } : {}),
          },
        });
        setPendingEmail(saved?.pendingEmail ?? null);
        if (!saved?.emailChangeRequested || !saved.pendingEmail) return "Änderungen gespeichert.";
        // The login stays the old address until the person confirms the
        // link, so the field goes back to what is on file.
        setEdit((f) => ({ ...f, email: saved.email }));
        return saved.mailed === false
          ? `Die neue Adresse ${saved.pendingEmail.newEmail} ist vorgemerkt, die E-Mail mit dem Bestätigungs-Link konnte aber nicht gesendet werden. Ziehen Sie die Änderung zurück und tragen Sie die Adresse erneut ein.`
          : `Ein Bestätigungs-Link ist an ${saved.pendingEmail.newEmail} unterwegs. Die Adresse gilt, sobald die Person ihn bestätigt hat.`;
      },
      "Die Änderungen konnten nicht gespeichert werden.",
    );
  }

  async function withdrawEmailChange() {
    if (!selected || !pendingEmail) return;
    const waiting = pendingEmail.newEmail;
    await act(
      "email-cancel",
      async () => {
        try {
          await platformRequest(`/api/platform/users/${selected.id}/email`, { method: "DELETE" });
        } catch (err) {
          if (!(err instanceof PlatformRequestError) || err.status !== 404) throw err;
          // Nothing waits any more: confirmed, cancelled by the person or
          // run out in the meantime. Show the account as it is now.
          const account = await loadPendingEmail(selected.id);
          if (account) setEdit((f) => ({ ...f, email: account.email }));
          return "Für dieses Konto wartet keine neue Adresse mehr: Die Änderung wurde inzwischen bestätigt, abgebrochen oder ist abgelaufen.";
        }
        setPendingEmail(null);
        return `Die Änderung ist zurückgezogen. Der Link an ${waiting} gilt nicht mehr.`;
      },
      "Die Änderung konnte nicht zurückgezogen werden.",
    );
  }

  async function setPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    if (pw.newPassword.length < 8) {
      setDetailError("Das Passwort muss mindestens 8 Zeichen lang sein.");
      return;
    }
    if (pw.newPassword !== pw.confirm) {
      setDetailError("Die Passwörter stimmen nicht überein.");
      return;
    }
    await act(
      "password",
      async () => {
        await platformRequest(`/api/platform/users/${selected.id}/password`, {
          method: "PUT",
          json: { newPassword: pw.newPassword },
        });
        setPwMode(false);
        setPw({ newPassword: "", confirm: "" });
        return "Das Passwort ist gesetzt. Die Person wurde überall abgemeldet; offene Links zum Zurücksetzen und Aktivieren gelten nicht mehr.";
      },
      "Das Passwort konnte nicht gesetzt werden.",
    );
  }

  async function resetTwoFactor(e: React.FormEvent) {
    e.preventDefault();
    if (!selected || resetReason === null) return;
    if (!resetReason.trim()) {
      setDetailError("Bitte geben Sie einen Grund an.");
      return;
    }
    await act(
      "two-factor",
      async () => {
        const done = await platformRequest<{ mailed: boolean }>(`/api/platform/users/${selected.id}/reset-two-factor`, {
          json: { reason: resetReason.trim() },
        });
        setResetReason(null);
        return `Die Zwei-Faktor-Anmeldung ist zurückgesetzt. Die Person wurde überall abgemeldet${
          done.mailed ? " und per E-Mail informiert" : ", die E-Mail an sie konnte aber nicht gesendet werden"
        }.`;
      },
      "Die Zwei-Faktor-Anmeldung konnte nicht zurückgesetzt werden.",
    );
  }

  async function removeUser() {
    if (!selected) return;
    setBusy("delete");
    setDetailError(null);
    try {
      await platformRequest(`/api/platform/users/${selected.id}`, { method: "DELETE" });
      const name = personLabel(selected);
      setSelectedId(null);
      setNotice(`${name} wurde gelöscht.`);
      await load();
    } catch (err) {
      setDetailError(message(err, "Das Konto konnte nicht gelöscht werden."));
      setConfirmDelete(false);
    } finally {
      setBusy(null);
    }
  }

  if (!users) {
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

  const openInvitations = invitations.filter((i) => i.state === "pending").length;
  const isSelf = !!selected && selected.id === myId;
  const canManageSelected = !!selected?.manageable && mayManage;
  const memberOf = new Set((memberships ?? []).map((m) => m.restaurantId));
  // An account of an organisation is attached inside it; other teams ask the
  // person through an invitation.
  const attachable = restaurants.filter(
    (r) => !memberOf.has(r.id) && r.status !== "archived" && (!selected?.orgId || !r.orgId || r.orgId === selected.orgId),
  );
  const invitable = restaurants.filter((r) => r.status !== "archived");
  const levelOptions = (platformWide ? ACCOUNT_LEVELS : (["org_owner", "none"] as const)).map((level) => ({
    value: level,
    label: level === "none" ? "Ohne Rolle auf Konto-Ebene" : accountLevelLabel(level),
  }));

  return (
    <div className="flex-1 flex flex-col min-w-0">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 md:px-8 py-4 sm:py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <div className="min-w-0">
          <h1 className="font-display text-lg sm:text-xl font-semibold text-[var(--color-on-surface)]">Nutzer</h1>
          <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
            {plural(users.length, "Konto", "Konten")}
            {openInvitations > 0 ? ` · ${plural(openInvitations, "offene Einladung", "offene Einladungen")}` : ""}
          </p>
        </div>
        {mayManage && (
          <Button
            size="sm"
            variant="primary"
            className="max-sm:h-11"
            onClick={() => {
              setInviteError(null);
              setInviteKind("team");
              setShowInvite(true);
            }}
          >
            <Plus className="w-3.5 h-3.5" />
            Nutzer einladen
          </Button>
        )}
      </header>

      <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 min-w-0">
        <div className="max-w-[1240px] space-y-6 sm:space-y-8">
          {notice && (
            <p role="status" className="flex items-start justify-between gap-3 text-sm text-[var(--color-primary)]">
              <span className="min-w-0 break-words">{notice}</span>
              <button type="button" aria-label="Meldung schließen" onClick={() => setNotice(null)} className="flex-shrink-0 inline-flex items-center justify-center pointer-coarse:-my-3 pointer-coarse:h-11 pointer-coarse:w-11 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </p>
          )}
          {(pageError || loadError) && (
            <p role="alert" className="text-sm text-[var(--color-error)]">{pageError ?? loadError}</p>
          )}

          <p className="text-sm leading-relaxed text-[var(--color-on-surface-variant)] max-w-[80ch]">
            Ein Konto hat zwei Arten von Rollen. Die Rolle auf Konto-Ebene gilt oberhalb der Restaurants
            (Plattform oder Organisation). Was jemand in einem Restaurant darf, bestimmt allein die Rolle dort;
            sie wird je Restaurant vergeben.
          </p>

          <section aria-labelledby={`${ids}-accounts`} className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
              <h2 id={`${ids}-accounts`} className="font-display text-base font-semibold text-[var(--color-on-surface)]">
                Konten{" "}
                <span className="font-sans text-sm font-normal text-[var(--color-on-surface-variant)]" data-testid="users-count">
                  {filtered.length === users.length ? users.length : `${filtered.length} von ${users.length}`}
                </span>
              </h2>
              <div className="flex flex-wrap items-end gap-x-6 gap-y-3 w-full sm:w-auto">
                <div className="relative w-full sm:w-80">
                  <label htmlFor={`${ids}-search`} className="sr-only">
                    Nutzer suchen
                  </label>
                  <Search className="pointer-events-none absolute left-0 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--color-outline)]" aria-hidden />
                  <input
                    id={`${ids}-search`}
                    type="search"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Name, E-Mail, Organisation, Restaurant"
                    autoComplete="off"
                    className="input-underline w-full min-h-11 sm:pointer-fine:min-h-0 py-2 pl-6 text-sm pointer-coarse:text-base text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent"
                  />
                </div>
                <label className="flex items-center gap-2 text-sm text-[var(--color-on-surface-variant)]">
                  Konto-Ebene
                  <select
                    value={levelFilter}
                    onChange={(e) => {
                      setLevelFilter(e.target.value as "" | AccountLevel);
                      setPage(1);
                    }}
                    className="input-underline min-h-11 sm:pointer-fine:min-h-0 py-1.5 pr-6 text-sm pointer-coarse:text-base text-[var(--color-on-surface)] bg-transparent cursor-pointer"
                  >
                    <option value="">Alle</option>
                    {levelOptions.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>

            {filtered.length === 0 ? (
              <p role="status" className="text-sm text-[var(--color-on-surface-variant)]">
                {users.length === 0 ? "Noch kein Konto." : "Kein Konto passt zu dieser Auswahl."}
              </p>
            ) : (
              <Rows
                wide="xl"
                label="Konten"
                columns="minmax(0,1.5fr) minmax(0,1fr) minmax(0,0.9fr) minmax(0,1.7fr) minmax(0,0.9fr) 4.5rem"
                head={["Person", "Organisation", "Rolle auf Konto-Ebene", "Restaurants und Rolle dort", "Anmeldung", ""]}
              >
                {shown.map((user) => (
                  <Row key={user.id} className="items-start">
                    <Cell className="break-words">
                      <span className="font-medium">{personLabel(user)}</span>
                      {user.id === myId && <span className="text-[var(--color-on-surface-variant)]"> (Sie)</span>}
                      <span className="block text-xs text-[var(--color-on-surface-variant)] break-all">{user.email}</span>
                    </Cell>
                    <Cell label="Organisation" className="break-words">{user.orgName ?? "keine"}</Cell>
                    <Cell label="Rolle auf Konto-Ebene" className="break-words">
                      <span data-testid="account-level">{user.accountLevel === "none" ? "keine" : user.accountLevelLabel}</span>
                    </Cell>
                    <Cell label="Restaurants und Rolle dort" className="break-words">
                      {user.memberships.length === 0 ? (
                        <span className="text-[var(--color-on-surface-variant)]">
                          {user.accountLevel === "org_owner" ? "alle der Organisation, als Inhaber" : "keines"}
                        </span>
                      ) : (
                        <span data-testid="membership-roles">
                          {user.memberships
                            .slice(0, 3)
                            .map((m) => `${m.restaurantName}: ${m.roleLabel}`)
                            .join("; ")}
                          {user.memberships.length > 3 && `; und ${user.memberships.length - 3} weitere`}
                        </span>
                      )}
                    </Cell>
                    <Cell label="Anmeldung">{loginText(user, now)}</Cell>
                    <Cell>
                      <button
                        type="button"
                        onClick={() => open(user)}
                        aria-label={`${personLabel(user)} öffnen`}
                        className={`${quietButton} text-[var(--color-primary)]`}
                      >
                        Öffnen
                      </button>
                    </Cell>
                  </Row>
                ))}
              </Rows>
            )}

            {pages > 1 && (
              <nav aria-label="Seiten" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                <Button size="sm" variant="secondary" className="max-sm:h-11" disabled={current <= 1} onClick={() => setPage(current - 1)}>
                  Zurück
                </Button>
                <span className="text-[var(--color-on-surface-variant)]">
                  Seite {current} von {pages}
                </span>
                <Button size="sm" variant="secondary" className="max-sm:h-11" disabled={current >= pages} onClick={() => setPage(current + 1)}>
                  Weiter
                </Button>
              </nav>
            )}
          </section>

          {!platformWide && canAccount("org.users.manage") && <TwoFactorRule />}

          {invitations.length > 0 && (
            <section aria-labelledby={`${ids}-invitations`} className="space-y-4">
              <h2 id={`${ids}-invitations`} className="font-display text-base font-semibold text-[var(--color-on-surface)]">
                Einladungen{" "}
                <span className="font-sans text-sm font-normal text-[var(--color-on-surface-variant)]">{invitations.length}</span>
              </h2>
              <p className="text-sm leading-relaxed text-[var(--color-on-surface-variant)] max-w-[80ch]">
                Wer in das Team eines Restaurants eingeladen ist, steht hier, bis die Einladung angenommen ist.
                Ein Konto und die Zuordnung zum Restaurant entstehen erst mit der Annahme.
              </p>
              <Rows
                wide="xl"
                label="Einladungen"
                columns="minmax(0,1.5fr) minmax(0,1.2fr) minmax(0,0.9fr) minmax(0,1.3fr) 13rem"
                head={["Person", "Restaurant", "Rolle dort", "Stand", ""]}
              >
                {invitations.map((i) => (
                  <Row key={i.id} className="items-start">
                    <Cell className="break-words">
                      <span className="font-medium">{`${i.firstName} ${i.lastName}`.trim()}</span>
                      <span className="block text-xs text-[var(--color-on-surface-variant)] break-all">{i.email}</span>
                    </Cell>
                    <Cell label="Restaurant" className="break-words">{i.restaurantName}</Cell>
                    <Cell label="Rolle dort">{i.roleLabel}</Cell>
                    <Cell label="Stand" className="break-words">
                      <span data-testid="invitation-state">{INVITATION_STATE[i.state] ?? i.state}</span>
                      {i.state === "pending" && `, gültig bis ${fmtDateTime(i.expiresAt)}`}
                      {i.state === "expired" && ` seit ${fmtDateTime(i.expiresAt)}`}
                      {i.state === "declined" && i.respondedAt && ` am ${fmtDate(i.respondedAt)}`}
                    </Cell>
                    <Cell className="flex flex-wrap gap-x-4">
                      {i.manageable && (
                        <>
                          <button
                            type="button"
                            disabled={busy === i.id}
                            onClick={() => void invitationAction(i, "resend")}
                            className={`${quietButton} text-[var(--color-primary)]`}
                          >
                            Erneut senden
                          </button>
                          <button
                            type="button"
                            disabled={busy === i.id}
                            onClick={() => void invitationAction(i, "withdraw")}
                            className={`${quietButton} text-[var(--color-error)]`}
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
      </main>

      {/* ── Invite ── */}
      <Modal
        open={showInvite}
        onClose={() => !inviteBusy && setShowInvite(false)}
        title="Nutzer einladen"
        dirty={!!(invite.firstName || invite.lastName || invite.email)}
        error={inviteError}
      >
        <form onSubmit={sendInvite} className="space-y-5">
          {platformWide && (
            <fieldset className="space-y-2">
              <legend className={labelClass}>Wofür</legend>
              {(
                [
                  ["team", "In das Team eines Restaurants", "Die Person erhält eine Rolle in diesem Restaurant."],
                  ["account", "Als Konto mit einer Rolle auf Konto-Ebene", "Plattform-Admin, Plattform-Support oder Inhaber einer Organisation."],
                ] as const
              ).map(([kind, title, text]) => (
                <label key={kind} className="flex items-start gap-3 min-h-11 cursor-pointer text-sm">
                  <input
                    type="radio"
                    name={`${ids}-kind`}
                    checked={inviteKind === kind}
                    onChange={() => setInviteKind(kind)}
                    className="mt-1 accent-[var(--color-primary)]"
                  />
                  <span>
                    <span className="block text-[var(--color-on-surface)]">{title}</span>
                    <span className="block text-xs text-[var(--color-on-surface-variant)]">{text}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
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
          {inviteKind === "team" ? (
            <>
              <div className="flex flex-col gap-1">
                <label htmlFor={`${ids}-invite-restaurant`} className={labelClass}>
                  Restaurant
                </label>
                <select
                  id={`${ids}-invite-restaurant`}
                  value={invite.restaurantId}
                  onChange={(e) => setInvite((f) => ({ ...f, restaurantId: e.target.value, role: "role:host" }))}
                  className={selectClass}
                  required
                >
                  <option value="">Restaurant auswählen …</option>
                  {invitable.map((r) => (
                    <option key={r.id} value={r.id}>
                      {restaurantLabel(r)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor={`${ids}-invite-role`} className={labelClass}>
                  Rolle im Restaurant
                </label>
                <MembershipRoleSelect
                  id={`${ids}-invite-role`}
                  restaurantId={invite.restaurantId || null}
                  value={invite.role}
                  onChange={(value) => setInvite((f) => ({ ...f, role: value }))}
                  className={selectClass}
                />
              </div>
              <p className="text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
                Die Person erhält eine E-Mail mit einem Link, der 72 Stunden gilt. Zum Team gehört sie erst,
                wenn sie die Einladung angenommen hat.
              </p>
            </>
          ) : (
            <>
              <div className="flex flex-col gap-1">
                <label htmlFor={`${ids}-invite-level`} className={labelClass}>
                  Rolle auf Konto-Ebene
                </label>
                <select
                  id={`${ids}-invite-level`}
                  value={invite.accountRole}
                  onChange={(e) => setInvite((f) => ({ ...f, accountRole: e.target.value as Exclude<AccountLevel, "none"> }))}
                  className={selectClass}
                >
                  {ACCOUNT_LEVELS.filter((l) => l !== "none").map((level) => (
                    <option key={level} value={level}>
                      {accountLevelLabel(level)}
                    </option>
                  ))}
                </select>
                <p className="text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
                  {accountLevelDescription(invite.accountRole)}
                </p>
              </div>
              {invite.accountRole === "org_owner" && (
                <Select
                  label="Organisation"
                  value={invite.orgId}
                  onChange={(e) => setInvite((f) => ({ ...f, orgId: e.target.value }))}
                  options={[
                    { value: "", label: "Organisation auswählen …" },
                    ...organisations.map((o) => ({ value: o.id, label: o.name })),
                  ]}
                />
              )}
              <p className="text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
                Das Konto wird sofort angelegt. Die Person erhält eine E-Mail mit einem Link, der 72 Stunden
                gilt, und legt damit ihr Passwort fest.
              </p>
            </>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setShowInvite(false)} disabled={inviteBusy} className="max-sm:h-11">
              Abbrechen
            </Button>
            <Button type="submit" size="sm" disabled={inviteBusy} className="max-sm:h-11">
              {inviteBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              Einladung senden
            </Button>
          </div>
        </form>
      </Modal>

      {/* ── Detail ── */}
      <Modal
        open={!!selected}
        onClose={close}
        title={selected ? personLabel(selected) : "Nutzer"}
        className="max-w-2xl"
        error={detailError}
      >
        {selected && (
          <div className="space-y-7 text-sm">
            {detailNotice && (
              <p role="status" className="text-[var(--color-primary)]">
                {detailNotice}
              </p>
            )}
            {!canManageSelected && (
              <p className="leading-relaxed text-[var(--color-on-surface-variant)]">
                Dieses Konto liegt außerhalb Ihres Verwaltungsbereichs und kann nur angesehen werden.
              </p>
            )}

            {/* Account */}
            <form onSubmit={saveAccount} className="space-y-5" data-testid="account-section">
              <h3 className="font-medium text-[var(--color-on-surface)]">Konto</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label="Vorname"
                  value={edit.firstName}
                  onChange={(e) => setEdit((f) => ({ ...f, firstName: e.target.value }))}
                  disabled={!canManageSelected}
                />
                <Input
                  label="Nachname"
                  value={edit.lastName}
                  onChange={(e) => setEdit((f) => ({ ...f, lastName: e.target.value }))}
                  disabled={!canManageSelected}
                />
              </div>
              <Input
                label="E-Mail (Anmeldung)"
                type="email"
                value={edit.email}
                onChange={(e) => setEdit((f) => ({ ...f, email: e.target.value }))}
                disabled={!canManageSelected}
              />
              {pendingEmail && (
                <div
                  className="pl-4 leading-relaxed text-[var(--color-on-surface-variant)]"
                  style={{ borderLeft: "4px solid var(--color-status-pending)" }}
                  data-testid="pending-email"
                >
                  <p className="font-semibold text-[var(--color-on-surface)]">Neue Adresse wartet auf Bestätigung</p>
                  <p className="mt-1">
                    <span className="font-semibold text-[var(--color-on-surface)] [overflow-wrap:anywhere]">
                      {pendingEmail.newEmail}
                    </span>{" "}
                    gilt, sobald die Person den Link bestätigt, der dorthin gesendet wurde (gültig bis{" "}
                    {fmtDateTime(pendingEmail.expiresAt)}). Bis dahin meldet sie sich weiter mit{" "}
                    <span className="[overflow-wrap:anywhere]">{selected.email}</span> an.
                    {canManageSelected ? " Für eine andere Adresse ziehen Sie diese Änderung zuerst zurück." : ""}
                  </p>
                  {canManageSelected && (
                    <button
                      type="button"
                      onClick={() => void withdrawEmailChange()}
                      disabled={busy !== null}
                      className="-mx-1.5 mt-1 min-h-11 sm:pointer-fine:min-h-0 cursor-pointer rounded-[4px] px-1.5 py-1 font-medium text-[var(--color-primary)] hover:bg-[var(--color-surface-container-low)] disabled:cursor-default disabled:opacity-50"
                    >
                      {busy === "email-cancel" && <Loader2 className="mr-1.5 inline w-3.5 h-3.5 animate-spin" />}
                      Änderung zurückziehen
                    </button>
                  )}
                </div>
              )}
              {platformWide && canManageSelected ? (
                <>
                  <div className="flex flex-col gap-1">
                    <label htmlFor={`${ids}-level`} className={labelClass}>
                      Rolle auf Konto-Ebene
                    </label>
                    <select
                      id={`${ids}-level`}
                      value={edit.accountRole}
                      onChange={(e) => setEdit((f) => ({ ...f, accountRole: e.target.value as AccountLevel }))}
                      className={selectClass}
                    >
                      {ACCOUNT_LEVELS.map((level) => (
                        <option key={level} value={level}>
                          {accountLevelLabel(level)}
                        </option>
                      ))}
                    </select>
                    <p className="text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
                      {accountLevelDescription(edit.accountRole)}
                    </p>
                    {isSelf && edit.accountRole !== selected.accountLevel && (
                      <p className="text-xs leading-relaxed text-[var(--color-error)]">
                        Sie ändern Ihre eigene Rolle. Der Zugriff auf diesen Bereich kann dadurch verloren gehen.
                      </p>
                    )}
                  </div>
                  <Select
                    label="Organisation"
                    value={edit.orgId}
                    onChange={(e) => setEdit((f) => ({ ...f, orgId: e.target.value }))}
                    options={[{ value: "", label: "Keine Organisation" }, ...organisations.map((o) => ({ value: o.id, label: o.name }))]}
                  />
                </>
              ) : (
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3">
                  <div>
                    <dt className="text-xs text-[var(--color-on-surface-variant)]">Rolle auf Konto-Ebene</dt>
                    <dd>{selected.accountLevel === "none" ? "keine" : selected.accountLevelLabel}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--color-on-surface-variant)]">Organisation</dt>
                    <dd className="break-words">{selected.orgName ?? "keine"}</dd>
                  </div>
                </dl>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-[var(--color-on-surface-variant)]">
                  Registriert am {fmtDate(selected.createdAt)} · {loginText(selected, now)}
                </p>
                {canManageSelected && (
                  <Button type="submit" size="sm" disabled={busy !== null} className="max-sm:h-11">
                    {busy === "account" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Speichern
                  </Button>
                )}
              </div>
            </form>

            {/* Restaurants */}
            <section aria-labelledby={`${ids}-memberships`} className="space-y-3" data-testid="membership-section">
              <h3 id={`${ids}-memberships`} className="font-medium text-[var(--color-on-surface)]">
                Restaurants und Rolle dort
              </h3>
              {memberships === null ? (
                <Loader2 className="w-4 h-4 animate-spin text-[var(--color-outline)]" />
              ) : memberships.length === 0 ? (
                <p className="leading-relaxed text-[var(--color-on-surface-variant)]">
                  {selected.accountLevel === "org_owner"
                    ? "Keinem Restaurant einzeln zugeordnet. Als Organisationsinhaber erreicht die Person alle Restaurants der Organisation mit Inhaberrechten."
                    : selected.accountLevel === "none"
                      ? "Keinem Restaurant zugeordnet. Nach der Anmeldung sieht die Person kein Restaurant."
                      : "Keinem Restaurant zugeordnet. Plattform-Konten öffnen Restaurants über die Restaurantliste."}
                </p>
              ) : (
                <ul className="space-y-3">
                  {memberships.map((m) => (
                    <li key={m.restaurantId} className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_12rem_auto] gap-x-4 gap-y-1 sm:items-center">
                      <span className="min-w-0 break-words">
                        <span className="text-[var(--color-on-surface)]">{m.restaurantName}</span>
                        <span className="block text-xs text-[var(--color-on-surface-variant)]">
                          {[m.restaurantCity, m.orgName, m.restaurantStatus === "archived" ? "archiviert" : null].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      {canManageSelected && mayAttach ? (
                        <MembershipRoleSelect
                          restaurantId={m.restaurantId}
                          value={roleValue(m)}
                          disabled={busy !== null}
                          label={`Rolle in ${m.restaurantName}`}
                          className={selectClass}
                          onChange={(value) =>
                            void act(
                              `role-${m.restaurantId}`,
                              async () => {
                                await platformRequest(`/api/platform/users/${selected.id}/restaurants/${m.restaurantId}`, {
                                  method: "PATCH",
                                  json: roleBody(value),
                                });
                                return `Die Rolle in ${m.restaurantName} ist geändert.`;
                              },
                              "Die Rolle konnte nicht geändert werden.",
                            )
                          }
                        />
                      ) : (
                        <span>{m.roleLabel}</span>
                      )}
                      {canManageSelected && mayAttach && (
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => setRemoving(removing === m.restaurantId ? null : m.restaurantId)}
                          className={`${quietButton} text-[var(--color-error)] text-left`}
                        >
                          Entfernen
                        </button>
                      )}
                      {removing === m.restaurantId && (
                        <div className="sm:col-span-3 space-y-2 pl-4" style={{ borderLeft: "4px solid var(--color-error)" }}>
                          <p className="leading-relaxed text-[var(--color-on-surface)]">
                            {personLabel(selected)} verliert den Zugang zu {m.restaurantName}. Angemeldete Geräte
                            der Staff App und verbundene Anwendungen dieser Person werden für dieses Restaurant
                            sofort abgemeldet.
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <Button size="sm" variant="ghost" onClick={() => setRemoving(null)} disabled={busy !== null} className="max-sm:h-11">
                              Abbrechen
                            </Button>
                            <Button
                              size="sm"
                              variant="destructive"
                              className="max-sm:h-11"
                              disabled={busy !== null}
                              onClick={() =>
                                void act(
                                  `remove-${m.restaurantId}`,
                                  async () => {
                                    await platformRequest(`/api/platform/users/${selected.id}/restaurants/${m.restaurantId}`, {
                                      method: "DELETE",
                                    });
                                    setRemoving(null);
                                    return `${personLabel(selected)} ist aus ${m.restaurantName} entfernt.`;
                                  },
                                  "Die Zuordnung konnte nicht entfernt werden.",
                                )
                              }
                            >
                              Aus {m.restaurantName} entfernen
                            </Button>
                          </div>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {canManageSelected && mayAttach && attachable.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_12rem_auto] gap-x-4 gap-y-2 sm:items-end pt-2">
                  <div className="flex flex-col gap-1 min-w-0">
                    <label htmlFor={`${ids}-attach`} className={labelClass}>
                      Restaurant zuordnen
                    </label>
                    <select
                      id={`${ids}-attach`}
                      value={attach.restaurantId}
                      disabled={busy !== null}
                      onChange={(e) => setAttach({ restaurantId: e.target.value, role: "role:host" })}
                      className={selectClass}
                    >
                      <option value="">Restaurant auswählen …</option>
                      {attachable.map((r) => (
                        <option key={r.id} value={r.id}>
                          {restaurantLabel(r)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-col gap-1">
                    <label htmlFor={`${ids}-attach-role`} className={labelClass}>
                      Rolle dort
                    </label>
                    <MembershipRoleSelect
                      id={`${ids}-attach-role`}
                      restaurantId={attach.restaurantId || null}
                      value={attach.role}
                      disabled={busy !== null || !attach.restaurantId}
                      className={selectClass}
                      onChange={(value) => setAttach((f) => ({ ...f, role: value }))}
                    />
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="max-sm:h-11"
                    disabled={!attach.restaurantId || busy !== null}
                    onClick={() =>
                      void act(
                        "attach",
                        async () => {
                          const where = restaurants.find((r) => r.id === attach.restaurantId)?.name ?? "dem Restaurant";
                          await platformRequest(`/api/platform/users/${selected.id}/restaurants`, {
                            json: { restaurantId: attach.restaurantId, ...roleBody(attach.role) },
                          });
                          setAttach({ restaurantId: "", role: "role:host" });
                          return `${personLabel(selected)} ist ${where} zugeordnet.`;
                        },
                        "Die Zuordnung hat nicht geklappt.",
                      )
                    }
                  >
                    {busy === "attach" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Zuordnen
                  </Button>
                </div>
              )}
            </section>

            {/* Password and access */}
            {canManageSelected && (
              <section aria-labelledby={`${ids}-access`} className="space-y-3">
                <h3 id={`${ids}-access`} className="font-medium text-[var(--color-on-surface)]">
                  Passwort und Zugang
                </h3>
                {pwMode ? (
                  <form onSubmit={setPassword} className="space-y-4">
                    <Input
                      label="Neues Passwort"
                      type="password"
                      value={pw.newPassword}
                      onChange={(e) => setPw((f) => ({ ...f, newPassword: e.target.value }))}
                      placeholder="Mindestens 8 Zeichen"
                      autoComplete="new-password"
                    />
                    <Input
                      label="Wiederholen"
                      type="password"
                      value={pw.confirm}
                      onChange={(e) => setPw((f) => ({ ...f, confirm: e.target.value }))}
                      autoComplete="new-password"
                    />
                    <p className="text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
                      Das Passwort gilt sofort. Teilen Sie es der Person auf sicherem Weg mit, oder senden Sie
                      stattdessen einen Link zum Zurücksetzen.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="max-sm:h-11"
                        onClick={() => {
                          setPwMode(false);
                          setPw({ newPassword: "", confirm: "" });
                          setDetailError(null);
                        }}
                      >
                        Abbrechen
                      </Button>
                      <Button type="submit" size="sm" disabled={busy !== null || !pw.newPassword || !pw.confirm} className="max-sm:h-11">
                        {busy === "password" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        Passwort setzen
                      </Button>
                    </div>
                  </form>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {maySetPassword && (
                      <Button size="sm" variant="secondary" className="max-sm:h-11" onClick={() => setPwMode(true)} disabled={busy !== null}>
                        <KeyRound className="w-3.5 h-3.5" /> Passwort setzen
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      className="max-sm:h-11"
                      disabled={busy !== null}
                      onClick={() =>
                        void act(
                          "reset",
                          async () => {
                            await platformRequest(`/api/platform/users/${selected.id}/reset-password`, { method: "POST" });
                            return `Link zum Zurücksetzen an ${selected.email} gesendet (1 Stunde gültig).`;
                          },
                          "Der Link konnte nicht gesendet werden.",
                        )
                      }
                    >
                      {busy === "reset" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5" />}
                      Link zum Zurücksetzen senden
                    </Button>
                    {(selected.invitePending || !selected.lastLoginAt) && (
                      <Button
                        size="sm"
                        variant="secondary"
                        className="max-sm:h-11"
                        disabled={busy !== null}
                        onClick={() =>
                          void act(
                            "reinvite",
                            async () => {
                              await platformRequest(`/api/platform/users/${selected.id}/resend-invite`, { method: "POST" });
                              return `Link zum Aktivieren an ${selected.email} gesendet (72 Stunden gültig).`;
                            },
                            "Der Link konnte nicht gesendet werden.",
                          )
                        }
                      >
                        {busy === "reinvite" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                        Link zum Aktivieren erneut senden
                      </Button>
                    )}
                  </div>
                )}
              </section>
            )}

            {/* Second step of the login: only the platform takes it off somebody else's account. */}
            {canManageSelected && platformWide && !isSelf && selected.twoFactor && (
              <section aria-labelledby={`${ids}-two-factor`} className="space-y-3" data-testid="two-factor-reset">
                <h3 id={`${ids}-two-factor`} className="font-medium text-[var(--color-on-surface)]">
                  Zwei-Faktor-Anmeldung
                </h3>
                {resetReason === null ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="max-sm:h-11"
                    disabled={busy !== null}
                    onClick={() => setResetReason("")}
                  >
                    Zurücksetzen
                  </Button>
                ) : (
                  <form onSubmit={resetTwoFactor} className="space-y-4">
                    <p className="leading-relaxed text-[var(--color-on-surface)]">
                      Für Personen, die Handy und Ersatzcodes verloren haben. Prüfen Sie vorher, dass die Bitte wirklich
                      von {personLabel(selected)} kommt. Zum Anmelden reicht danach das Passwort. Alle Browser, Geräte
                      der Staff App und verbundenen Anwendungen der Person werden abgemeldet.
                    </p>
                    <Input
                      label="Grund (steht im Änderungsprotokoll)"
                      value={resetReason}
                      onChange={(e) => setResetReason(e.target.value)}
                      maxLength={500}
                      autoFocus
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="max-sm:h-11"
                        disabled={busy !== null}
                        onClick={() => setResetReason(null)}
                      >
                        Abbrechen
                      </Button>
                      <Button type="submit" size="sm" variant="destructive" disabled={busy !== null} className="max-sm:h-11">
                        {busy === "two-factor" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        Zurücksetzen
                      </Button>
                    </div>
                  </form>
                )}
              </section>
            )}

            {/* Delete */}
            {canManageSelected && !isSelf && (
              <section aria-labelledby={`${ids}-delete`} className="space-y-2 border-t border-[var(--color-surface-container)] pt-5">
                <h3 id={`${ids}-delete`} className="font-medium text-[var(--color-on-surface)]">
                  Konto löschen
                </h3>
                {confirmDelete ? (
                  <div className="space-y-3">
                    <p className="leading-relaxed text-[var(--color-on-surface)]">
                      Das Konto von {personLabel(selected)} wird endgültig gelöscht, mit allen Zuordnungen zu
                      Restaurants und allen angemeldeten Geräten. Das lässt sich nicht rückgängig machen.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)} disabled={busy !== null} className="max-sm:h-11">
                        Abbrechen
                      </Button>
                      <Button size="sm" variant="destructive" onClick={removeUser} disabled={busy !== null} className="max-sm:h-11">
                        {busy === "delete" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                        Endgültig löschen
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button size="sm" variant="destructive" onClick={() => setConfirmDelete(true)} disabled={busy !== null} className="max-sm:h-11">
                    <Trash2 className="w-3.5 h-3.5" /> Konto löschen
                  </Button>
                )}
              </section>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
