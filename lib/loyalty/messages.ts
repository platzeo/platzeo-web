import type { ZodIssue } from "zod";

/**
 * German answers for requests the loyalty routes refuse. Staff read these in
 * the admin, so each one says which field is wrong and what it accepts. The
 * answer carries `errors` (field → sentence), which the forms show at the
 * field, and `error`, the first sentence, for everything else.
 */

type Labels = Record<string, string>;

function fieldOf(issue: ZodIssue): string {
  return issue.path.length > 0 ? String(issue.path[0]) : "";
}

function describe(issue: ZodIssue, label: string): string {
  const i = issue as ZodIssue & {
    minimum?: number | bigint;
    maximum?: number | bigint;
    origin?: string;
    format?: string;
    expected?: string;
    input?: unknown;
  };
  const subject = label || "Die Eingabe";
  switch (i.code) {
    case "too_small":
      if (i.origin === "string") {
        return Number(i.minimum) <= 1
          ? `${subject}: Bitte ausfüllen.`
          : `${subject}: mindestens ${i.minimum} Zeichen.`;
      }
      return `${subject}: mindestens ${i.minimum}.`;
    case "too_big":
      if (i.origin === "string") return `${subject}: höchstens ${i.maximum} Zeichen.`;
      return `${subject}: höchstens ${i.maximum}.`;
    case "invalid_format":
      if (i.format === "email") return `${subject}: Bitte eine vollständige E-Mail-Adresse eingeben.`;
      if (i.format === "datetime") return `${subject}: Bitte ein gültiges Datum wählen.`;
      if (i.format === "uuid") return `${subject}: unbekannte Kennung.`;
      return `${subject}: Das Format stimmt nicht.`;
    case "invalid_type":
      if (i.expected === "number" || i.expected === "int") return `${subject}: Bitte eine ganze Zahl eingeben.`;
      if (i.expected === "boolean") return `${subject}: Bitte an- oder abwählen.`;
      return `${subject}: Bitte ausfüllen.`;
    case "invalid_value":
      return `${subject}: Dieser Wert ist nicht möglich.`;
    case "custom":
      return label ? `${label}: ${issue.message}` : issue.message;
    default:
      return `${subject}: Bitte prüfen.`;
  }
}

export interface ValidationAnswer {
  error: string;
  errors: Record<string, string>;
}

/** The body of a 400 for a failed zod parse. `labels` maps field names to what the form calls them. */
export function validationAnswer(
  issues: readonly ZodIssue[],
  labels: Labels = {},
  overrides: Record<string, string> = {},
): ValidationAnswer {
  const errors: Record<string, string> = {};
  for (const issue of issues) {
    const field = fieldOf(issue);
    if (errors[field]) continue;
    errors[field] = overrides[field] ?? describe(issue, labels[field] ?? "");
  }
  const first = Object.values(errors)[0] ?? "Die Eingabe ist unvollständig.";
  return { error: first, errors };
}

export function validationResponse(
  issues: readonly ZodIssue[],
  labels: Labels = {},
  overrides: Record<string, string> = {},
): Response {
  return Response.json(
    { ...validationAnswer(issues, labels, overrides), code: "VALIDATION_FAILED" },
    { status: 400 },
  );
}

/** A body that is not JSON at all. */
export function unreadableBodyResponse(): Response {
  return Response.json(
    {
      error: "Die Anfrage konnte nicht gelesen werden. Bitte laden Sie die Seite neu und versuchen Sie es erneut.",
      code: "INVALID_JSON",
    },
    { status: 400 },
  );
}

export const CARD_NOT_FOUND = "Diese Karte gibt es nicht (mehr).";
export const REWARD_NOT_FOUND = "Diese Belohnung gibt es nicht (mehr).";

/** Postgres unique violation, also when drizzle wraps the driver error. */
export function isUniqueViolation(err: unknown): boolean {
  let e: unknown = err;
  for (let depth = 0; depth < 4 && e && typeof e === "object"; depth++) {
    if ((e as { code?: unknown }).code === "23505") return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}
