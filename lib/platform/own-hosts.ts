/**
 * Host names that belong to Platzeo itself.
 *
 * The app serves the root site and every tenant from these names and
 * everything below them (`<slug>.platzeo.de`). None of them can be a
 * restaurant's custom domain: `x.platzeo.de` as a custom domain would answer
 * for the restaurant with the slug `x`, whoever that is.
 */

/** Fixed names, whatever the environment says (see `proxy.ts`). */
const FIXED = ["platzeo.de", "platzeo.rbm.systems", "localhost"];

function configuredHosts(): string[] {
  const out: string[] = [];
  for (const raw of [process.env.NEXT_PUBLIC_APP_URL, process.env.AUTH_URL]) {
    if (!raw) continue;
    try {
      out.push(new URL(raw).hostname.toLowerCase().replace(/^www\./, ""));
    } catch {
      // not a URL: nothing to add
    }
  }
  return out;
}

/** True for one of Platzeo's own names or any name below one of them. */
export function isPlatzeoHost(host: string): boolean {
  const name = host.trim().toLowerCase().replace(/\.$/, "");
  if (!name) return false;
  return [...FIXED, ...configuredHosts()].some(
    (own) => name === own || name.endsWith(`.${own}`),
  );
}
