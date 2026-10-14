"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FilePicker, MessageField, SupportProblem } from "@/components/admin/support/parts";
import { adminErrorMessage } from "@/lib/admin-errors";
import { ApiError } from "@/lib/api";
import { useAdminStore } from "@/lib/store";
import { supportApi, type OutgoingFile } from "@/lib/support/client";
import { SUPPORT_BODY_MAX, SUPPORT_SUBJECT_MAX, SUPPORT_TOPICS, supportTopic } from "@/lib/support/topics";
import { cn } from "@/lib/utils";

export function NewRequest({ articles }: { articles: Record<string, string> }) {
  const router = useRouter();
  const from = useSearchParams().get("from");
  const { restaurant } = useAdminStore();
  const [topicId, setTopicId] = useState<string | null>(null);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [files, setFiles] = useState<OutgoingFile[]>([]);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const topic = supportTopic(topicId);
  const help = (topic?.articles ?? []).filter((slug) => articles[slug]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const errors: Record<string, string> = {};
    if (!topic) errors.topic = "Bitte wählen Sie ein Thema.";
    if (!subject.trim()) errors.subject = "Bitte geben Sie einen Betreff ein.";
    if (!body.trim()) errors.body = "Bitte beschreiben Sie kurz, worum es geht.";
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    setSending(true);
    setError(null);
    try {
      const created = await supportApi.create({ topic: topic!.id, subject, body, attachments: files, page: from });
      router.push(`/admin/support/${created.id}?neu=1`);
    } catch (err) {
      if (err instanceof ApiError && err.fieldErrors) setFieldErrors(err.fieldErrors);
      setError(err instanceof ApiError && err.code?.startsWith("SUPPORT_") ? err.message : adminErrorMessage(err));
      setSending(false);
    }
  }

  return (
    <form onSubmit={send} className="flex flex-col gap-8" noValidate>
      <Link
        href={from ? `/admin/support?from=${encodeURIComponent(from)}` : "/admin/support"}
        className="inline-flex items-center gap-1.5 self-start text-sm text-[var(--color-on-surface-variant)] hover:text-[var(--color-primary)] pointer-coarse:min-h-11"
      >
        <ArrowLeft className="w-4 h-4" />
        Alle Anfragen
      </Link>

      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium text-[var(--color-on-surface-variant)] mb-2">Worum geht es?</legend>
        <div className="divide-y divide-[var(--color-outline-variant)]/60 border-y border-[var(--color-outline-variant)]/60">
          {SUPPORT_TOPICS.map((t) => (
            <label
              key={t.id}
              className={cn(
                "flex items-center gap-3 py-3 px-1 cursor-pointer transition-colors hover:bg-[var(--color-surface-container-low)]",
                topicId === t.id && "bg-[var(--color-surface-container-low)]",
              )}
            >
              <input
                type="radio"
                name="topic"
                value={t.id}
                checked={topicId === t.id}
                onChange={() => setTopicId(t.id)}
                className="accent-[var(--color-primary)] w-4 h-4 shrink-0"
              />
              <span className="flex flex-col">
                <span className="text-[15px] text-[var(--color-on-surface)]">{t.label}</span>
                <span className="text-xs text-[var(--color-outline)]">{t.hint}</span>
              </span>
            </label>
          ))}
        </div>
        {fieldErrors.topic && <p className="text-xs text-[var(--color-error)]">{fieldErrors.topic}</p>}
      </fieldset>

      {help.length > 0 && (
        <section className="flex flex-col gap-2 border-l-2 border-[var(--color-primary-container)] pl-4">
          <p className="text-sm text-[var(--color-on-surface)]">Vielleicht steht die Antwort schon in der Hilfe:</p>
          <ul className="flex flex-col gap-1">
            {help.map((slug) => (
              <li key={slug}>
                <a
                  href={`/dokumentation/${slug}`}
                  target="_blank"
                  rel="noopener"
                  className="inline-flex items-center gap-1.5 text-sm text-[var(--color-primary)] underline underline-offset-2 pointer-coarse:min-h-11"
                >
                  {articles[slug]}
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="flex flex-col gap-6">
        <Input
          id="support-subject"
          label="Betreff"
          value={subject}
          maxLength={SUPPORT_SUBJECT_MAX}
          onChange={(e) => setSubject(e.target.value)}
          placeholder="z. B. Gäste bekommen keine Bestätigung"
          error={fieldErrors.subject}
        />
        <div className="flex flex-col gap-1">
          <label htmlFor="support-body" className="text-sm font-medium text-[var(--color-on-surface-variant)]">
            Ihre Nachricht
          </label>
          <MessageField
            id="support-body"
            rows={8}
            maxLength={SUPPORT_BODY_MAX}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Was ist passiert, und was hätten Sie erwartet? Bei einer Reservierung helfen Datum, Uhrzeit und Name."
            error={fieldErrors.body}
          />
        </div>
        <div className="flex flex-col gap-1">
          <FilePicker files={files} onChange={setFiles} onProblem={setFileProblem} disabled={sending} />
          {(fileProblem || fieldErrors.attachments) && (
            <p className="text-xs text-[var(--color-error)]">{fileProblem ?? fieldErrors.attachments}</p>
          )}
        </div>
      </div>

      <p className="text-xs text-[var(--color-outline)] max-w-prose">
        Damit Sie nichts erklären müssen, schicken wir mit: {restaurant?.name ? `das Restaurant „${restaurant.name}“, ` : ""}die
        Seite, von der Sie kommen, und welchen Browser Sie nutzen. Das sieht nur das Support-Team.
      </p>

      {error && <SupportProblem message={error} />}

      <div>
        <Button type="submit" disabled={sending}>
          {sending ? "Wird gesendet …" : "Anfrage senden"}
        </Button>
      </div>
    </form>
  );
}
