/** Hosts of the main site next to the configured one (see proxy.ts). */
const ROOT_DOMAINS = ["platzeo.de", "platzeo.rbm.systems", "localhost"];

/** The restaurant label of a host name, or null for a host of the main site. */
export function tenantSlugOfHost(host: string | null | undefined, configuredRoot?: string): string | null {
  const name = (host ?? "").trim().toLowerCase().replace(/:\d+$/, "");
  if (!name) return null;
  const roots = [...ROOT_DOMAINS, ...(configuredRoot ? [configuredRoot.toLowerCase().replace(/:\d+$/, "")] : [])];
  for (const root of roots) {
    if (!name.endsWith(`.${root}`)) continue;
    const label = name.slice(0, -root.length - 1);
    // One label, and not the main site's own "www".
    if (!label || label.includes(".") || label === "www") return null;
    return /^[a-z0-9-]+$/.test(label) ? label : null;
  }
  return null;
}
