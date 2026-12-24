"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { accessRequest, useAccessAction } from "@/components/admin/access/request";
import { CopyButton, FOCUS, InlineError, InlinePanel, Muted, TextAction, relativeDay } from "@/components/admin/access/ui";
import { cn } from "@/lib/utils";
import { RadioRow } from "./controls";

type Feed = { url: string | null; showNames: boolean; createdAt: string; lastReadAt: string | null };
const PATH = "/api/admin/connections/calendar";

/** The calendar address of the person: set up, copy, renew, end. */
export function CalendarPanel({ onChanged }: { onChanged: () => Promise<void> }) {
  const [feed, setFeed] = useState<Feed | null | undefined>(undefined);
  const [showNames, setShowNames] = useState(false);
  const [confirming, setConfirming] = useState<"renew" | "end" | null>(null);
  const action = useAccessAction();

  useEffect(() => {
    let gone = false;
    accessRequest<{ feed: Feed | null }>(PATH)
      .then(({ feed }) => {
        if (gone) return;
        setFeed(feed);
        if (feed) setShowNames(feed.showNames);
      })
      .catch(() => !gone && setFeed(null));
    return () => {
      gone = true;
    };
  }, []);

  async function run(init: Parameters<typeof accessRequest>[1]) {
    const answer = await action.run(() => accessRequest<{ feed: Feed | null }>(PATH, init));
    if (!answer) return;
    setFeed(answer.feed);
    setConfirming(null);
    await onChanged();
  }

  function choose(value: boolean) {
    setShowNames(value);
    // Once it is set up the choice counts at once.
    if (feed) void run({ method: "PUT", json: { showNames: value } });
  }

  if (feed === undefined) {
    return (
      <div className="flex h-24 items-center justify-center">
        <Loader2 className="h-4 w-4 animate-spin text-[var(--color-outline)]" aria-label="Wird geladen" />
      </div>
    );
  }

  return (
    <InlinePanel title="Was steht im Kalender?" className="mt-3">
      <fieldset disabled={action.pending} aria-label="Was steht im Kalender?">
        <div className="-mt-2">
          <RadioRow name="calendar-names" checked={!showNames} onChange={() => choose(false)} label="Uhrzeit und Personenzahl" />
          <RadioRow name="calendar-names" checked={showNames} onChange={() => choose(true)} label="Zusätzlich der Name des Gastes" />
        </div>
      </fieldset>

      {!feed && (
        <Button className={cn("mt-4", FOCUS)} disabled={action.pending} onClick={() => void run({ method: "PUT", json: { showNames } })}>
          Adresse erstellen
        </Button>
      )}

      {feed?.url && (
        <>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <code
              data-testid="calendar-url"
              className="min-w-0 max-w-full select-all break-all rounded-[6px] bg-[var(--color-surface-container-lowest)] px-3 py-2 font-mono text-xs text-[var(--color-on-surface)]"
            >
              {feed.url}
            </code>
            <CopyButton value={feed.url} label="Adresse kopieren" />
            <a
              href={feed.url.replace(/^https?:/, "webcal:")}
              className={cn(
                "inline-flex h-8 items-center rounded-[6px] text-sm font-medium text-[var(--color-primary)] pointer-coarse:min-h-11 pointer-coarse:text-base",
                FOCUS,
              )}
            >
              Im Kalender öffnen
            </a>
          </div>
          <Muted className="mt-3 max-w-2xl">
            Google Kalender: „Weitere Kalender“, „Per URL“. Outlook: „Kalender hinzufügen“, „Aus dem Internet abonnieren“.
            Apple: „Neues Kalenderabonnement“. Wer die Adresse kennt, sieht den Kalender. Zuletzt abgerufen:{" "}
            {relativeDay(feed.lastReadAt)}.
          </Muted>
          {confirming ? (
            <div className="mt-4">
              <p className="text-sm text-[var(--color-on-surface)]">
                {confirming === "renew"
                  ? "Die bisherige Adresse gilt sofort nicht mehr. Sie tragen die neue in Ihrem Kalender ein."
                  : "Der Kalender wird nicht mehr aktualisiert."}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  variant="destructive"
                  className={FOCUS}
                  disabled={action.pending}
                  onClick={() => void run({ method: confirming === "renew" ? "POST" : "DELETE" })}
                >
                  {confirming === "renew" ? "Neue Adresse erstellen" : "Abo beenden"}
                </Button>
                <Button variant="ghost" className={FOCUS} disabled={action.pending} onClick={() => setConfirming(null)}>
                  Abbrechen
                </Button>
              </div>
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap gap-x-6">
              <TextAction onClick={() => setConfirming("renew")}>Neue Adresse</TextAction>
              <TextAction destructive onClick={() => setConfirming("end")}>
                Beenden
              </TextAction>
            </div>
          )}
        </>
      )}
      <InlineError message={action.error} className="mt-3" />
    </InlinePanel>
  );
}
