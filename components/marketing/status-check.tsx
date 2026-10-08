"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { headingClass } from "./page-shell";

/**
 * Live answer of /api/health, asked from the visitor's browser: 200 means
 * the web server answered and a query to the database worked. That is all
 * this page knows; it keeps no history.
 */
type Check =
  | { state: "checking" }
  | { state: "ok"; at: Date }
  | { state: "down"; at: Date };

const RECHECK_MS = 60_000;
const TIMEOUT_MS = 10_000;

function clock(at: Date): string {
  return at.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
}

export function StatusCheck() {
  const [check, setCheck] = useState<Check>({ state: "checking" });
  const running = useRef(false);

  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
    try {
      const res = await fetch("/api/health", { cache: "no-store", signal: abort.signal });
      const body: unknown = await res.json().catch(() => null);
      const ok = res.ok && (body as { ok?: unknown } | null)?.ok === true;
      setCheck({ state: ok ? "ok" : "down", at: new Date() });
    } catch {
      setCheck({ state: "down", at: new Date() });
    } finally {
      clearTimeout(timer);
      running.current = false;
    }
  }, []);

  useEffect(() => {
    // The first answer and every later one arrive asynchronously.
    const first = setTimeout(run, 0);
    const again = setInterval(run, RECHECK_MS);
    return () => {
      clearTimeout(first);
      clearInterval(again);
    };
  }, [run]);

  return (
    <div className="flex flex-col items-start gap-3.5 lg:gap-[18px]">
      <div aria-live="polite" className="flex flex-col gap-3.5 lg:gap-[18px]">
        <h2
          className={`${headingClass} ${
            check.state === "down" ? "!text-[var(--color-error)]" : ""
          }`}
        >
          {check.state === "checking" && "Status wird geprüft …"}
          {check.state === "ok" && "platzeo.de ist erreichbar."}
          {check.state === "down" && "platzeo.de antwortet gerade nicht."}
        </h2>
        <p className="max-w-[640px] lg:text-lg">
          {check.state === "checking" &&
            "Einen Moment, wir fragen den Server und die Datenbank ab."}
          {check.state === "ok" &&
            `Server und Datenbank haben um ${clock(check.at)} Uhr geantwortet. Buchungsseiten, Widget und Admin laufen über dieselben Systeme.`}
          {check.state === "down" &&
            `Die Abfrage um ${clock(check.at)} Uhr ist fehlgeschlagen. Das kann an platzeo.de liegen oder an Ihrer Internetverbindung. Bitte versuchen Sie es in einer Minute erneut.`}
        </p>
      </div>
      <button
        type="button"
        onClick={run}
        className="min-h-12 text-lg font-bold text-[var(--color-primary)] underline underline-offset-4 transition-opacity hover:opacity-75"
      >
        Erneut prüfen
      </button>
      <noscript>
        <p>Für die Abfrage muss JavaScript in Ihrem Browser eingeschaltet sein.</p>
      </noscript>
    </div>
  );
}
