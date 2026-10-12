"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SettingsShell } from "@/components/admin/settings-nav";
import { useAccess } from "@/components/access-provider";
import type { Permission } from "@/lib/permissions/catalogue";
import { rolePermissions } from "@/lib/permissions/roles";
import { cn } from "@/lib/utils";
import { PermissionPicker, PermissionSummary } from "./permission-picker";
import { accessRequest, useAccessAction } from "./request";
import type { BuiltInRoleOption } from "./role-picker";
import type { TeamData } from "./team-page";
import { FOCUS, Field, InlineError, InlinePanel, Muted, SectionTitle, Statement, TextAction } from "./ui";

type CatalogueEntry = {
  key: Permission;
  label: string;
  group: string;
  access: "read" | "write";
  grantable: boolean;
};

type CustomRole = {
  id: string;
  name: string;
  description: string;
  permissions: Permission[];
  memberCount: number;
  assignable: boolean;
  editable: boolean;
};

type RolesData = {
  catalogue: CatalogueEntry[];
  builtIn: BuiltInRoleOption[];
  custom: CustomRole[];
};

type Editing =
  | { mode: "create"; template: string | null }
  | { mode: "edit"; role: CustomRole };

const NOT_GRANTABLE = "Sie haben diese Berechtigung selbst nicht und können sie deshalb nicht vergeben.";
const NAME_MAX = 100;
const DESCRIPTION_MAX = 500;

function peopleText(count: number): string {
  return count === 1 ? "1 Person" : `${count} Personen`;
}

export function RolesPage() {
  const { can, overview } = useAccess();
  const mayManage = can("roles.manage");
  const maySeeTeam = can("staff.read");
  const restaurantName = overview.restaurant?.name ?? "diesem Restaurant";

  const [data, setData] = useState<RolesData | null>(null);
  const [holders, setHolders] = useState<Record<string, string[]>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const [roles, team] = await Promise.all([
        accessRequest<RolesData>("/api/admin/roles"),
        // Names of the people who hold a custom role, where the caller may see the team.
        maySeeTeam ? accessRequest<TeamData>("/api/admin/team").catch(() => null) : null,
      ]);
      setData(roles);
      const map: Record<string, string[]> = {};
      for (const member of team?.members ?? []) {
        if (!member.customRole) continue;
        (map[member.customRole.id] ??= []).push(`${member.firstName} ${member.lastName}`.trim());
      }
      setHolders(map);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Die Rollen konnten nicht geladen werden.");
    }
  }, [maySeeTeam]);

  useEffect(() => {
    (async () => {
      await load();
    })();
  }, [load]);

  function done(text: string) {
    setEditing(null);
    setMessage(text);
    void load();
    top.current?.scrollIntoView({ block: "start" });
  }

  return (
    <SettingsShell active="roles" subtitle="Team, Rollen und Zugänge">
      <div className="max-w-4xl" ref={top}>
        {editing && data ? (
          <RoleEditor
            key={editing.mode === "edit" ? editing.role.id : `new-${editing.template ?? ""}`}
            editing={editing}
            data={data}
            holders={holders}
            onCancel={() => setEditing(null)}
            onSaved={done}
          />
        ) : (
          <>
            <SectionTitle>Rollen</SectionTitle>
            <Muted className="mt-1 max-w-2xl">
              Eine Rolle legt fest, was jemand in {restaurantName} sehen und tun darf. Wer welche
              Rolle hat, steht unter{" "}
              <Link
                href="/admin/settings/team"
                className={cn("rounded-[2px] text-[var(--color-primary)] underline underline-offset-2", FOCUS)}
              >
                Team
              </Link>
              .
            </Muted>

            {message && (
              <Statement className="mt-6">
                <span role="status">{message}</span>
              </Statement>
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
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Rollen werden geladen …
              </div>
            )}

            {data && (
              <>
                <section aria-labelledby="custom-roles" className="mt-10">
                  <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                    <div className="min-w-0 max-w-xl">
                      <h3 id="custom-roles" className="text-sm font-semibold text-[var(--color-on-surface)]">
                        Eigene Rollen
                      </h3>
                      <Muted className="mt-1">
                        {mayManage
                          ? "Für Aufgaben, zu denen keine der eingebauten Rollen passt. Eine eigene Rolle gilt nur in diesem Restaurant."
                          : "Eigene Rollen dieses Restaurants. Anlegen und ändern kann sie, wer hier Rollen verwalten darf, in der Regel die Inhaberin oder der Inhaber."}
                      </Muted>
                    </div>
                    {mayManage && (
                      <Button
                        className={FOCUS}
                        onClick={() => {
                          setMessage(null);
                          setEditing({ mode: "create", template: null });
                        }}
                      >
                        Eigene Rolle anlegen
                      </Button>
                    )}
                  </div>

                  {data.custom.length === 0 ? (
                    <Muted className="mt-4">Noch keine eigene Rolle angelegt.</Muted>
                  ) : (
                    <ul className="mt-4">
                      {data.custom.map((role) => (
                        <CustomRoleRow
                          key={role.id}
                          role={role}
                          holders={holders[role.id] ?? null}
                          mayManage={mayManage}
                          onEdit={() => {
                            setMessage(null);
                            setEditing({ mode: "edit", role });
                          }}
                          onChanged={(text) => {
                            setMessage(text);
                            void load();
                          }}
                        />
                      ))}
                    </ul>
                  )}
                </section>

                <section aria-labelledby="built-in-roles" className="mt-12">
                  <h3 id="built-in-roles" className="text-sm font-semibold text-[var(--color-on-surface)]">
                    Eingebaute Rollen
                  </h3>
                  <Muted className="mt-1 max-w-2xl">
                    Diese Rollen gibt es in jedem Restaurant. Sie lassen sich nicht ändern
                    {mayManage ? ", aber als Vorlage für eine eigene Rolle verwenden" : ""}.
                  </Muted>
                  <ul className="mt-4">
                    {data.builtIn.map((role) => (
                      <li
                        key={role.key}
                        className="border-t border-[var(--color-surface-container)] py-4 first:border-t-0"
                      >
                        <p className="text-sm font-semibold text-[var(--color-on-surface)]">{role.label}</p>
                        <p className="mt-0.5 max-w-2xl text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
                          {role.description}
                        </p>
                        <Disclosure summary={`Was darf die Rolle ${role.label}?`}>
                          <PermissionSummary permissions={role.permissions} />
                        </Disclosure>
                        {mayManage && (
                          <div className="mt-2">
                            <TextAction
                              onClick={() => {
                                setMessage(null);
                                setEditing({ mode: "create", template: role.key });
                              }}
                              aria-label={`${role.label} als Vorlage für eine eigene Rolle verwenden`}
                            >
                              Als Vorlage verwenden
                            </TextAction>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              </>
            )}
          </>
        )}
      </div>
    </SettingsShell>
  );
}

/** A native disclosure: works by keyboard and without script. */
function Disclosure({ summary, children }: { summary: string; children: React.ReactNode }) {
  return (
    <details className="group mt-2">
      <summary
        className={cn(
          "inline-flex cursor-pointer list-none items-center gap-1.5 rounded-[4px] px-1.5 py-1 pointer-coarse:min-h-11 -mx-1.5 text-sm font-medium text-[var(--color-primary)] hover:bg-[var(--color-surface-container-low)] [&::-webkit-details-marker]:hidden",
          FOCUS,
        )}
      >
        <span aria-hidden className="inline-block transition-transform group-open:rotate-90">
          ›
        </span>
        {summary}
      </summary>
      <div className="mt-3 pl-1 sm:pl-4">{children}</div>
    </details>
  );
}

// ── A custom role in the list ────────────────────────────────────────

function CustomRoleRow({
  role,
  holders,
  mayManage,
  onEdit,
  onChanged,
}: {
  role: CustomRole;
  /** Names of the members who have the role; null when the caller may not see the team. */
  holders: string[] | null;
  mayManage: boolean;
  onEdit: () => void;
  onChanged: (text: string) => void;
}) {
  const [open, setOpen] = useState<"copy" | "delete" | null>(null);
  const remove = useAccessAction();
  const copyButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const inUse = role.memberCount > 0;
  const names = holders && holders.length > 0 ? holders.join(", ") : null;

  function close(which: "copy" | "delete") {
    setOpen(null);
    window.setTimeout(() => (which === "copy" ? copyButton : deleteButton).current?.focus(), 0);
  }

  return (
    <li className="border-t border-[var(--color-surface-container)] py-4 first:border-t-0">
      <p className="break-words text-sm font-semibold text-[var(--color-on-surface)]">{role.name}</p>
      {role.description && (
        <p className="mt-0.5 max-w-2xl break-words text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
          {role.description}
        </p>
      )}
      <p className="mt-1 break-words text-sm text-[var(--color-on-surface-variant)]">
        {inUse ? `${peopleText(role.memberCount)}${names ? `: ${names}` : ""}` : "Niemandem zugewiesen"}
      </p>
      <Disclosure summary={`Was darf die Rolle ${role.name}?`}>
        <PermissionSummary permissions={role.permissions} />
      </Disclosure>

      {mayManage && !role.editable && (
        <p className="mt-2 max-w-2xl text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
          Diese Rolle enthält Rechte, die Sie selbst nicht haben. Sie können sie deshalb weder ändern
          noch löschen oder vergeben.
        </p>
      )}

      {mayManage && role.editable && !open && (
        <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1">
          <TextAction onClick={onEdit} aria-label={`Rolle ${role.name} bearbeiten`}>
            Bearbeiten
          </TextAction>
          <TextAction
            ref={copyButton}
            onClick={() => setOpen("copy")}
            aria-label={`Rolle ${role.name} in ein anderes Restaurant kopieren`}
          >
            In anderes Restaurant kopieren
          </TextAction>
          <TextAction
            ref={deleteButton}
            destructive
            onClick={() => setOpen("delete")}
            aria-label={`Rolle ${role.name} löschen`}
          >
            Löschen
          </TextAction>
        </div>
      )}

      {open === "copy" && (
        <CopyRole role={role} onCancel={() => close("copy")} onCopied={(text) => { setOpen(null); onChanged(text); }} />
      )}

      {open === "delete" && (
        <InlinePanel
          title={inUse ? `„${role.name}“ ist noch vergeben` : `Rolle „${role.name}“ löschen?`}
          className="mt-3"
        >
          {inUse ? (
            <>
              <p className="max-w-2xl text-sm leading-relaxed text-[var(--color-on-surface)]">
                {role.memberCount === 1 ? "Eine Person hat" : `${role.memberCount} Personen haben`} diese
                Rolle{names ? `: ${names}` : ""}. Geben Sie {role.memberCount === 1 ? "ihr" : "ihnen"}{" "}
                zuerst unter{" "}
                <Link
                  href="/admin/settings/team"
                  className={cn("rounded-[2px] text-[var(--color-primary)] underline underline-offset-2", FOCUS)}
                >
                  Team
                </Link>{" "}
                eine andere Rolle. Danach lässt sich diese löschen.
              </p>
              <div className="mt-4">
                <Button variant="ghost" onClick={() => close("delete")} className={FOCUS}>
                  Schließen
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="max-w-2xl text-sm leading-relaxed text-[var(--color-on-surface)]">
                Die Rolle wird endgültig gelöscht. Niemand hat sie zurzeit.
              </p>
              <InlineError message={remove.error} className="mt-3" />
              <div className="mt-4 flex flex-wrap gap-2">
                <Button
                  variant="destructive"
                  disabled={remove.pending}
                  className={FOCUS}
                  onClick={async () => {
                    const ok = await remove.run(() =>
                      accessRequest(`/api/admin/roles/${role.id}`, { method: "DELETE" }),
                    );
                    if (ok !== undefined) onChanged(`Die Rolle „${role.name}“ wurde gelöscht.`);
                  }}
                >
                  {remove.pending ? "Wird gelöscht …" : "Rolle löschen"}
                </Button>
                <Button variant="ghost" disabled={remove.pending} onClick={() => close("delete")} className={FOCUS}>
                  Abbrechen
                </Button>
              </div>
            </>
          )}
        </InlinePanel>
      )}
    </li>
  );
}

// ── Copy to another restaurant ───────────────────────────────────────

function CopyRole({
  role,
  onCancel,
  onCopied,
}: {
  role: CustomRole;
  onCancel: () => void;
  onCopied: (text: string) => void;
}) {
  const { overview } = useAccess();
  const group = useId();
  const targets = useMemo(
    () =>
      overview.restaurants
        .filter((r) => r.id !== overview.restaurant?.id)
        // A hint only: the server checks the target again. What a custom
        // role holds over there is not known here, so it stays selectable.
        .map((r) => ({
          ...r,
          possible: r.role === "custom" || rolePermissions(r.role).has("roles.manage"),
        })),
    [overview],
  );
  const firstPossible = targets.find((t) => t.possible)?.id ?? "";
  const [target, setTarget] = useState(firstPossible);
  const [name, setName] = useState(role.name);
  const action = useAccessAction();

  if (targets.length === 0) {
    return (
      <InlinePanel title={`„${role.name}“ kopieren`} className="mt-3">
        <p className="max-w-2xl text-sm leading-relaxed text-[var(--color-on-surface)]">
          Sie haben nur zu diesem einen Restaurant Zugang. Kopieren lässt sich eine Rolle in ein
          anderes Restaurant, in dem Sie ebenfalls Rollen verwalten dürfen.
        </p>
        <div className="mt-4">
          <Button variant="ghost" onClick={onCancel} className={FOCUS}>
            Schließen
          </Button>
        </div>
      </InlinePanel>
    );
  }

  return (
    <InlinePanel title={`„${role.name}“ in ein anderes Restaurant kopieren`} className="mt-3">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!target) return;
          const ok = await action.run(() =>
            accessRequest(`/api/admin/roles/${role.id}/copy`, {
              json: { restaurantId: target, name: name.trim() || role.name },
            }),
          );
          if (ok !== undefined) {
            const where = targets.find((t) => t.id === target)?.name ?? "das andere Restaurant";
            onCopied(
              `Die Rolle „${name.trim() || role.name}“ gibt es jetzt auch in ${where}. Dort ist sie noch niemandem zugewiesen.`,
            );
          }
        }}
      >
        <fieldset className="min-w-0">
          <legend className="text-sm font-medium text-[var(--color-on-surface)]">Ziel</legend>
          <div className="mt-2 max-h-72 overflow-y-auto pr-1">
            {targets.map((t) => {
              const id = `${group}-${t.id}`;
              return (
                <div key={t.id} className="flex items-start gap-3 py-2">
                  <input
                    id={id}
                    type="radio"
                    name={group}
                    checked={target === t.id}
                    disabled={!t.possible || action.pending}
                    onChange={() => setTarget(t.id)}
                    className={cn(
                      "mt-0.5 h-[18px] w-[18px] flex-shrink-0 cursor-pointer accent-[var(--color-primary)] disabled:cursor-default",
                      FOCUS,
                    )}
                  />
                  <label
                    htmlFor={id}
                    className={cn(
                      "min-w-0 break-words text-sm",
                      t.possible
                        ? "cursor-pointer text-[var(--color-on-surface)]"
                        : "text-[var(--color-on-surface-variant)]",
                    )}
                  >
                    {t.name}
                    {t.city ? `, ${t.city}` : ""}
                    <span className="block text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
                      {t.possible
                        ? `Ihre Rolle dort: ${t.roleLabel}`
                        : `Ihre Rolle dort (${t.roleLabel}) darf keine Rollen verwalten.`}
                    </span>
                  </label>
                </div>
              );
            })}
          </div>
        </fieldset>
        <Field
          className="mt-4 max-w-md"
          label="Name im Zielrestaurant"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={NAME_MAX}
          hint="Die Kopie ist danach unabhängig: Änderungen hier wirken dort nicht."
        />
        <InlineError message={action.error} className="mt-3" />
        <div className="mt-4 flex flex-wrap gap-2">
          <Button type="submit" disabled={action.pending || !target} className={FOCUS}>
            {action.pending ? "Wird kopiert …" : "Rolle kopieren"}
          </Button>
          <Button type="button" variant="ghost" disabled={action.pending} onClick={onCancel} className={FOCUS}>
            Abbrechen
          </Button>
        </div>
      </form>
    </InlinePanel>
  );
}

// ── Create and edit ──────────────────────────────────────────────────

function RoleEditor({
  editing,
  data,
  holders,
  onCancel,
  onSaved,
}: {
  editing: Editing;
  data: RolesData;
  holders: Record<string, string[]>;
  onCancel: () => void;
  onSaved: (text: string) => void;
}) {
  const universe = useMemo(() => data.catalogue.map((c) => c.key), [data]);
  const grantable = useMemo(
    () => new Set(data.catalogue.filter((c) => c.grantable).map((c) => c.key)),
    [data],
  );
  const reasonFor = useCallback(
    (p: Permission) => (grantable.has(p) ? null : NOT_GRANTABLE),
    [grantable],
  );

  const templatePermissions = useCallback(
    (key: string | null): Permission[] => {
      const role = data.builtIn.find((r) => r.key === key);
      return role ? role.permissions.filter((p) => grantable.has(p)) : [];
    },
    [data, grantable],
  );

  const existing = editing.mode === "edit" ? editing.role : null;
  const [template, setTemplate] = useState<string>(editing.mode === "create" ? (editing.template ?? "") : "");
  const [name, setName] = useState(existing?.name ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [selected, setSelected] = useState<Set<Permission>>(
    () => new Set(existing ? existing.permissions : templatePermissions(editing.mode === "create" ? editing.template : null)),
  );
  const [errors, setErrors] = useState<{ name?: string; permissions?: string }>({});
  const action = useAccessAction();
  const heading = useRef<HTMLHeadingElement>(null);
  const templateId = useId();

  useEffect(() => {
    heading.current?.focus();
  }, []);

  const templateRole = data.builtIn.find((r) => r.key === template) ?? null;
  const left = templateRole ? templateRole.permissions.filter((p) => !grantable.has(p)).length : 0;
  const count = selected.size;
  const members = existing ? existing.memberCount : 0;
  const memberNames = existing ? holders[existing.id] : undefined;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const next: typeof errors = {};
    const cleanName = name.trim();
    if (!cleanName) next.name = "Bitte geben Sie der Rolle einen Namen.";
    else if (
      data.custom.some(
        (r) => r.id !== existing?.id && r.name.trim().toLocaleLowerCase("de-DE") === cleanName.toLocaleLowerCase("de-DE"),
      )
    ) {
      next.name = "Eine Rolle mit diesem Namen gibt es in diesem Restaurant schon.";
    } else if (data.builtIn.some((r) => r.label.toLocaleLowerCase("de-DE") === cleanName.toLocaleLowerCase("de-DE"))) {
      next.name = "So heißt schon eine eingebaute Rolle. Bitte wählen Sie einen Namen, der sich unterscheidet.";
    }
    if (count === 0) next.permissions = "Bitte wählen Sie mindestens eine Berechtigung aus.";
    setErrors(next);
    if (next.name) {
      document.getElementById("role-name")?.focus();
      return;
    }
    if (next.permissions) return;

    const body = { name: cleanName, description: description.trim(), permissions: [...selected] };
    const ok = await action.run(() =>
      existing
        ? accessRequest(`/api/admin/roles/${existing.id}`, { method: "PATCH", json: body })
        : accessRequest("/api/admin/roles", { json: body }),
    );
    if (ok === undefined) return;
    onSaved(
      existing
        ? members > 0
          ? `Die Rolle „${cleanName}“ wurde geändert. Für ${peopleText(members)} gilt das ab dem nächsten Seitenaufruf.`
          : `Die Rolle „${cleanName}“ wurde geändert.`
        : `Die Rolle „${cleanName}“ wurde angelegt. Vergeben können Sie sie unter Team.`,
    );
  }

  return (
    <form onSubmit={save} noValidate>
      <TextAction onClick={onCancel}>‹ Zurück zu den Rollen</TextAction>
      <h2
        ref={heading}
        tabIndex={-1}
        className="mt-3 break-words font-display text-base font-semibold text-[var(--color-on-surface)] outline-none"
      >
        {existing ? `Rolle „${existing.name}“ bearbeiten` : "Eigene Rolle anlegen"}
      </h2>
      {existing && members > 0 && (
        <Statement tone="warning" className="mt-4 max-w-2xl">
          {peopleText(members)} {members === 1 ? "hat" : "haben"} diese Rolle
          {memberNames && memberNames.length > 0 ? ` (${memberNames.join(", ")})` : ""}. Was Sie hier
          ändern, gilt für {members === 1 ? "sie" : "alle"} ab dem nächsten Seitenaufruf, auch auf
          gekoppelten Geräten.
        </Statement>
      )}

      <div className="mt-6 grid max-w-2xl grid-cols-1 gap-5">
        <Field
          id="role-name"
          label="Name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (errors.name) setErrors((prev) => ({ ...prev, name: undefined }));
          }}
          error={errors.name}
          maxLength={NAME_MAX}
          hint="So erscheint die Rolle im Team, zum Beispiel „Schichtleitung“."
        />
        <Field
          label="Beschreibung (optional)"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={DESCRIPTION_MAX}
          hint="Ein Satz dazu, wofür die Rolle gedacht ist."
        />
        {!existing && (
          <div className="flex flex-col gap-1">
            <label htmlFor={templateId} className="text-sm font-medium text-[var(--color-on-surface)]">
              Ausgangspunkt
            </label>
            <select
              id={templateId}
              value={template}
              onChange={(e) => {
                setTemplate(e.target.value);
                setSelected(new Set(templatePermissions(e.target.value || null)));
                setErrors((prev) => ({ ...prev, permissions: undefined }));
              }}
              className="input-underline pointer-coarse:min-h-11 w-full cursor-pointer bg-transparent py-2 text-sm pointer-coarse:text-base text-[var(--color-on-surface)]"
            >
              <option value="">Leer beginnen</option>
              {data.builtIn.map((r) => (
                <option key={r.key} value={r.key}>
                  Wie {r.label}
                </option>
              ))}
            </select>
            <p className="text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
              {templateRole
                ? left > 0
                  ? `Übernommen wurde, was ${templateRole.label} darf, ohne ${left === 1 ? "eine Berechtigung" : `${left} Berechtigungen`}, die Sie selbst nicht haben. Passen Sie die Auswahl unten an.`
                  : `Übernommen wurde, was ${templateRole.label} darf. Passen Sie die Auswahl unten an.`
                : "Eine eingebaute Rolle als Vorlage setzt die Auswahl unten neu."}
            </p>
          </div>
        )}
      </div>

      <div className="mt-10">
        <h3 className="text-sm font-semibold text-[var(--color-on-surface)]">Was darf die Rolle?</h3>
        <Muted className="mt-1 max-w-2xl">
          Eingerückte Berechtigungen bauen auf der darüber auf: Wer etwas bearbeiten darf, muss es
          auch sehen können. Das Nötige wird deshalb automatisch mit ausgewählt.
        </Muted>
        <div className="mt-6 max-w-2xl">
          <PermissionPicker
            universe={universe}
            selected={selected}
            onChange={(next) => {
              setSelected(next);
              if (next.size > 0) setErrors((prev) => ({ ...prev, permissions: undefined }));
            }}
            reasonFor={reasonFor}
            disabled={action.pending}
          />
        </div>
      </div>

      <div className="sticky bottom-0 -mx-4 mt-8 border-t border-[var(--color-surface-container)] bg-[var(--color-surface)] px-4 py-4 sm:-mx-8 sm:px-8">
        <InlineError message={errors.permissions ?? action.error} className="mb-3" />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button type="submit" disabled={action.pending} className={FOCUS}>
            {action.pending ? "Wird gespeichert …" : existing ? "Änderungen speichern" : "Rolle anlegen"}
          </Button>
          <Button type="button" variant="ghost" disabled={action.pending} onClick={onCancel} className={FOCUS}>
            Abbrechen
          </Button>
          <span className="text-sm text-[var(--color-on-surface-variant)]">
            {count === 1 ? "1 Berechtigung ausgewählt" : `${count} Berechtigungen ausgewählt`}
          </span>
        </div>
      </div>
    </form>
  );
}
