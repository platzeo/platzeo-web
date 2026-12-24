/**
 * Does a Matomo answer at the address the restaurant entered? Our server
 * asks once, when it is saved, through the guard for addresses of
 * restaurants (`safeRequest`). The guests' browsers send to it later.
 */
import { BlockedDestinationError, safeRequest } from "@/lib/webhooks";

/** A German sentence, or null when it is one. */
export async function matomoProblem(address: string): Promise<string | null> {
  try {
    // Without parameters the tracker says what it is and counts nothing.
    const { status, text } = await safeRequest(`${address}matomo.php`, {
      method: "GET",
      headers: { "User-Agent": "platzeo/1.0" },
      timeoutMs: 8000,
    });
    if (status < 300 && /matomo|piwik/i.test(text)) return null;
    return "Unter dieser Adresse antwortet kein Matomo. Bitte geben Sie die Adresse ein, unter der Sie sich dort anmelden.";
  } catch (err) {
    return err instanceof BlockedDestinationError
      ? "Diese Adresse ist aus dem Internet nicht erreichbar."
      : "Unter dieser Adresse antwortet gerade niemand. Bitte prüfen Sie die Adresse.";
  }
}
