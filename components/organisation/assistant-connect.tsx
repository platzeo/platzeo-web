"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";

const FOCUS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)] focus-visible:ring-offset-2";

/** The phrase people can start with once the assistant is connected. */
export const ASSISTANT_STARTER = "Richte mein Restaurant bei Platzeo ein.";

/**
 * How to connect an AI assistant to Platzeo over MCP: the address to paste,
 * where it goes in Claude and ChatGPT, and what happens then. Shown in the
 * first-steps guide when the person chose the assistant, and in Settings,
 * "Anwendungen", for everybody who may connect applications.
 */
export function AssistantInstructions({ mcpUrl, className }: { mcpUrl: string; className?: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(mcpUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Without clipboard access the address stays selectable on the page.
    }
  }

  return (
    <ol className={cn("space-y-3 text-sm leading-relaxed text-[var(--color-on-surface)]", className)}>
      <li>
        <p>1. Kopieren Sie diese Adresse:</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <code
            data-testid="mcp-url"
            className="select-all break-all rounded-[4px] bg-[var(--color-surface-container)] px-2 py-1 font-mono text-[13px]"
          >
            {mcpUrl}
          </code>
          <button
            type="button"
            onClick={copy}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1.5 text-sm font-medium text-[var(--color-primary)] hover:underline max-sm:min-h-11",
              FOCUS,
            )}
          >
            {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
            {copied ? "Kopiert" : "Kopieren"}
          </button>
        </div>
      </li>
      <li>
        <p>2. Fügen Sie sie in Ihrem Assistenten als Konnektor hinzu.</p>
        <p className="mt-1 text-[var(--color-on-surface-variant)]">
          In Claude unter Einstellungen, Konnektoren, „Benutzerdefinierten Konnektor hinzufügen“. In ChatGPT
          unter Einstellungen, Apps und Konnektoren; dort muss unter „Erweitert“ der Entwicklermodus
          eingeschaltet sein. Andere Assistenten, die MCP unterstützen, nehmen die Adresse ebenso.
        </p>
      </li>
      <li>
        <p>3. Melden Sie sich bei Platzeo an und erlauben Sie den Zugriff.</p>
        <p className="mt-1 text-[var(--color-on-surface-variant)]">
          Danach schreiben Sie Ihrem Assistenten zum Beispiel „{ASSISTANT_STARTER}“ Er fragt nach Öffnungszeiten,
          Tischen und Buchungsregeln und trägt sie ein. Auch später können Sie ihn nach den Reservierungen des
          Tages fragen oder eine telefonische Reservierung eintragen lassen.
        </p>
      </li>
    </ol>
  );
}
