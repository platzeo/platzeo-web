"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SettingsShell } from "@/components/admin/settings-nav";
import { useAccess } from "@/components/access-provider";
import { cn } from "@/lib/utils";
import { AssistantInstructions } from "@/components/organisation/assistant-connect";
import { accessRequest, useAccessAction } from "./request";
import { BackToConnections, FOCUS, InlineError, InlinePanel, Muted, SectionTitle, Statement, TextAction, formatDay, relativeDay } from "./ui";

type ConnectedApplication = {
  id: string;
  clientId: string;
  name: string;
  host: string | null;
  /** Host and folder of the install: two installs of one host differ here. */
  site?: string | null;
  assistant?: boolean;
  scopes: string[];
  connectedAt: string;
  connectedBy: string;
  lastUsedAt: string | null;
  endsIfUnusedAt: string;
};

type Listing = { applications: ConnectedApplication[]; idleDays: number; mcpUrl?: string };

/** "platzeo WordPress Plugin auf www.example.de" */
function title(app: ConnectedApplication): string {
  const site = app.site ?? app.host;
  return site ? `${app.name} auf ${site}` : app.name;
}

/**
 * /admin/settings/connected-apps: websites and applications a person of this
 * restaurant connected through "Mit Platzeo verbinden" (OAuth), with the way
 * to end a connection from Platzeo's side.
 */
export function ConnectedAppsPage() {
  const { overview } = useAccess();
  const restaurantName = overview.restaurant?.name ?? "dieses Restaurant";

  const [listing, setListing] = useState<Listing | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setListing(await accessRequest<Listing>("/api/admin/connected-apps"));
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Die Verbindungen konnten nicht geladen werden.");
    }
  }, []);

  useEffect(() => {
    (async () => {
      await load();
    })();
  }, [load]);

  const applications = listing?.applications ?? [];

  return (
    <SettingsShell active="connections" subtitle="Websites und Anwendungen mit Zugriff">
      <div className="max-w-4xl">
        <BackToConnections />
        <div className="min-w-0 max-w-xl">
          <SectionTitle>Verbundene Anwendungen</SectionTitle>
          <Muted className="mt-1">
            Hier stehen die Websites und Anwendungen, die jemand aus Ihrem Team mit {restaurantName}{" "}
            verbunden hat, zum Beispiel das WordPress-Plugin. Eine Verbindung endet, wenn Sie sie hier
            trennen, wenn die Person, die sie hergestellt hat, das Team verlässt oder ihr Passwort
            ändert, und nach zwölf Monaten ohne Nutzung. Zugänge mit festem Schlüssel finden Sie
            unter{" "}
            <Link
              href="/admin/settings/api-keys"
              className={cn("rounded-[2px] text-[var(--color-primary)] underline underline-offset-2", FOCUS)}
            >
              API-Schlüssel
            </Link>
            .
          </Muted>
        </div>

        {message && (
          <Statement className="mt-6">
            <span role="status">{message}</span>
          </Statement>
        )}

        {loadError && !listing && (
          <div className="mt-8">
            <InlineError message={loadError} />
            <Button variant="secondary" className={cn("mt-4", FOCUS)} onClick={() => void load()}>
              Erneut versuchen
            </Button>
          </div>
        )}

        {!listing && !loadError && (
          <div className="mt-10 flex items-center gap-3 text-sm text-[var(--color-on-surface-variant)]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Verbindungen werden geladen …
          </div>
        )}

        {listing &&
          (applications.length === 0 ? (
            <Muted className="mt-8">
              Mit {restaurantName} ist zurzeit keine Anwendung verbunden. Eine Verbindung entsteht, wenn
              Sie zum Beispiel im WordPress-Plugin „Mit Platzeo verbinden“ wählen und den Zugriff
              erlauben.
            </Muted>
          ) : (
            <ul className="mt-8" aria-label="Verbundene Anwendungen">
              {applications.map((app) => (
                <ApplicationRow
                  key={app.id}
                  app={app}
                  onDisconnected={async () => {
                    setMessage(
                      `Die Verbindung zu „${title(app)}“ wurde getrennt. Anfragen der Anwendung werden ab sofort abgelehnt.`,
                    );
                    await load();
                  }}
                />
              ))}
            </ul>
          ))}

        {listing?.mcpUrl && (
          <section aria-labelledby="assistant-heading" className="mt-12 max-w-xl" data-testid="assistant-section">
            <SectionTitle id="assistant-heading">KI-Assistent verbinden</SectionTitle>
            <Muted className="mt-1">
              Mit Claude, ChatGPT oder einem anderen Assistenten, der MCP unterstützt, können Sie {restaurantName}{" "}
              im Gespräch einrichten und Reservierungen ansehen, eintragen und ändern. Der Assistent arbeitet mit
              Ihren Rechten und steht danach oben in der Liste, wo Sie ihn wieder trennen können.
            </Muted>
            <AssistantInstructions mcpUrl={listing.mcpUrl} className="mt-4" />
          </section>
        )}
      </div>
    </SettingsShell>
  );
}

function ApplicationRow({
  app,
  onDisconnected,
}: {
  app: ConnectedApplication;
  onDisconnected: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const action = useAccessAction();
  const disconnectButton = useRef<HTMLButtonElement>(null);

  const facts = [
    `Verbunden am ${formatDay(app.connectedAt)} von ${app.connectedBy}`,
    `zuletzt verwendet: ${relativeDay(app.lastUsedAt)}`,
    `endet ohne Nutzung am ${formatDay(app.endsIfUnusedAt)}`,
  ];

  return (
    <li className="border-t border-[var(--color-surface-container)] py-4 first:border-t-0">
      <p className="break-words text-sm font-semibold text-[var(--color-on-surface)]">{app.name}</p>
      <p className="mt-0.5 break-words text-sm text-[var(--color-on-surface)]">
        {app.assistant
          ? `KI-Assistent${app.site ? ` über ${app.site}` : ""}`
          : (app.site ?? app.host ?? "Website nicht bekannt (vor Oktober 2026 verbunden)")}
      </p>
      <p className="mt-0.5 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">{facts.join(" · ")}</p>
      <p className="mt-1 break-words text-sm leading-relaxed text-[var(--color-on-surface)]">
        {app.scopes.length > 0 ? `Darf: ${app.scopes.join("; ")}` : "Darf nichts abrufen."}
      </p>

      {!confirming && (
        <div className="mt-2">
          <TextAction
            ref={disconnectButton}
            destructive
            onClick={() => setConfirming(true)}
            aria-label={`Verbindung zu ${title(app)} trennen`}
          >
            Trennen
          </TextAction>
        </div>
      )}

      {confirming && (
        <InlinePanel title={`Verbindung zu „${title(app)}“ trennen?`} className="mt-3">
          <p className="max-w-2xl text-sm leading-relaxed text-[var(--color-on-surface)]">
            Die Anwendung bekommt sofort keine Daten mehr von Platzeo, zum Beispiel keine freien Zeiten
            für Ihre Website. Um sie wieder zu verbinden, starten Sie die Verbindung in der Anwendung
            neu.
          </p>
          <InlineError message={action.error} className="mt-3" />
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              variant="destructive"
              disabled={action.pending}
              className={FOCUS}
              onClick={async () => {
                const ok = await action.run(() =>
                  accessRequest(`/api/admin/connected-apps/${app.id}`, { method: "DELETE" }),
                );
                if (ok !== undefined) {
                  setConfirming(false);
                  await onDisconnected();
                }
              }}
            >
              {action.pending ? "Wird getrennt …" : "Verbindung trennen"}
            </Button>
            <Button
              variant="ghost"
              disabled={action.pending}
              className={FOCUS}
              onClick={() => {
                setConfirming(false);
                window.setTimeout(() => disconnectButton.current?.focus(), 0);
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
