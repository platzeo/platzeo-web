/**
 * What the admin tells staff when a request fails. The server's own German
 * message is passed on; a dropped connection or a bare status text
 * ("Failed to fetch", "Internal Server Error") is replaced by a sentence
 * somebody can act on.
 */
import { ApiError } from "@/lib/api";

export const CONNECTION_ERROR =
  "Keine Verbindung zum Server. Bitte prüfen Sie die Internetverbindung und versuchen Sie es erneut.";
export const SERVER_ERROR =
  "Der Server hat einen Fehler gemeldet. Bitte versuchen Sie es in einem Moment erneut.";
export const PERMISSION_ERROR = "Dafür fehlt Ihnen die Berechtigung.";

/** Status texts of HTTP itself: never worth showing. */
const BARE_STATUS = /^(internal server error|bad gateway|service unavailable|gateway timeout|bad request|forbidden|unauthorized|not found|conflict|method not allowed|validation failed|)$/i;

export function adminErrorMessage(err: unknown, fallback = "Das hat nicht geklappt. Bitte versuchen Sie es erneut."): string {
  if (err instanceof ApiError) {
    if (err.status === 401) return "Ihre Sitzung ist abgelaufen. Bitte melden Sie sich erneut an.";
    if (err.status === 403) {
      return BARE_STATUS.test(err.message.trim()) ? PERMISSION_ERROR : err.message;
    }
    if (err.status >= 500) return SERVER_ERROR;
    if (err.fieldErrors) {
      const first = Object.values(err.fieldErrors).find((m) => typeof m === "string" && m.length > 0);
      if (first && BARE_STATUS.test(err.message.trim())) return first;
    }
    return BARE_STATUS.test(err.message.trim()) ? fallback : err.message;
  }
  // fetch() rejects with a TypeError when the request never reached the server.
  if (err instanceof TypeError) return CONNECTION_ERROR;
  if (err instanceof Error && /failed to fetch|networkerror|load failed/i.test(err.message)) {
    return CONNECTION_ERROR;
  }
  return fallback;
}
