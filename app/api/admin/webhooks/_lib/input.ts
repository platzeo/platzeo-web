/**
 * What the webhook routes accept and what they hand out.
 *
 * Every refusal names its field and says in German what is allowed. The
 * target address gets a code of its own per reason (`WEBHOOK_URL_…`), so the
 * form can put the sentence at the URL field and a client can tell "not
 * https" from "inside the own network".
 */
import { z } from "zod";
import { WEBHOOK_EVENTS } from "@/lib/webhooks";
import { webhookHostCheck } from "@/lib/webhook-host-check";
import { isPublicHttpUrl } from "@/lib/security";
import { API_ERRORS, apiError, fieldErrors, validationError, type ApiErrorCode } from "@/lib/api-errors";

// ── The secret ──────────────────────────────────────────────────────

/**
 * The signing secret as every read shows it: enough to tell two secrets
 * apart, not enough to sign with. The whole value leaves the server twice
 * only, in the answer to creating the webhook and to renewing the secret.
 */
export function maskSecret(secret: string): string {
  if (secret.length < 12) return "••••••••";
  return secret.slice(0, 8) + "•".repeat(16) + secret.slice(-4);
}

/** A webhook row for a read: everything but the secret. */
export function withMaskedSecret<T extends { secret: string }>(row: T): T {
  return { ...row, secret: maskSecret(row.secret) };
}

// ── The target address ──────────────────────────────────────────────

type UrlRefusal = Extract<
  ApiErrorCode,
  "WEBHOOK_URL_INVALID" | "WEBHOOK_URL_NOT_HTTPS" | "WEBHOOK_URL_NOT_PUBLIC" | "WEBHOOK_URL_HAS_CREDENTIALS"
>;

/** Reason codes of `isPublicHttpUrl` and the answer each one gets. */
const URL_REFUSALS: Record<string, UrlRefusal> = {
  invalid_url: "WEBHOOK_URL_INVALID",
  invalid_host: "WEBHOOK_URL_INVALID",
  scheme_not_allowed: "WEBHOOK_URL_NOT_HTTPS",
  https_required: "WEBHOOK_URL_NOT_HTTPS",
  credentials_in_url: "WEBHOOK_URL_HAS_CREDENTIALS",
  private_ip: "WEBHOOK_URL_NOT_PUBLIC",
  private_host: "WEBHOOK_URL_NOT_PUBLIC",
};

/**
 * Why `url` cannot be a webhook target, or null when it can. This is the
 * check by the text of the address; a public name that resolves to a private
 * address passes here and is refused by `webhookHostRefusal` below when the
 * webhook is saved, and again when a delivery is made (`safeRequest` in
 * lib/webhooks.ts checks the address it connects to).
 */
export function webhookUrlRefusal(url: string): { code: UrlRefusal; reason: string } | null {
  const check = isPublicHttpUrl(url);
  if (check.ok) return null;
  const reason = check.reason ?? "blocked";
  return { code: URL_REFUSALS[reason] ?? "WEBHOOK_URL_NOT_PUBLIC", reason };
}

export const WEBHOOK_HOST_PRIVATE =
  "Der Name dieser Adresse führt in ein privates Netz oder auf den eigenen Rechner. Ein Webhook braucht eine Adresse, die aus dem Internet erreichbar ist.";

export const WEBHOOK_HOST_UNRESOLVED =
  "Die Adresse konnte nicht erreicht werden: Der Name wurde nicht gefunden. Bitte prüfen Sie die Schreibweise. Der Webhook ist gespeichert; Zustellungen schlagen fehl, bis die Adresse erreichbar ist.";

/** What a saved webhook's answer carries when its host gave no answer. */
export type WebhookHostWarning = { code: "WEBHOOK_HOST_UNRESOLVED"; field: "url"; message: string };

/**
 * The second check of a target address, by where its name leads: the 400 to
 * send when the host resolves to a private address. A name that does not
 * resolve right now is saved all the same (a DNS hiccup must not keep
 * anybody from saving), but the answer says so: a typing mistake in the
 * host looks exactly like this, and every delivery fails until the name is
 * known. `warning` goes into the answer of create and update.
 */
export async function webhookHostRefusal(
  url: string,
): Promise<{ refused: Response } | { refused: null; warning: WebhookHostWarning | null }> {
  const verdict = await webhookHostCheck(url);
  if (verdict === "private") {
    return {
      refused: apiError("WEBHOOK_URL_NOT_PUBLIC", {
        error: WEBHOOK_HOST_PRIVATE,
        errors: { url: WEBHOOK_HOST_PRIVATE },
        reason: "private_ip",
      }),
    };
  }
  return {
    refused: null,
    warning:
      verdict === "unresolved"
        ? { code: "WEBHOOK_HOST_UNRESOLVED", field: "url", message: WEBHOOK_HOST_UNRESOLVED }
        : null,
  };
}

// ── Custom headers ──────────────────────────────────────────────────

const MAX_HEADERS = 20;
/** RFC 9110 token: what a header name may consist of. */
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;
/** Visible Latin-1 and tab. Line breaks would start a new header. */
const HEADER_VALUE = /^[\t\x20-\x7e\x80-\xff]*$/;
/** Set by the delivery itself; a custom value would break it or its signature. */
const RESERVED_HEADERS = new Set(["host", "content-length", "transfer-encoding", "connection"]);

/** The first thing wrong with the custom headers, as a sentence, or null. */
export function headerProblem(headers: Record<string, string>): string | null {
  const names = Object.keys(headers);
  if (names.length > MAX_HEADERS) return `Höchstens ${MAX_HEADERS} eigene Header sind möglich.`;
  const seen = new Set<string>();
  for (const name of names) {
    const value = headers[name];
    if (name.length > 100 || !HEADER_NAME.test(name)) {
      return `„${name.slice(0, 40)}“ ist kein gültiger Header-Name. Erlaubt sind Buchstaben, Ziffern und Bindestriche, keine Leerzeichen und kein Doppelpunkt.`;
    }
    const lower = name.toLowerCase();
    if (RESERVED_HEADERS.has(lower) || lower.startsWith("x-platzeo-")) {
      return `Der Header „${name}“ wird von Platzeo selbst gesetzt und kann nicht überschrieben werden.`;
    }
    if (seen.has(lower)) return `Der Header „${name}“ ist doppelt eingetragen.`;
    seen.add(lower);
    if (value.length > 2000) return `Der Wert von „${name}“ ist zu lang (höchstens 2000 Zeichen).`;
    if (!HEADER_VALUE.test(value)) {
      return `Der Wert von „${name}“ enthält Zeichen, die in einem Header nicht möglich sind (zum Beispiel einen Zeilenumbruch).`;
    }
  }
  return null;
}

// ── The body of create and update ───────────────────────────────────

const NAME_REQUIRED = "Bitte geben Sie einen Namen ein.";
const URL_REQUIRED = "Bitte geben Sie eine Adresse ein.";
const EVENTS_REQUIRED = "Bitte wählen Sie mindestens ein Ereignis.";
const RETRIES = "Die Zahl der Wiederholungen muss zwischen 0 und 10 liegen.";
const TIMEOUT = "Das Zeitlimit muss zwischen 1.000 und 30.000 Millisekunden liegen.";
const CONTENT_TYPE = "Bitte geben Sie einen Content-Type wie application/json ein.";

const name = z.string(NAME_REQUIRED).trim().min(1, NAME_REQUIRED).max(100, "Der Name darf höchstens 100 Zeichen lang sein.");
// Only the shape here; whether the address may be a target is decided by
// `webhookUrlRefusal`, which also gives the reason.
const url = z.string(URL_REQUIRED).trim().min(1, URL_REQUIRED).max(2000, "Die Adresse darf höchstens 2000 Zeichen lang sein.");
const events = z
  .array(z.enum(WEBHOOK_EVENTS, "Eines der gewählten Ereignisse gibt es nicht."), EVENTS_REQUIRED)
  .min(1, EVENTS_REQUIRED)
  .max(100, "Zu viele Ereignisse.")
  .transform((list) => [...new Set(list)]);

const settings = {
  description: z.string("Die Beschreibung ist ungültig.").max(1000, "Die Beschreibung darf höchstens 1000 Zeichen lang sein.").nullable().optional(),
  active: z.boolean("Bitte geben Sie an, ob der Webhook aktiv ist.").optional(),
  headers: z
    .record(z.string(), z.string("Der Wert eines Headers muss Text sein."), "Die eigenen Header sind ungültig.")
    .superRefine((value, ctx) => {
      const problem = headerProblem(value);
      if (problem) ctx.addIssue({ code: "custom", message: problem });
    })
    .optional(),
  method: z.enum(["POST", "PUT", "PATCH"], "Möglich sind POST, PUT und PATCH.").optional(),
  payloadTemplate: z.enum(["standard", "raw"], "Dieses Payload-Format gibt es nicht.").optional(),
  retryEnabled: z.boolean("Bitte geben Sie an, ob Zustellungen wiederholt werden.").optional(),
  maxRetries: z.number(RETRIES).int(RETRIES).min(0, RETRIES).max(10, RETRIES).optional(),
  timeoutMs: z.number(TIMEOUT).int(TIMEOUT).min(1000, TIMEOUT).max(30000, TIMEOUT).optional(),
  contentType: z
    .string(CONTENT_TYPE)
    .trim()
    .max(50, "Der Content-Type darf höchstens 50 Zeichen lang sein.")
    .regex(/^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+(\s*;\s*[A-Za-z0-9_-]+=[A-Za-z0-9_."-]+)*$/, CONTENT_TYPE)
    .optional(),
};

const createSchema = z.object({ name, url, events, ...settings });
const updateSchema = z.object({ name: name.optional(), url: url.optional(), events: events.optional(), ...settings });

export type WebhookCreateInput = z.infer<typeof createSchema>;
export type WebhookUpdateInput = z.infer<typeof updateSchema>;

/**
 * The checked body, or the 400 to send. One wrong address alone answers with
 * its own code; several wrong fields answer `VALIDATION_FAILED` with one
 * sentence per field in `errors` (the address among them).
 */
export function parseWebhookInput(body: Record<string, unknown>, mode: "create"): WebhookCreateInput | Response;
export function parseWebhookInput(body: Record<string, unknown>, mode: "update"): WebhookUpdateInput | Response;
export function parseWebhookInput(
  body: Record<string, unknown>,
  mode: "create" | "update",
): WebhookCreateInput | WebhookUpdateInput | Response {
  const parsed = (mode === "create" ? createSchema : updateSchema).safeParse(body);
  const errors: Record<string, string> = parsed.success ? {} : fieldErrors(parsed.error);

  let refusal: ReturnType<typeof webhookUrlRefusal> = null;
  if (!errors.url && typeof body.url === "string") {
    refusal = webhookUrlRefusal(body.url.trim());
    if (refusal) errors.url = API_ERRORS[refusal.code].error;
  }

  if (parsed.success && !refusal) return parsed.data;
  if (refusal && Object.keys(errors).length === 1) {
    return apiError(refusal.code, { errors, reason: refusal.reason });
  }
  return validationError(errors);
}
