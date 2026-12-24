"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { AccessRequestError, accessRequest, useAccessAction } from "@/components/admin/access/request";
import { FOCUS, Field, InlineError, InlinePanel, Muted, TextAction, formatDay } from "@/components/admin/access/ui";
import { CHANNEL_LABELS, TEAM_TOPICS, TEAM_TOPIC_LABELS, channelUrlProblem, type ChannelKind, type TeamTopic } from "@/lib/integrations/channels";
import { cn } from "@/lib/utils";
import { describeDelivery } from "@/lib/webhook-delivery-text";
import { CheckRow } from "./controls";

export type Channel = {
  id: string;
  kind: ChannelKind;
  name: string;
  topics: TeamTopic[];
  includeNames: boolean;
  waiting: boolean;
  lastTriggeredAt: string | null;
  lastError: string | null;
  lastStatusCode: number | null;
  createdAt: string;
};

const PATH = "/api/admin/connections/channels";

const HOW: Record<ChannelKind, string> = {
  slack: "Fügen Sie in Slack die App „Incoming Webhooks“ hinzu, wählen Sie den Kanal und kopieren Sie die Webhook-URL.",
  teams:
    "Öffnen Sie in Teams beim Kanal „…“ und dann „Workflows“. Wählen Sie die Vorlage, die bei einer Webhook-Anforderung in den Kanal schreibt, und kopieren Sie die Adresse, die Teams am Ende zeigt.",
  telegram: "Im nächsten Schritt öffnet sich Telegram. Dort wählen Sie die Gruppe, in die unser Bot schreiben soll.",
};

/** Why the last message did not arrive, in a sentence, or null. */
export function channelError(channel: Pick<Channel, "lastError" | "lastStatusCode">): string | null {
  if (!channel.lastError) return null;
  return describeDelivery({ success: false, statusCode: channel.lastStatusCode, error: channel.lastError }).reason;
}

export function ChannelPanel({
  kind,
  channels,
  mayManage,
  onChanged,
}: {
  kind: ChannelKind;
  channels: Channel[];
  mayManage: boolean;
  onChanged: () => Promise<void>;
}) {
  const [adding, setAdding] = useState(channels.length === 0);
  return (
    <InlinePanel title={channels.length > 0 ? "Verbundene Kanäle" : `${CHANNEL_LABELS[kind]} verbinden`} className="mt-3">
      {channels.length > 0 && (
        <ul className="flex flex-col gap-4">
          {channels.map((c) => (
            <ChannelRow key={c.id} channel={c} mayManage={mayManage} onChanged={onChanged} />
          ))}
        </ul>
      )}
      {mayManage &&
        (adding ? (
          <ChannelForm
            kind={kind}
            onCancel={channels.length > 0 ? () => setAdding(false) : null}
            onDone={async () => {
              setAdding(false);
              await onChanged();
            }}
          />
        ) : (
          <div className="mt-4">
            <TextAction onClick={() => setAdding(true)}>Weiteren Kanal verbinden</TextAction>
          </div>
        ))}
    </InlinePanel>
  );
}

function Choices({
  topics,
  includeNames,
  onTopics,
  onNames,
  disabled,
}: {
  topics: TeamTopic[];
  includeNames: boolean;
  onTopics: (topics: TeamTopic[]) => void;
  onNames: (on: boolean) => void;
  disabled: boolean;
}) {
  return (
    <fieldset disabled={disabled} className="mt-4">
      <legend className="text-sm font-medium text-[var(--color-on-surface)]">Nachrichten</legend>
      <div className="mt-1">
        {TEAM_TOPICS.map((t) => (
          <CheckRow
            key={t}
            label={TEAM_TOPIC_LABELS[t]}
            checked={topics.includes(t)}
            onChange={(on) => onTopics(TEAM_TOPICS.filter((x) => (x === t ? on : topics.includes(x))))}
          />
        ))}
      </div>
      <div className="mt-2">
        <CheckRow label="Mit dem Namen des Gastes" checked={includeNames} onChange={onNames} />
      </div>
    </fieldset>
  );
}

function ChannelForm({ kind, onCancel, onDone }: { kind: ChannelKind; onCancel: (() => void) | null; onDone: () => Promise<void> }) {
  const [url, setUrl] = useState("");
  const [topics, setTopics] = useState<TeamTopic[]>([...TEAM_TOPICS]);
  const [includeNames, setIncludeNames] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [connect, setConnect] = useState<{ group: string; private: string } | null>(null);
  const action = useAccessAction();

  if (connect) {
    return (
      <div className="mt-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <a
            href={connect.group}
            target="_blank"
            rel="noreferrer"
            className={cn(
              "gradient-primary inline-flex h-10 items-center rounded-[6px] px-5 text-sm font-medium text-[var(--color-on-primary)] pointer-coarse:min-h-11 pointer-coarse:text-base",
              FOCUS,
            )}
          >
            Gruppe in Telegram wählen
          </a>
          <a
            href={connect.private}
            target="_blank"
            rel="noreferrer"
            className={cn("inline-flex items-center rounded-[4px] text-sm font-medium text-[var(--color-primary)] pointer-coarse:min-h-11", FOCUS)}
          >
            Nur mir schreiben
          </a>
        </div>
        <Muted className="mt-3">Der Bot meldet sich in der Gruppe, sobald sie verbunden ist. Der Link gilt eine Stunde.</Muted>
        <div className="mt-3">
          <TextAction onClick={() => void onDone()}>Fertig</TextAction>
        </div>
      </div>
    );
  }

  return (
    <form
      noValidate
      className="mt-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const problem = kind === "telegram" ? null : channelUrlProblem(kind, url);
        setUrlError(problem);
        if (problem) return;
        const created = await action.run(() =>
          accessRequest<{ connect?: { group: string; private: string } }>(PATH, { json: { kind, url, topics, includeNames } }),
        );
        if (!created) return;
        if (created.connect) setConnect(created.connect);
        else await onDone();
      }}
    >
      <Muted className="max-w-2xl">{HOW[kind]}</Muted>
      {kind !== "telegram" && (
        <Field
          label="Adresse"
          type="url"
          className="mt-4 max-w-2xl"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            setUrlError(null);
          }}
          placeholder={kind === "slack" ? "https://hooks.slack.com/services/…" : "https://…"}
          error={urlError}
          autoComplete="off"
        />
      )}
      <Choices topics={topics} includeNames={includeNames} onTopics={setTopics} onNames={setIncludeNames} disabled={action.pending} />
      <InlineError message={action.error} className="mt-3" />
      <div className="mt-4 flex flex-wrap gap-2">
        <Button type="submit" className={FOCUS} disabled={action.pending || topics.length === 0}>
          {kind === "telegram" ? "Weiter" : "Verbinden"}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" className={FOCUS} disabled={action.pending} onClick={onCancel}>
            Abbrechen
          </Button>
        )}
      </div>
    </form>
  );
}

function ChannelRow({ channel, mayManage, onChanged }: { channel: Channel; mayManage: boolean; onChanged: () => Promise<void> }) {
  const [mode, setMode] = useState<"edit" | "end" | null>(null);
  const [name, setName] = useState(channel.name);
  const [topics, setTopics] = useState(channel.topics);
  const [includeNames, setIncludeNames] = useState(channel.includeNames);
  const [test, setTest] = useState<string | null>(null);
  const action = useAccessAction();
  const error = channelError(channel);

  async function sendTest() {
    setTest(null);
    const result = await action.run(async () => {
      const r = await accessRequest<{ success: boolean; statusCode: number | null; error: string | null }>(
        `/api/admin/webhooks/${channel.id}/test`,
        { method: "POST" },
      );
      if (!r.success) throw new AccessRequestError(describeDelivery(r).reason ?? "Der Test ist nicht angekommen.", 0, null, {});
      return r;
    });
    if (result) setTest("Testnachricht gesendet.");
    await onChanged();
  }

  return (
    <li>
      <p className="break-words text-sm font-semibold text-[var(--color-on-surface)]">{channel.name}</p>
      <p className="mt-0.5 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
        {channel.waiting
          ? "Noch keiner Gruppe hinzugefügt."
          : `${channel.topics.map((t) => TEAM_TOPIC_LABELS[t]).join(", ")}, ${channel.includeNames ? "mit" : "ohne"} Namen. Verbunden seit ${formatDay(channel.createdAt)}.`}
      </p>
      {error && !action.error && <p className="mt-0.5 text-sm text-[var(--color-error)]">Letzter Fehler: {error}</p>}
      <InlineError message={action.error} className="mt-1" />
      {test && (
        <p role="status" className="mt-1 text-sm text-[var(--color-on-surface)]">
          {test}
        </p>
      )}

      {mayManage && mode === null && (
        <div className="mt-1 flex flex-wrap gap-x-6">
          {!channel.waiting && (
            <>
              <TextAction disabled={action.pending} onClick={() => void sendTest()} aria-label={`Test an ${channel.name} senden`}>
                Test senden
              </TextAction>
              <TextAction onClick={() => setMode("edit")} aria-label={`${channel.name} bearbeiten`}>
                Bearbeiten
              </TextAction>
            </>
          )}
          <TextAction destructive onClick={() => setMode("end")} aria-label={`${channel.name} trennen`}>
            Trennen
          </TextAction>
        </div>
      )}

      {mode === "edit" && (
        <div className="mt-3">
          <Field label="Name" className="max-w-sm" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
          <Choices topics={topics} includeNames={includeNames} onTopics={setTopics} onNames={setIncludeNames} disabled={action.pending} />
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              className={FOCUS}
              disabled={action.pending || topics.length === 0 || !name.trim()}
              onClick={async () => {
                const ok = await action.run(() =>
                  accessRequest(`${PATH}/${channel.id}`, { method: "PATCH", json: { name: name.trim(), topics, includeNames } }),
                );
                if (ok === undefined) return;
                setMode(null);
                await onChanged();
              }}
            >
              Speichern
            </Button>
            <Button variant="ghost" className={FOCUS} disabled={action.pending} onClick={() => setMode(null)}>
              Abbrechen
            </Button>
          </div>
        </div>
      )}

      {mode === "end" && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            variant="destructive"
            className={FOCUS}
            disabled={action.pending}
            onClick={async () => {
              if ((await action.run(() => accessRequest(`${PATH}/${channel.id}`, { method: "DELETE" }))) !== undefined) await onChanged();
            }}
          >
            Verbindung trennen
          </Button>
          <Button variant="ghost" className={FOCUS} disabled={action.pending} onClick={() => setMode(null)}>
            Abbrechen
          </Button>
        </div>
      )}
    </li>
  );
}
