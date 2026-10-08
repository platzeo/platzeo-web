/**
 * Where does the host of a webhook address lead? Asked when a webhook is
 * saved (AR-11), so that a public-looking name pointing into a private
 * network is refused at once and not only found in the delivery log. The
 * check at delivery (`safeRequest` in lib/webhooks.ts) stays the one that
 * counts: a name can change its answer later.
 *
 *  - "private": at least one of its addresses is not a place a webhook may go;
 *  - "unresolved": the name gave no answer in time. That is not a refusal: a
 *    DNS hiccup must not keep anybody from saving, and the delivery log says
 *    so if the name stays unknown;
 *  - "ok": every address is public (or the address is an IP literal, which
 *    `isPublicHttpUrl` has judged already).
 */
import { isIP } from "net";
import { BlockedDestinationError, resolveAllowedAddresses, type HostResolver } from "@/lib/webhooks";

export type WebhookHostVerdict = "ok" | "private" | "unresolved";

export async function webhookHostCheck(
  rawUrl: string,
  /** Left out: the system's resolver. Tests pass their own. */
  resolver?: HostResolver,
  env: Record<string, string | undefined> = process.env,
  timeoutMs = 3000,
): Promise<WebhookHostVerdict> {
  let hostname: string;
  try {
    hostname = new URL(rawUrl).hostname.replace(/^\[|\]$/g, "");
  } catch {
    return "unresolved";
  }
  if (isIP(hostname)) return "ok";

  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<"unresolved">((resolve) => {
    timer = setTimeout(() => resolve("unresolved"), timeoutMs);
  });
  const looked = resolveAllowedAddresses(hostname, resolver, env).then(
    () => "ok" as const,
    (err: unknown) =>
      err instanceof BlockedDestinationError && err.message === "private_ip"
        ? ("private" as const)
        : ("unresolved" as const),
  );
  try {
    return await Promise.race([looked, slow]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
