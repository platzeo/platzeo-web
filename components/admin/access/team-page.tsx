"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SettingsShell } from "@/components/admin/settings-nav";
import { useAccess } from "@/components/access-provider";
import { cn } from "@/lib/utils";
import { accessRequest, useAccessAction } from "./request";
import {
  RolePicker,
  roleBody,
  roleValueOf,
  type BuiltInRoleOption,
  type CustomRoleOption,
  type RoleValue,
} from "./role-picker";
import { FOCUS, Field, InlineError, InlinePanel, Muted, SectionTitle, Statement, TextAction } from "./ui";

export type TeamMember = {
  userId: string;
  firstName: string;
  lastName: string;
  email: string;
  role: string;
  roleLabel: string;
  customRole: { id: string; name: string } | null;
  pendingInvite: boolean;
  /** The invitation was never accepted and its link no longer works. */
  inviteExpired?: boolean;
  deviceCount: number;
  isSelf: boolean;
  manageable: boolean;
};

export type TeamData = {
  members: TeamMember[];
  roles: BuiltInRoleOption[];
  customRoles: CustomRoleOption[];
};

const OWNER = "restaurant_owner";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function fullName(m: Pick<TeamMember, "firstName" | "lastName">): string {
  return `${m.firstName} ${m.lastName}`.trim();
}

function devicesText(count: number): string {
  if (count === 0) return "kein Gerät";
  return count === 1 ? "1 Gerät" : `${count} Geräte`;
}

type Open = { userId: string; what: "role" | "remove" } | { userId: null; what: "invite" } | null;

export function TeamPage() {
  const { can, overview } = useAccess();
  const mayManage = can("staff.manage");
  const restaurantName = overview.restaurant?.name ?? "diesem Restaurant";

  const [data, setData] = useState<TeamData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [message, setMessage] = useState<{ tone: "neutral" | "warning"; text: string } | null>(null);
  const inviteButton = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    try {
      setData(await accessRequest<TeamData>("/api/admin/team"));
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Das Team konnte nicht geladen werden.");
    }
  }, []);

  useEffect(() => {
    (async () => {
      await load();
    })();
  }, [load]);

  const owners = useMemo(
    () => (data?.members ?? []).filter((m) => m.role === OWNER && !m.customRole),
    [data],
  );

  function closePanel() {
    setOpen(null);
  }

  return (
    <SettingsShell active="team" subtitle="Team, Rollen und Zugänge">
      <div className="max-w-4xl">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
          <div className="min-w-0 max-w-xl">
            <SectionTitle>Team</SectionTitle>
            <Muted className="mt-1">
              Wer in {restaurantName} arbeitet und mit welcher Rolle. Die Rolle gilt nur für dieses
              Restaurant. Was eine Rolle darf, steht unter{" "}
              <Link
                href="/admin/settings/roles"
                className={cn("rounded-[2px] text-[var(--color-primary)] underline underline-offset-2", FOCUS)}
              >
                Rollen
              </Link>
              .
            </Muted>
          </div>
          {mayManage && open?.what !== "invite" && (
            <Button
              ref={inviteButton}
              onClick={() => {
                setMessage(null);
                setOpen({ userId: null, what: "invite" });
              }}
              disabled={!data}
              className={FOCUS}
            >
              Person einladen
            </Button>
          )}
        </div>

        {message && (
          <Statement tone={message.tone} className="mt-6">
            <span role="status">{message.text}</span>
          </Statement>
        )}

        {open?.what === "invite" && data && (
          <InviteForm
            data={data}
            restaurantName={restaurantName}
            onCancel={() => {
              closePanel();
              window.setTimeout(() => inviteButton.current?.focus(), 0);
            }}
            onDone={async (result) => {
              closePanel();
              setMessage(result);
              await load();
            }}
          />
        )}

        {loadError && !data && (
          <div className="mt-8">
            <InlineError message={loadError} />
            <Button variant="secondary" className={cn("mt-4", FOCUS)} onClick={() => void load()}>
              Erneut versuchen
            </Button>
          </div>
        )}

        {!data && !loadError && (
          <div className="mt-10 flex items-center gap-3 text-sm text-[var(--color-on-surface-variant)]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Team wird geladen …
          </div>
        )}

        {data && (
          <>
            {!mayManage && (
              <Muted className="mt-6">
                Sie können das Team ansehen. Einladen, Rollen ändern und entfernen kann, wer in
                diesem Restaurant das Team verwalten darf.
              </Muted>
            )}
            {data.members.length === 0 && (
              <Muted className="mt-8">
                In diesem Restaurant ist noch niemand im Team.
                {mayManage ? " Laden Sie die erste Person ein." : ""}
              </Muted>
            )}
            <ul className="mt-8" aria-label="Teammitglieder">
              {data.members.map((member) => (
                <MemberRow
                  key={member.userId}
                  member={member}
                  data={data}
                  mayManage={mayManage}
                  lastOwner={owners.length === 1 && owners[0].userId === member.userId}
                  showDevicesLink={can("devices.read")}
                  restaurantName={restaurantName}
                  open={open?.userId === member.userId ? open.what : null}
                  onOpen={(what) => {
                    setMessage(null);
                    setOpen(what ? { userId: member.userId, what } : null);
                  }}
                  onDone={async (text) => {
                    closePanel();
                    setMessage({ tone: "neutral", text });
                    await load();
                  }}
                  onMessage={(text, tone = "neutral") => setMessage({ tone, text })}
                />
              ))}
            </ul>
          </>
        )}
      </div>
    </SettingsShell>
  );
}

// ── One member ───────────────────────────────────────────────────────

function MemberRow({
  member,
  data,
  mayManage,
  lastOwner,
  showDevicesLink,
  restaurantName,
  open,
  onOpen,
  onDone,
  onMessage,
}: {
  member: TeamMember;
  data: TeamData;
  mayManage: boolean;
  lastOwner: boolean;
  showDevicesLink: boolean;
  restaurantName: string;
  open: "role" | "remove" | null;
  onOpen: (what: "role" | "remove" | null) => void;
  onDone: (text: string) => Promise<void>;
  onMessage: (text: string, tone?: "neutral" | "warning") => void;
}) {
  const name = fullName(member);
  const resend = useAccessAction();
  const roleButton = useRef<HTMLButtonElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);

  // Why this row has no buttons, said before the server would refuse.
  let fixed: string | null = null;
  if (mayManage) {
    if (member.isSelf) {
      fixed =
        "Das sind Sie. Ihre eigene Rolle ändert eine andere Person, die das Team verwalten darf.";
    } else if (!member.manageable) {
      fixed = "Hat in diesem Restaurant mehr Rechte als Sie. Sie können diesen Zugang nicht ändern.";
    } else if (lastOwner) {
      fixed =
        "Einzige Person mit der Rolle Inhaber. Sie kann erst entfernt oder herabgestuft werden, wenn eine weitere Person Inhaber ist.";
    }
  }
  const actions = mayManage && !fixed;

  function close(which: "role" | "remove") {
    onOpen(null);
    window.setTimeout(() => (which === "role" ? roleButton : removeButton).current?.focus(), 0);
  }

  return (
    <li className="border-t border-[var(--color-surface-container)] py-4 first:border-t-0">
      <div className="grid grid-cols-1 gap-x-6 gap-y-2 md:grid-cols-[minmax(0,5fr)_minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0">
          <p className="break-words text-sm font-semibold text-[var(--color-on-surface)]">
            {name}
            {member.isSelf && (
              <span className="font-normal text-[var(--color-on-surface-variant)]"> (Sie)</span>
            )}
          </p>
          <p className="break-all text-sm text-[var(--color-on-surface-variant)]">{member.email}</p>
          {member.pendingInvite && !member.inviteExpired && (
            <p className="mt-1 text-sm text-[var(--color-status-pending)]">
              Einladung offen: Die Person hat noch kein Passwort festgelegt.
            </p>
          )}
          {member.inviteExpired && (
            <p className="mt-1 text-sm text-[var(--color-error)]">
              Einladung abgelaufen: Der Link aus der E-Mail gilt nicht mehr. Bitte senden Sie die
              Einladung erneut.
            </p>
          )}
        </div>
        <div className="min-w-0">
          <p className="break-words text-sm text-[var(--color-on-surface)]">
            <span className="md:sr-only">Rolle: </span>
            {member.roleLabel}
          </p>
          {member.customRole && (
            <p className="text-xs text-[var(--color-on-surface-variant)]">Eigene Rolle</p>
          )}
        </div>
        <div className="min-w-0 text-sm text-[var(--color-on-surface-variant)]">
          {member.deviceCount > 0 && showDevicesLink ? (
            <Link
              href="/admin/staff-app"
              className={cn("rounded-[2px] text-[var(--color-primary)] underline underline-offset-2", FOCUS)}
            >
              {devicesText(member.deviceCount)}
            </Link>
          ) : (
            devicesText(member.deviceCount)
          )}
        </div>
      </div>

      {fixed && <p className="mt-2 max-w-2xl text-xs leading-relaxed text-[var(--color-on-surface-variant)]">{fixed}</p>}

      {actions && !open && (
        <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1">
          <TextAction ref={roleButton} onClick={() => onOpen("role")} aria-label={`Rolle von ${name} ändern`}>
            Rolle ändern
          </TextAction>
          {member.pendingInvite && (
            <TextAction
              disabled={resend.pending}
              aria-label={`Einladung an ${name} erneut senden`}
              onClick={async () => {
                const ok = await resend.run(() =>
                  accessRequest(`/api/admin/team/${member.userId}/resend-invite`, { method: "POST" }),
                );
                if (ok !== undefined) {
                  onMessage(`Die Einladung wurde erneut an ${member.email} gesendet.`);
                }
              }}
            >
              {resend.pending ? "Wird gesendet …" : "Einladung erneut senden"}
            </TextAction>
          )}
          <TextAction
            ref={removeButton}
            destructive
            onClick={() => onOpen("remove")}
            aria-label={`${name} aus dem Team entfernen`}
          >
            Entfernen
          </TextAction>
        </div>
      )}
      <InlineError message={resend.error} className="mt-2" />

      {open === "role" && actions && (
        <ChangeRole member={member} data={data} onCancel={() => close("role")} onDone={onDone} />
      )}
      {open === "remove" && actions && (
        <RemoveMember
          member={member}
          restaurantName={restaurantName}
          onCancel={() => close("remove")}
          onDone={onDone}
        />
      )}
    </li>
  );
}

function ChangeRole({
  member,
  data,
  onCancel,
  onDone,
}: {
  member: TeamMember;
  data: TeamData;
  onCancel: () => void;
  onDone: (text: string) => Promise<void>;
}) {
  const current = roleValueOf(member);
  const [value, setValue] = useState<RoleValue>(current);
  const action = useAccessAction();
  const name = fullName(member);

  function labelOf(v: RoleValue): string {
    if (v.startsWith("custom:")) {
      return data.customRoles.find((r) => `custom:${r.id}` === v)?.name ?? "";
    }
    return data.roles.find((r) => `builtin:${r.key}` === v)?.label ?? "";
  }

  return (
    <InlinePanel title={`Rolle von ${name} ändern`} className="mt-3">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (value === current) return;
          const ok = await action.run(() =>
            accessRequest(`/api/admin/team/${member.userId}`, { method: "PATCH", json: roleBody(value) }),
          );
          if (ok !== undefined) {
            await onDone(`${name} hat jetzt die Rolle ${labelOf(value)}. Die Änderung gilt ab dem nächsten Seitenaufruf.`);
          }
        }}
      >
        <RolePicker
          legend="Neue Rolle"
          roles={data.roles}
          customRoles={data.customRoles}
          value={value}
          onChange={setValue}
          disabled={action.pending}
        />
        {member.deviceCount > 0 && (
          <Muted className="mt-3 text-xs">
            Die gekoppelten Geräte dieser Person ({devicesText(member.deviceCount)}) arbeiten ab der
            nächsten Anfrage mit der neuen Rolle.
          </Muted>
        )}
        <InlineError message={action.error} className="mt-3" />
        <div className="mt-4 flex flex-wrap gap-2">
          <Button type="submit" disabled={action.pending || value === current} className={FOCUS}>
            {action.pending ? "Wird gespeichert …" : "Rolle speichern"}
          </Button>
          <Button type="button" variant="ghost" disabled={action.pending} onClick={onCancel} className={FOCUS}>
            Abbrechen
          </Button>
        </div>
      </form>
    </InlinePanel>
  );
}

function RemoveMember({
  member,
  restaurantName,
  onCancel,
  onDone,
}: {
  member: TeamMember;
  restaurantName: string;
  onCancel: () => void;
  onDone: (text: string) => Promise<void>;
}) {
  const action = useAccessAction();
  const name = fullName(member);
  return (
    <InlinePanel title={`${name} aus dem Team entfernen?`} className="mt-3">
      <div className="max-w-2xl space-y-2 text-sm leading-relaxed text-[var(--color-on-surface)]">
        <p>
          {name} kann {restaurantName} danach nicht mehr öffnen, weder im Browser noch in der Staff App.
        </p>
        <p>
          {member.deviceCount > 0
            ? `${member.deviceCount === 1 ? "Das eine Gerät" : `Die ${member.deviceCount} Geräte`}, die für diese Person gekoppelt ${member.deviceCount === 1 ? "ist, wird" : "sind, werden"} sofort abgemeldet und aus der Geräteliste entfernt.`
            : "Für diese Person ist kein Gerät gekoppelt. Wäre eines gekoppelt, würde es sofort abgemeldet."}
        </p>
        <p className="text-[var(--color-on-surface-variant)]">
          Das Platzeo-Konto selbst bleibt bestehen, ebenso der Zugang zu anderen Restaurants.
        </p>
      </div>
      <InlineError message={action.error} className="mt-3" />
      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          variant="destructive"
          disabled={action.pending}
          className={FOCUS}
          onClick={async () => {
            const ok = await action.run(() =>
              accessRequest(`/api/admin/team/${member.userId}`, { method: "DELETE" }),
            );
            if (ok !== undefined) {
              await onDone(
                member.deviceCount > 0
                  ? `${name} gehört nicht mehr zum Team. Die gekoppelten Geräte wurden abgemeldet.`
                  : `${name} gehört nicht mehr zum Team.`,
              );
            }
          }}
        >
          {action.pending ? "Wird entfernt …" : "Aus dem Team entfernen"}
        </Button>
        <Button variant="ghost" disabled={action.pending} onClick={onCancel} className={FOCUS}>
          Abbrechen
        </Button>
      </div>
    </InlinePanel>
  );
}

// ── Invite ───────────────────────────────────────────────────────────

type InviteResult = { userId: string; email: string; created: boolean; emailSent: boolean };

function InviteForm({
  data,
  restaurantName,
  onCancel,
  onDone,
}: {
  data: TeamData;
  restaurantName: string;
  onCancel: () => void;
  onDone: (message: { tone: "neutral" | "warning"; text: string }) => Promise<void>;
}) {
  const firstAssignable =
    data.roles.find((r) => r.key === "host" && r.assignable) ??
    [...data.roles].reverse().find((r) => r.assignable);
  const [form, setForm] = useState({ firstName: "", lastName: "", email: "" });
  const [role, setRole] = useState<RoleValue>(firstAssignable ? `builtin:${firstAssignable.key}` : "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const action = useAccessAction();
  const nothingAssignable = !firstAssignable && !data.customRoles.some((r) => r.assignable);

  /** A field that is being corrected no longer shows its old error. */
  function change(field: "firstName" | "lastName" | "email", value: string) {
    setForm((f) => ({ ...f, [field]: value }));
    if (errors[field]) setErrors((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => key !== field)));
  }

  function validate(): boolean {
    const next: Record<string, string> = {};
    if (!form.firstName.trim()) next.firstName = "Bitte geben Sie den Vornamen an.";
    if (!form.lastName.trim()) next.lastName = "Bitte geben Sie den Nachnamen an.";
    if (!form.email.trim()) next.email = "Bitte geben Sie die E-Mail-Adresse an.";
    else if (!EMAIL_RE.test(form.email.trim())) next.email = "Diese E-Mail-Adresse ist nicht vollständig.";
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  return (
    <InlinePanel title="Person einladen" className="mt-6">
      <form
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (!validate() || !role) return;
          const email = form.email.trim().toLowerCase();
          const result = await action.run(() =>
            accessRequest<InviteResult>("/api/admin/team", {
              json: {
                firstName: form.firstName.trim(),
                lastName: form.lastName.trim(),
                email,
                ...roleBody(role),
              },
            }),
          );
          if (!result) return;
          if (!result.created) {
            await onDone({
              tone: "neutral",
              text: `${email} hat bereits ein Platzeo-Konto und gehört jetzt zum Team von ${restaurantName}. Es wurde keine Einladung gesendet; die Person meldet sich mit ihrem bisherigen Passwort an.`,
            });
          } else if (result.emailSent) {
            await onDone({
              tone: "neutral",
              text: `Die Einladung wurde an ${email} gesendet. Über den Link in der E-Mail legt die Person ihr Passwort fest.`,
            });
          } else {
            await onDone({
              tone: "warning",
              text: `Das Konto für ${email} wurde angelegt, aber die Einladung konnte nicht gesendet werden. Bitte senden Sie sie in der Liste erneut.`,
            });
          }
        }}
      >
        <div className="grid max-w-2xl grid-cols-1 gap-5 sm:grid-cols-2">
          <Field
            label="Vorname"
            value={form.firstName}
            onChange={(e) => change("firstName", e.target.value)}
            error={errors.firstName}
            autoComplete="off"
            maxLength={100}
          />
          <Field
            label="Nachname"
            value={form.lastName}
            onChange={(e) => change("lastName", e.target.value)}
            error={errors.lastName}
            autoComplete="off"
            maxLength={100}
          />
          <Field
            className="sm:col-span-2"
            label="E-Mail-Adresse"
            type="email"
            value={form.email}
            onChange={(e) => change("email", e.target.value)}
            error={errors.email}
            hint="An diese Adresse geht der Link, mit dem die Person ihr Passwort festlegt."
            autoComplete="off"
            maxLength={254}
          />
        </div>
        <div className="mt-6 max-w-2xl">
          {nothingAssignable ? (
            <Muted>Mit Ihrer Rolle können Sie keine der vorhandenen Rollen vergeben.</Muted>
          ) : (
            <RolePicker
              legend="Rolle in diesem Restaurant"
              roles={data.roles}
              customRoles={data.customRoles}
              value={role}
              onChange={setRole}
              disabled={action.pending}
            />
          )}
        </div>
        <InlineError message={action.error} className="mt-4" />
        <div className="mt-5 flex flex-wrap gap-2">
          <Button type="submit" disabled={action.pending || nothingAssignable || !role} className={FOCUS}>
            {action.pending ? "Wird gesendet …" : "Einladung senden"}
          </Button>
          <Button type="button" variant="ghost" disabled={action.pending} onClick={onCancel} className={FOCUS}>
            Abbrechen
          </Button>
        </div>
      </form>
    </InlinePanel>
  );
}
