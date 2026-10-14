"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { ArrowLeft, Check, FileText, ImageIcon, Loader2 } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { FilePicker, MessageField, MessageText, OtherWays, SupportProblem } from "@/components/admin/support/parts";
import { adminErrorMessage } from "@/lib/admin-errors";
import { ApiError } from "@/lib/api";
import { SUPPORT_REPLY_STANDARD } from "@/lib/billing/plans";
import {
  STATUS_TEXT,
  attachmentUrl,
  formatSize,
  formatWhen,
  supportApi,
  type OutgoingFile,
  type SupportMessage,
  type SupportTicket,
} from "@/lib/support/client";
import { SUPPORT_BODY_MAX } from "@/lib/support/topics";
import { cn } from "@/lib/utils";

function message(err: unknown): string {
  return err instanceof ApiError && err.code?.startsWith("SUPPORT_") ? err.message : adminErrorMessage(err);
}

export default function SupportTicketPage() {
  return (
    <Suspense>
      <Conversation />
    </Suspense>
  );
}

function Conversation() {
  const params = useParams<{ id: string }>();
  const justSent = useSearchParams().get("neu") === "1";
  const id = Number(params.id);
  const [ticket, setTicket] = useState<SupportTicket | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

  const [reply, setReply] = useState("");
  const [files, setFiles] = useState<OutgoingFile[]>([]);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"reply" | "close" | null>(null);

  const load = useCallback(async () => {
    try {
      setTicket((await supportApi.get(id)).ticket);
      setLoadError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setNotFound(true);
      else setLoadError(message(err));
    }
  }, [id]);

  useEffect(() => {
    void load();
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load]);

  async function sendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!reply.trim()) {
      setSendError("Bitte schreiben Sie eine Nachricht.");
      return;
    }
    setBusy("reply");
    setSendError(null);
    try {
      setTicket((await supportApi.reply(id, { body: reply, attachments: files })).ticket);
      setReply("");
      setFiles([]);
      setFileProblem(null);
    } catch (err) {
      setSendError(message(err));
    } finally {
      setBusy(null);
    }
  }

  async function close() {
    setBusy("close");
    setSendError(null);
    try {
      setTicket((await supportApi.close(id)).ticket);
    } catch (err) {
      setSendError(message(err));
    } finally {
      setBusy(null);
    }
  }

  const back = (
    <Link
      href="/admin/support"
      className="inline-flex items-center gap-1.5 self-start text-sm text-[var(--color-on-surface-variant)] hover:text-[var(--color-primary)] pointer-coarse:min-h-11"
    >
      <ArrowLeft className="w-4 h-4" />
      Alle Anfragen
    </Link>
  );

  return (
    <>
      <AdminHeader
        title={ticket?.title ?? "Anfrage"}
        subtitle={ticket ? `Nr. ${ticket.number} · ${STATUS_TEXT[ticket.status]}` : undefined}
      />
      <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 overflow-y-auto max-w-3xl w-full flex flex-col gap-6">
        {back}
        {notFound ? (
          <p className="text-sm text-[var(--color-on-surface-variant)]">
            Diese Anfrage gibt es nicht, oder sie gehört zu einem anderen Konto.
          </p>
        ) : loadError && !ticket ? (
          <SupportProblem message={loadError} onRetry={() => void load()} />
        ) : !ticket ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
          </div>
        ) : (
          <>
            {justSent && ticket.messages.every((m) => m.from !== "team") && (
              <p className="flex items-start gap-2 text-sm text-[var(--color-on-surface)]">
                <Check className="w-4 h-4 mt-0.5 text-[var(--color-primary)] shrink-0" />
                <span>
                  Ihre Anfrage ist bei uns. Wir antworten {SUPPORT_REPLY_STANDARD}, meist schneller, hier und per E-Mail.
                </span>
              </p>
            )}

            <ol className="flex flex-col gap-6">
              {ticket.messages.map((m) => (
                <MessageItem key={m.id} ticketId={ticket.id} message={m} />
              ))}
            </ol>

            <form onSubmit={sendReply} className="flex flex-col gap-3 pt-6 border-t border-[var(--color-outline-variant)]/60">
              <label htmlFor="support-reply" className="text-sm font-medium text-[var(--color-on-surface-variant)]">
                {ticket.status === "closed" ? "Doch noch etwas? Mit Ihrer Antwort öffnen wir die Anfrage wieder." : "Antworten"}
              </label>
              <MessageField
                id="support-reply"
                rows={5}
                maxLength={SUPPORT_BODY_MAX}
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                disabled={busy !== null}
              />
              <FilePicker files={files} onChange={setFiles} onProblem={setFileProblem} disabled={busy !== null} />
              {fileProblem && <p className="text-xs text-[var(--color-error)]">{fileProblem}</p>}
              {sendError && <SupportProblem message={sendError} />}
              <div className="flex flex-wrap items-center gap-3">
                <Button type="submit" disabled={busy !== null}>
                  {busy === "reply" ? "Wird gesendet …" : "Antwort senden"}
                </Button>
                {ticket.status !== "closed" && (
                  <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => void close()}>
                    {busy === "close" ? "Einen Moment …" : "Hat sich erledigt"}
                  </Button>
                )}
              </div>
            </form>
            <OtherWays className="mt-4" />
          </>
        )}
      </main>
    </>
  );
}

function MessageItem({ ticketId, message: m }: { ticketId: number; message: SupportMessage }) {
  const who =
    m.from === "you"
      ? "Sie"
      : m.from === "team"
        ? /platzeo/i.test(m.author)
          ? m.author
          : `${m.author} · Platzeo Support`
        : m.author;
  return (
    <li
      className={cn(
        "flex flex-col gap-2 pl-4 border-l-2",
        m.from === "team" ? "border-[var(--color-primary)]" : "border-[var(--color-outline-variant)]",
      )}
    >
      <p className="text-xs text-[var(--color-outline)]">
        <span className={cn("font-medium", m.from === "team" ? "text-[var(--color-primary)]" : "text-[var(--color-on-surface-variant)]")}>
          {who}
        </span>{" "}
        · {formatWhen(m.at)}
      </p>
      {m.text && <MessageText text={m.text} />}
      {m.attachments.length > 0 && (
        <ul className="flex flex-col gap-1">
          {m.attachments.map((a) => (
            <li key={a.id} className="flex items-center gap-2">
              <a
                href={attachmentUrl(ticketId, m.id, a.id)}
                target="_blank"
                rel="noopener"
                className="inline-flex items-center gap-2 text-sm text-[var(--color-primary)] underline underline-offset-2 pointer-coarse:min-h-11"
              >
                {a.type.startsWith("image/") ? <ImageIcon className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
                {a.name}
              </a>
              <span className="text-xs text-[var(--color-outline)]">{formatSize(a.size)}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
