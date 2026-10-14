/**
 * The admin's calls to /api/admin/support and the helpers its pages share.
 * Browser only.
 */
import { ApiError } from "@/lib/api";
import type { SupportTicket, SupportTicketSummary } from "./tickets";
import { SUPPORT_ALLOWED_TYPES, SUPPORT_MAX_FILES, SUPPORT_MAX_FILE_BYTES } from "./topics";

export type { SupportTicket, SupportTicketSummary, SupportMessage, SupportStatus, SupportAttachment } from "./tickets";

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    credentials: "include",
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const fields = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    throw new ApiError(res.status, typeof fields.error === "string" ? fields.error : res.statusText, fields);
  }
  return body as T;
}

export type OutgoingFile = { name: string; type: string; data: string; size: number };

export const supportApi = {
  list: () => call<{ tickets: SupportTicketSummary[] }>("/api/admin/support/tickets"),
  get: (id: number) => call<{ ticket: SupportTicket }>(`/api/admin/support/tickets/${id}`),
  create: (input: { topic: string; subject: string; body: string; attachments: OutgoingFile[]; page: string | null }) =>
    call<{ id: number; number: string }>("/api/admin/support/tickets", {
      method: "POST",
      body: JSON.stringify({ ...input, attachments: input.attachments.map(({ name, type, data }) => ({ name, type, data })) }),
    }),
  reply: (id: number, input: { body: string; attachments: OutgoingFile[] }) =>
    call<{ ticket: SupportTicket }>(`/api/admin/support/tickets/${id}`, {
      method: "POST",
      body: JSON.stringify({ body: input.body, attachments: input.attachments.map(({ name, type, data }) => ({ name, type, data })) }),
    }),
  close: (id: number) =>
    call<{ ticket: SupportTicket }>(`/api/admin/support/tickets/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "closed" }),
    }),
};

export const attachmentUrl = (ticketId: number, articleId: number, attachmentId: number) =>
  `/api/admin/support/tickets/${ticketId}/attachments/${articleId}/${attachmentId}`;

/** Reads picked files; refuses what the server would refuse, with a sentence to show. */
export async function readFiles(
  picked: FileList | File[],
  already: number,
): Promise<{ files: OutgoingFile[]; problem: string | null }> {
  const files: OutgoingFile[] = [];
  for (const file of Array.from(picked)) {
    if (already + files.length >= SUPPORT_MAX_FILES) {
      return { files, problem: `Höchstens ${SUPPORT_MAX_FILES} Dateien pro Nachricht.` };
    }
    if (!SUPPORT_ALLOWED_TYPES.includes(file.type)) {
      return { files, problem: `„${file.name}“: Bitte hängen Sie Bilder, PDF- oder Textdateien an.` };
    }
    if (file.size > SUPPORT_MAX_FILE_BYTES) {
      return { files, problem: `„${file.name}“ ist zu groß. Pro Datei gehen höchstens ${SUPPORT_MAX_FILE_BYTES / 1024 / 1024} MB.` };
    }
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    files.push({ name: file.name, type: file.type, data, size: file.size });
  }
  return { files, problem: null };
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}

const DATE_TIME = new Intl.DateTimeFormat("de-DE", {
  timeZone: "Europe/Berlin",
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
});

export function formatWhen(iso: string): string {
  const d = new Date(iso);
  const diff = Date.now() - d.getTime();
  if (diff >= 0 && diff < 60_000) return "gerade eben";
  if (diff >= 0 && diff < 3_600_000) return `vor ${Math.round(diff / 60_000)} Min.`;
  return DATE_TIME.format(d).replace(" um ", ", ") + " Uhr";
}

export const STATUS_TEXT = {
  open: "Wir kümmern uns darum",
  answered: "Neue Antwort vom Support",
  closed: "Erledigt",
} as const;
