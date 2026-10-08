"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SettingsShell } from "@/components/admin/settings-nav";
import { useAccess } from "@/components/access-provider";
import { API_KEY_PERMISSIONS, RESTAURANT_PERMISSIONS, isPermission, type Permission } from "@/lib/permissions/catalogue";
import { API_SCOPES_IN_USE, permissionLabel } from "@/lib/permissions/describe";
import { cn } from "@/lib/utils";
import { PermissionPicker, PermissionSummary } from "./permission-picker";
import { accessRequest, useAccessAction } from "./request";
import {
  CopyButton,
  FOCUS,
  Field,
  InlineError,
  InlinePanel,
  Muted,
  SectionTitle,
  Statement,
  TextAction,
  formatDay,
  relativeDay,
} from "./ui";

type ApiKey = {
  id: string;
  name: string;
  scopes: unknown;
  expiresAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  revokedAt: string | null;
};

type CreatedKey = { id: string; name: string; key: string };

/** Everything a key may carry, in catalogue order. */
const KEY_SCOPES = RESTAURANT_PERMISSIONS.filter((p) => API_KEY_PERMISSIONS.has(p)) as Permission[];
const IN_USE = KEY_SCOPES.filter((p) => API_SCOPES_IN_USE.includes(p));
const NOT_YET = KEY_SCOPES.filter((p) => !API_SCOPES_IN_USE.includes(p));

function scopesOf(key: ApiKey): Permission[] {
  return Array.isArray(key.scopes) ? key.scopes.filter(isPermission) : [];
}

function isExpired(key: ApiKey): boolean {
  return !!key.expiresAt && new Date(key.expiresAt).getTime() <= Date.now();
}

/** Tomorrow in the browser's time zone, as the earliest expiry date. */
function tomorrow(): string {
  const d = new Date(Date.now() + 24 * 3600 * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function ApiKeysPage() {
  const { can, overview } = useAccess();
  const mayManage = can("apikeys.manage");
  const restaurantName = overview.restaurant?.name ?? "dieses Restaurant";

  const [keys, setKeys] = useState<ApiKey[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreatedKey | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const createButton = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    try {
      setKeys(await accessRequest<ApiKey[]>("/api/admin/api-keys"));
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Die Schlüssel konnten nicht geladen werden.");
    }
  }, []);

  useEffect(() => {
    (async () => {
      await load();
    })();
  }, [load]);

  const { active, ended } = useMemo(() => {
    const sorted = [...(keys ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return {
      active: sorted.filter((k) => !k.revokedAt && !isExpired(k)),
      ended: sorted.filter((k) => k.revokedAt || isExpired(k)),
    };
  }, [keys]);

  return (
    <SettingsShell active="apikeys" subtitle="Zugänge für eigene Anwendungen">
      <div className="max-w-4xl">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
          <div className="min-w-0 max-w-xl">
            <SectionTitle>API-Schlüssel</SectionTitle>
            <Muted className="mt-1">
              Mit einem Schlüssel ruft eine eigene Anwendung, etwa Ihre Website oder ein
              Kassensystem, Daten von {restaurantName} ab. Jeder Schlüssel gilt nur für dieses
              Restaurant und nur für das, was Sie ihm erlauben. Aufbau und Endpunkte stehen in der{" "}
              <Link
                href="/api-referenz"
                className={cn("rounded-[2px] text-[var(--color-primary)] underline underline-offset-2", FOCUS)}
              >
                API-Referenz
              </Link>
              .
            </Muted>
          </div>
          {mayManage && !creating && !created && (
            <Button
              ref={createButton}
              className={FOCUS}
              disabled={!keys}
              onClick={() => {
                setMessage(null);
                setCreating(true);
              }}
            >
              Schlüssel erstellen
            </Button>
          )}
        </div>

        {message && (
          <Statement className="mt-6">
            <span role="status">{message}</span>
          </Statement>
        )}

        {created && (
          <NewKey
            created={created}
            onDone={() => {
              setCreated(null);
              window.setTimeout(() => createButton.current?.focus(), 0);
            }}
          />
        )}

        {creating && (
          <CreateKey
            onCancel={() => {
              setCreating(false);
              window.setTimeout(() => createButton.current?.focus(), 0);
            }}
            onCreated={async (key) => {
              setCreating(false);
              setCreated(key);
              await load();
            }}
          />
        )}

        {loadError && !keys && (
          <div className="mt-8">
            <InlineError message={loadError} />
            <Button variant="secondary" className={cn("mt-4", FOCUS)} onClick={() => void load()}>
              Erneut versuchen
            </Button>
          </div>
        )}

        {!keys && !loadError && (
          <div className="mt-10 flex items-center gap-3 text-sm text-[var(--color-on-surface-variant)]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Schlüssel werden geladen …
          </div>
        )}

        {keys && (
          <>
            {!mayManage && (
              <Muted className="mt-6">
                Sie können die Schlüssel ansehen. Erstellen und widerrufen kann, wer in diesem
                Restaurant API-Schlüssel verwalten darf.
              </Muted>
            )}
            {active.length === 0 ? (
              <Muted className="mt-8">
                {ended.length === 0
                  ? "Für dieses Restaurant gibt es noch keinen API-Schlüssel."
                  : "Zurzeit ist kein Schlüssel aktiv."}
              </Muted>
            ) : (
              <ul className="mt-8" aria-label="Aktive Schlüssel">
                {active.map((key) => (
                  <KeyRow
                    key={key.id}
                    apiKey={key}
                    mayManage={mayManage}
                    onRevoked={async () => {
                      setMessage(
                        `Der Schlüssel „${key.name}“ wurde widerrufen. Anfragen damit werden ab sofort abgelehnt.`,
                      );
                      await load();
                    }}
                  />
                ))}
              </ul>
            )}

            {ended.length > 0 && (
              <section aria-labelledby="ended-keys" className="mt-12">
                <h3 id="ended-keys" className="text-sm font-semibold text-[var(--color-on-surface)]">
                  Widerrufen oder abgelaufen
                </h3>
                <Muted className="mt-1">Diese Schlüssel funktionieren nicht mehr.</Muted>
                <ul className="mt-2">
                  {ended.map((key) => (
                    <KeyRow key={key.id} apiKey={key} mayManage={false} onRevoked={async () => undefined} />
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </SettingsShell>
  );
}

// ── One key ──────────────────────────────────────────────────────────

function KeyRow({
  apiKey,
  mayManage,
  onRevoked,
}: {
  apiKey: ApiKey;
  mayManage: boolean;
  onRevoked: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const action = useAccessAction();
  const revokeButton = useRef<HTMLButtonElement>(null);
  const scopes = scopesOf(apiKey);
  const expired = isExpired(apiKey);
  const ended = !!apiKey.revokedAt || expired;

  const facts = [
    `Erstellt am ${formatDay(apiKey.createdAt)}`,
    `zuletzt verwendet: ${relativeDay(apiKey.lastUsedAt)}`,
    apiKey.revokedAt
      ? `widerrufen am ${formatDay(apiKey.revokedAt)}`
      : apiKey.expiresAt
        ? `${expired ? "abgelaufen am" : "läuft ab am"} ${formatDay(apiKey.expiresAt)}`
        : "kein Ablaufdatum",
  ];

  return (
    <li className="border-t border-[var(--color-surface-container)] py-4 first:border-t-0">
      <p
        className={cn(
          "break-words text-sm font-semibold",
          ended ? "text-[var(--color-on-surface-variant)]" : "text-[var(--color-on-surface)]",
        )}
      >
        {apiKey.name}
      </p>
      <p className="mt-0.5 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
        {facts.join(" · ")}
      </p>
      {scopes.length === 0 ? (
        <p className="mt-1 text-sm text-[var(--color-on-surface-variant)]">Darf nichts abrufen.</p>
      ) : scopes.length <= 3 ? (
        <p className="mt-1 break-words text-sm leading-relaxed text-[var(--color-on-surface)]">
          Darf: {scopes.map((s) => permissionLabel(s).replace(/^API: /, "")).join("; ")}
        </p>
      ) : (
        <details className="group mt-1">
          <summary
            className={cn(
              "inline-flex cursor-pointer list-none items-center gap-1.5 rounded-[4px] px-1.5 py-1 -mx-1.5 text-sm font-medium text-[var(--color-primary)] hover:bg-[var(--color-surface-container-low)] [&::-webkit-details-marker]:hidden",
              FOCUS,
            )}
          >
            <span aria-hidden className="inline-block transition-transform group-open:rotate-90">
              ›
            </span>
            Darf {scopes.length} Dinge: anzeigen
          </summary>
          <div className="mt-3 pl-1 sm:pl-4">
            <PermissionSummary permissions={scopes} universe={KEY_SCOPES} />
          </div>
        </details>
      )}

      {mayManage && !ended && !confirming && (
        <div className="mt-2">
          <TextAction
            ref={revokeButton}
            destructive
            onClick={() => setConfirming(true)}
            aria-label={`Schlüssel ${apiKey.name} widerrufen`}
          >
            Widerrufen
          </TextAction>
        </div>
      )}

      {confirming && (
        <InlinePanel title={`Schlüssel „${apiKey.name}“ widerrufen?`} className="mt-3">
          <p className="max-w-2xl text-sm leading-relaxed text-[var(--color-on-surface)]">
            Anwendungen, die diesen Schlüssel verwenden, bekommen sofort keine Daten mehr. Das lässt
            sich nicht rückgängig machen; bei Bedarf erstellen Sie einen neuen Schlüssel.
          </p>
          <InlineError message={action.error} className="mt-3" />
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              variant="destructive"
              disabled={action.pending}
              className={FOCUS}
              onClick={async () => {
                const ok = await action.run(() =>
                  accessRequest(`/api/admin/api-keys/${apiKey.id}`, { method: "DELETE" }),
                );
                if (ok !== undefined) {
                  setConfirming(false);
                  await onRevoked();
                }
              }}
            >
              {action.pending ? "Wird widerrufen …" : "Schlüssel widerrufen"}
            </Button>
            <Button
              variant="ghost"
              disabled={action.pending}
              className={FOCUS}
              onClick={() => {
                setConfirming(false);
                window.setTimeout(() => revokeButton.current?.focus(), 0);
              }}
            >
              Abbrechen
            </Button>
          </div>
        </InlinePanel>
      )}
    </li>
  );
}

// ── The new key, shown once ──────────────────────────────────────────

function NewKey({ created, onDone }: { created: CreatedKey; onDone: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus();
  }, []);
  return (
    <div
      ref={box}
      tabIndex={-1}
      role="group"
      aria-label="Neuer API-Schlüssel"
      className="mt-6 rounded-lg bg-[var(--color-surface-container-low)] px-4 py-5 outline-none sm:px-6"
    >
      <h3 className="break-words text-sm font-semibold text-[var(--color-on-surface)]">
        Schlüssel „{created.name}“ erstellt
      </h3>
      <p className="mt-1 max-w-2xl text-sm leading-relaxed text-[var(--color-on-surface)]">
        Kopieren Sie den Schlüssel jetzt und bewahren Sie ihn sicher auf. Er wird nur dieses eine
        Mal angezeigt; Platzeo speichert ihn nicht im Klartext.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <code
          data-testid="api-key-plaintext"
          className="min-w-0 max-w-full select-all break-all rounded-[6px] bg-[var(--color-surface-container-lowest)] px-3 py-2 font-mono text-sm text-[var(--color-on-surface)]"
        >
          {created.key}
        </code>
        <CopyButton value={created.key} label="Schlüssel kopieren" />
      </div>
      <p className="mt-4 max-w-2xl text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
        Die Anwendung sendet ihn bei jeder Anfrage im Header <code className="font-mono">X-API-Key</code>.
      </p>
      <div className="mt-4">
        <Button variant="secondary" onClick={onDone} className={FOCUS}>
          Ich habe den Schlüssel gespeichert
        </Button>
      </div>
    </div>
  );
}

// ── Create ───────────────────────────────────────────────────────────

const NOT_HELD = "Sie haben diese Berechtigung selbst nicht und können sie deshalb keinem Schlüssel geben.";

function CreateKey({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: (key: CreatedKey) => Promise<void>;
}) {
  const { can } = useAccess();
  const reasonFor = useCallback((p: Permission) => (can(p) ? null : NOT_HELD), [can]);
  const [name, setName] = useState("");
  const [expires, setExpires] = useState("");
  const [selected, setSelected] = useState<Set<Permission>>(() => new Set(IN_USE.filter((p) => can(p))));
  const [errors, setErrors] = useState<{ name?: string; scopes?: string; expires?: string }>({});
  const action = useAccessAction();
  const min = useMemo(() => tomorrow(), []);
  const more = NOT_YET.filter((p) => selected.has(p)).length;

  return (
    <InlinePanel title="Schlüssel erstellen" className="mt-6">
      <form
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const next: typeof errors = {};
          if (!name.trim()) next.name = "Bitte geben Sie dem Schlüssel einen Namen.";
          if (selected.size === 0) next.scopes = "Bitte wählen Sie mindestens einen Bereich aus.";
          let expiresAt: string | null = null;
          if (expires) {
            // Valid until the end of the chosen day.
            const end = new Date(`${expires}T23:59:59`);
            if (Number.isNaN(end.getTime()) || end.getTime() <= Date.now()) {
              next.expires = "Das Ablaufdatum muss in der Zukunft liegen.";
            } else {
              expiresAt = end.toISOString();
            }
          }
          setErrors(next);
          if (Object.keys(next).length > 0) return;
          const result = await action.run(() =>
            accessRequest<CreatedKey>("/api/admin/api-keys", {
              json: { name: name.trim(), scopes: [...selected], expiresAt },
            }),
          );
          if (result) await onCreated({ id: result.id, name: result.name, key: result.key });
        }}
      >
        <div className="grid max-w-2xl grid-cols-1 gap-5 sm:grid-cols-2">
          <Field
            label="Name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (errors.name) setErrors((prev) => ({ ...prev, name: undefined }));
            }}
            error={errors.name}
            maxLength={100}
            hint="Wofür der Schlüssel gedacht ist, zum Beispiel „Website“."
            autoComplete="off"
          />
          <Field
            label="Ablaufdatum (optional)"
            type="date"
            min={min}
            value={expires}
            onChange={(e) => {
              setExpires(e.target.value);
              if (errors.expires) setErrors((prev) => ({ ...prev, expires: undefined }));
            }}
            error={errors.expires}
            hint="Ohne Datum gilt der Schlüssel, bis Sie ihn widerrufen."
          />
        </div>

        <div className="mt-8 max-w-2xl">
          <h4 className="text-sm font-semibold text-[var(--color-on-surface)]">Was darf der Schlüssel?</h4>
          <Muted className="mt-1">
            Die öffentliche API liefert heute das Restaurantprofil mit Öffnungszeiten und die freien
            Zeiten. Geben Sie einem Schlüssel nur, was die Anwendung braucht.
          </Muted>
          <div className="mt-4">
            <PermissionPicker
              universe={IN_USE}
              selected={selected}
              onChange={setSelected}
              reasonFor={reasonFor}
              disabled={action.pending}
            />
          </div>
          <details className="group mt-4">
            <summary
              className={cn(
                "inline-flex cursor-pointer list-none items-center gap-1.5 rounded-[4px] px-1.5 py-1 -mx-1.5 text-sm font-medium text-[var(--color-primary)] hover:bg-[var(--color-surface-container-low)] [&::-webkit-details-marker]:hidden",
                FOCUS,
              )}
            >
              <span aria-hidden className="inline-block transition-transform group-open:rotate-90">
                ›
              </span>
              Weitere Bereiche{more > 0 ? ` (${more} ausgewählt)` : ""}
            </summary>
            <Muted className="mt-2">
              Für diese Bereiche gibt es in der öffentlichen API noch keine Endpunkte. Ein Schlüssel
              kann sie schon tragen und nutzt sie, sobald es die Endpunkte gibt.
            </Muted>
            <div className="mt-4">
              <PermissionPicker
                universe={NOT_YET}
                selected={selected}
                onChange={setSelected}
                reasonFor={reasonFor}
                disabled={action.pending}
              />
            </div>
          </details>
        </div>

        <InlineError message={errors.scopes ?? action.error} className="mt-4" />
        <div className="mt-5 flex flex-wrap gap-2">
          <Button type="submit" disabled={action.pending} className={FOCUS}>
            {action.pending ? "Wird erstellt …" : "Schlüssel erstellen"}
          </Button>
          <Button type="button" variant="ghost" disabled={action.pending} onClick={onCancel} className={FOCUS}>
            Abbrechen
          </Button>
        </div>
      </form>
    </InlinePanel>
  );
}
