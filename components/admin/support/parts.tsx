"use client";

import { useRef } from "react";
import { FileText, ImageIcon, Paperclip, X } from "lucide-react";
import { formatSize, readFiles, type OutgoingFile } from "@/lib/support/client";
import { SUPPORT_MAX_FILES } from "@/lib/support/topics";
import { cn } from "@/lib/utils";

export const SUPPORT_PHONE = "+49 5121 9570705";
export const SUPPORT_PHONE_HREF = "tel:+4951219570705";
export const SUPPORT_EMAIL = "support@platzeo.de";

const URL_RE = /(https?:\/\/[^\s<>()"]+[^\s<>()".,;:!?])/g;

/** A message as plain text; addresses become links, nothing else is markup. */
export function MessageText({ text, className }: { text: string; className?: string }) {
  const parts = text.split(URL_RE);
  return (
    <div className={cn("whitespace-pre-wrap break-words text-sm leading-relaxed text-[var(--color-on-surface)]", className)}>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <a
            key={i}
            href={part}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--color-primary)] underline underline-offset-2 break-all"
          >
            {part}
          </a>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </div>
  );
}

const textareaCls =
  "w-full text-sm pointer-coarse:text-base bg-transparent border border-[var(--color-outline-variant)] rounded-md p-3 text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] focus:outline-none focus:border-[var(--color-primary)]";

export function MessageField(props: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { error?: string | null }) {
  const { error, className, ...rest } = props;
  return (
    <div className="flex flex-col gap-1">
      <textarea {...rest} className={cn(textareaCls, error && "border-[var(--color-error)]", className)} />
      {error && <p className="text-xs text-[var(--color-error)]">{error}</p>}
    </div>
  );
}

/** "Datei anhängen" and the list of picked files. */
export function FilePicker({
  files,
  onChange,
  onProblem,
  disabled,
}: {
  files: OutgoingFile[];
  onChange: (files: OutgoingFile[]) => void;
  onProblem: (problem: string | null) => void;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-col gap-2">
      {files.length > 0 && (
        <ul className="flex flex-col gap-1">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-2 text-sm text-[var(--color-on-surface-variant)]">
              {f.type.startsWith("image/") ? <ImageIcon className="w-4 h-4 shrink-0" /> : <FileText className="w-4 h-4 shrink-0" />}
              <span className="truncate">{f.name}</span>
              <span className="text-xs text-[var(--color-outline)] shrink-0">{formatSize(f.size)}</span>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChange(files.filter((_, j) => j !== i))}
                aria-label={`${f.name} entfernen`}
                className="ml-auto flex h-8 w-8 pointer-coarse:h-11 pointer-coarse:w-11 items-center justify-center rounded-md hover:bg-[var(--color-surface-container)]"
              >
                <X className="w-4 h-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {files.length < SUPPORT_MAX_FILES && (
        <div>
          <button
            type="button"
            disabled={disabled}
            onClick={() => input.current?.click()}
            className="inline-flex items-center gap-2 text-sm text-[var(--color-primary)] hover:underline underline-offset-2 pointer-coarse:min-h-11"
          >
            <Paperclip className="w-4 h-4" />
            Screenshot oder Datei anhängen
          </button>
          <input
            ref={input}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,text/plain"
            className="hidden"
            onChange={async (e) => {
              const picked = e.target.files;
              if (!picked || picked.length === 0) return;
              const { files: read, problem } = await readFiles(picked, files.length);
              onChange([...files, ...read]);
              onProblem(problem);
              e.target.value = "";
            }}
          />
        </div>
      )}
    </div>
  );
}

/** For when writing does not work: the other ways to reach the team. */
export function OtherWays({ className }: { className?: string }) {
  return (
    <p className={cn("text-sm text-[var(--color-on-surface-variant)]", className)}>
      Lieber telefonieren?{" "}
      <a href={SUPPORT_PHONE_HREF} className="text-[var(--color-primary)] underline underline-offset-2">
        {SUPPORT_PHONE}
      </a>
      . Wenn gerade niemand abnimmt, rufen wir zurück. Per E-Mail:{" "}
      <a href={`mailto:${SUPPORT_EMAIL}`} className="text-[var(--color-primary)] underline underline-offset-2">
        {SUPPORT_EMAIL}
      </a>
      .
    </p>
  );
}

/** A request that failed, in a sentence, with what to do next. */
export function SupportProblem({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col gap-3 border-l-2 border-[var(--color-error)] pl-4 py-1">
      <p className="text-sm text-[var(--color-on-surface)]">{message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="self-start text-sm text-[var(--color-primary)] underline underline-offset-2 pointer-coarse:min-h-11">
          Erneut versuchen
        </button>
      )}
      <OtherWays />
    </div>
  );
}
