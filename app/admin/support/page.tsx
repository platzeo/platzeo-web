"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Loader2, Plus } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { OtherWays, SupportProblem } from "@/components/admin/support/parts";
import { adminErrorMessage } from "@/lib/admin-errors";
import { ApiError } from "@/lib/api";
import { STATUS_TEXT, formatWhen, supportApi, type SupportTicketSummary } from "@/lib/support/client";
import { cn } from "@/lib/utils";

// Open to every signed-in person: asking for help needs no permission. The
// data comes from the helpdesk through /api/admin/support (lib/support).
export default function SupportPage() {
  return (
    <Suspense>
      <SupportList />
    </Suspense>
  );
}

function SupportList() {
  const from = useSearchParams().get("from");
  const [tickets, setTickets] = useState<SupportTicketSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setTickets((await supportApi.list()).tickets);
    } catch (err) {
      setError(err instanceof ApiError && err.code?.startsWith("SUPPORT_") ? err.message : adminErrorMessage(err));
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads once on open
    void load();
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load]);

  const newHref = from ? `/admin/support/new?from=${encodeURIComponent(from)}` : "/admin/support/new";
  const open = tickets?.filter((t) => t.status !== "closed") ?? [];
  const done = tickets?.filter((t) => t.status === "closed") ?? [];

  return (
    <>
      <AdminHeader
        title="Support"
        subtitle="Ihre Anfragen an das Platzeo-Team"
        action={
          tickets && tickets.length > 0 ? (
            <Link href={newHref}>
              <Button size="sm" className="h-11 min-w-11 lg:h-8">
                <Plus className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Neue Anfrage</span>
              </Button>
            </Link>
          ) : undefined
        }
      />

      <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 overflow-y-auto max-w-3xl w-full">
        {error ? (
          <SupportProblem message={error} onRetry={() => void load()} />
        ) : tickets === null ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
          </div>
        ) : tickets.length === 0 ? (
          <section className="flex flex-col gap-4 py-4">
            <h2 className="font-display text-xl font-semibold text-[var(--color-on-surface)]">Wie können wir helfen?</h2>
            <p className="text-sm text-[var(--color-on-surface-variant)] max-w-prose">
              Schreiben Sie uns, was nicht klappt oder was Sie vorhaben. Wir antworten hier und per E-Mail. Welches
              Restaurant Sie meinen und wo Sie gerade waren, schicken wir automatisch mit.
            </p>
            <div>
              <Link href={newHref}>
                <Button>Anfrage schreiben</Button>
              </Link>
            </div>
            <OtherWays className="mt-4" />
          </section>
        ) : (
          <>
            <TicketList title={null} tickets={open} empty="Keine offenen Anfragen." />
            {done.length > 0 && <TicketList title="Erledigt" tickets={done} empty="" />}
            <OtherWays className="mt-10" />
          </>
        )}
      </main>
    </>
  );
}

function TicketList({ title, tickets, empty }: { title: string | null; tickets: SupportTicketSummary[]; empty: string }) {
  return (
    <section className={cn(title && "mt-10")}>
      {title && <h2 className="text-sm font-semibold text-[var(--color-on-surface-variant)] mb-2">{title}</h2>}
      {tickets.length === 0 ? (
        <p className="text-sm text-[var(--color-on-surface-variant)] py-3">{empty}</p>
      ) : (
        <ul className="divide-y divide-[var(--color-outline-variant)]/60 border-y border-[var(--color-outline-variant)]/60">
          {tickets.map((t) => (
            <li key={t.id}>
              <Link
                href={`/admin/support/${t.id}`}
                className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4 py-4 px-1 hover:bg-[var(--color-surface-container-low)] transition-colors"
              >
                <span className="flex-1 min-w-0">
                  <span
                    className={cn(
                      "block truncate text-[15px] text-[var(--color-on-surface)]",
                      t.status === "answered" ? "font-semibold" : "font-medium",
                    )}
                  >
                    {t.title}
                  </span>
                  <span className="block text-xs text-[var(--color-outline)] mt-0.5">
                    Nr. {t.number} · zuletzt {formatWhen(t.updatedAt)}
                  </span>
                </span>
                {t.status !== "closed" && (
                  <span
                    className={cn(
                      "flex items-center gap-2 text-sm shrink-0",
                      t.status === "answered" ? "text-[var(--color-primary)] font-medium" : "text-[var(--color-on-surface-variant)]",
                    )}
                  >
                    {t.status === "answered" && <span aria-hidden className="w-2 h-2 rounded-full bg-[var(--color-primary)]" />}
                    {STATUS_TEXT[t.status]}
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
