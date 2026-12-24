/**
 * Errors in the browser, sent to our own /api/client-errors, which filters
 * them (scrub.ts) and passes them on. Watching starts in
 * instrumentation-client.ts; the error pages call `reportBrowserError` for
 * what React caught.
 */

/** Per page load: a loop must not flood anybody. */
const MAX_REPORTS = 5;
const sent = new Set<string>();
let visitor: { restaurantId?: string | null; role?: string | null } = {};

/** Who looks at the page, as far as a report may say it. Called by the admin's shell. */
export function describeVisitor(value: typeof visitor): void {
  visitor = value;
}

/**
 * The id an error page shows. An error of the server has the server's; one of
 * the browser gets a number made from the error, so the same error has the
 * same id.
 */
export function referenceOf(error: Error & { digest?: string }): string {
  if (error.digest) return error.digest;
  const text = `${error.name}\n${error.message}\n${error.stack ?? ""}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return `B${(hash >>> 0).toString(16).toUpperCase().padStart(8, "0")}`;
}

/** Not ours, or no error: a lost connection, a page that was left, an add-on, an answer of the API. */
function isNoise(error: Error): boolean {
  return (
    error.name === "AbortError" ||
    typeof (error as { status?: unknown }).status === "number" ||
    /failed to fetch|load failed|networkerror|network error|connection was lost|cancelled|ResizeObserver loop/i.test(error.message) ||
    /-extension:\/\//.test(error.stack ?? "")
  );
}

export function reportBrowserError(error: unknown): void {
  try {
    // The server has reported what has a digest.
    if (!(error instanceof Error) || (error as { digest?: string }).digest || isNoise(error)) return;
    const reference = referenceOf(error);
    if (sent.has(reference) || sent.size >= MAX_REPORTS) return;
    sent.add(reference);
    void fetch("/api/client-errors", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "omit",
      // Also when the page is left right now.
      keepalive: true,
      body: JSON.stringify({
        name: error.name,
        message: error.message.slice(0, 1000),
        stack: (error.stack ?? "").slice(0, 6000),
        path: window.location.pathname,
        reference,
        ...visitor,
      }),
    }).catch(() => undefined);
  } catch {
    // Nothing to be done about it here.
  }
}

export function watchBrowser(): void {
  window.addEventListener("error", (event) => reportBrowserError(event.error));
  window.addEventListener("unhandledrejection", (event) => reportBrowserError(event.reason));
}
