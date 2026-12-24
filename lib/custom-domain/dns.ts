/**
 * Where a name points, and whether that is us.
 *
 * Every restaurant has a target of its own, <code>.kunden.platzeo.de, and a
 * name below a domain counts only when its CNAME leads exactly there: whoever
 * made the entry named the restaurant with it. A bare domain can have no
 * CNAME. It counts when every address it has is one of ours; with one more
 * address, guests and the certificate check would end up elsewhere at random.
 * Our addresses are read from the target each time, so a server that moves
 * needs no change here.
 */
import { Resolver } from "node:dns/promises";
import { isBareDomain } from "./name";

const TARGETS = (process.env.CUSTOM_DOMAIN_TARGET || "kunden.platzeo.de").toLowerCase();

export const targetOf = (code: string) => `${code}.${TARGETS}`;
/** Where the TXT entry of a bare domain belongs. */
export const txtNameOf = (name: string) => `_platzeo.${name}`;

export type DnsVerdict =
  /** `withWww` null: the servers of www.<name> did not answer. */
  | { kind: "ours"; withWww: boolean | null }
  /** The name has no entry yet. */
  | { kind: "missing" }
  /** It leads somewhere else; `found` is where. */
  | { kind: "elsewhere"; found: string }
  /** One of its addresses is ours, `found` are the others. */
  | { kind: "mixed"; found: string }
  /** It points to us and did so before it was entered; its TXT entry is missing. */
  | { kind: "unproven" }
  /** The name's DNS servers do not answer. */
  | { kind: "silent" }
  /** We do not know our own addresses: says nothing about the name. */
  | { kind: "unknown" };

function resolver(): Resolver {
  const dns = new Resolver({ timeout: 2_000, tries: 2 });
  // Test servers ask tests/helpers/fake-dns.ts.
  const servers = (process.env.CUSTOM_DOMAIN_DNS_SERVERS ?? "").split(",").filter(Boolean);
  if (servers.length > 0) dns.setServers(servers);
  return dns;
}

/** The answer, [] when there is none, null when nobody answered. */
async function ask<T>(question: Promise<T[]>): Promise<T[] | null> {
  try {
    return await question;
  } catch (err) {
    const code = (err as { code?: string }).code;
    return code === "ENODATA" || code === "ENOTFOUND" ? [] : null;
  }
}

async function addresses(dns: Resolver, name: string): Promise<{ v4: string[]; v6: string[] } | null> {
  const [v4, v6] = await Promise.all([ask(dns.resolve4(name)), ask(dns.resolve6(name))]);
  return v4 && v6 ? { v4, v6 } : null;
}

const all = (found: { v4: string[]; v6: string[] }) => [...found.v4, ...found.v6];

/** The CNAME of a name, null when it has none, undefined when nobody answered. */
async function aliasOf(dns: Resolver, name: string): Promise<string | null | undefined> {
  const found = await ask(dns.resolveCname(name));
  return found ? (found[0]?.toLowerCase().replace(/\.$/, "") ?? null) : undefined;
}

/** Our addresses, for the entries of a bare domain. */
export async function ourAddresses(code: string): Promise<{ v4: string[]; v6: string[] }> {
  return (await addresses(resolver(), targetOf(code))) ?? { v4: [], v6: [] };
}

export async function lookUpDomain(row: { name: string; targetCode: string; needsTxt: boolean }): Promise<DnsVerdict> {
  const { name } = row;
  const target = targetOf(row.targetCode);
  const dns = resolver();
  const [ourOwn, found, alias] = await Promise.all([
    addresses(dns, target),
    addresses(dns, name),
    aliasOf(dns, name),
  ]);
  const ours = new Set(ourOwn ? all(ourOwn) : []);
  if (ours.size === 0) return { kind: "unknown" };
  const bare = isBareDomain(name);
  if (!bare && alias === target) return { kind: "ours", withWww: false };
  if (alias === undefined) return { kind: "silent" };
  if (!found) return alias ? { kind: "elsewhere", found: alias } : { kind: "silent" };

  const points = all(found);
  const foreign = points.filter((address) => !ours.has(address));
  if (points.length === 0) return alias ? { kind: "elsewhere", found: alias } : { kind: "missing" };
  if (!bare || foreign.length === points.length) return { kind: "elsewhere", found: alias ?? points.join(", ") };
  if (foreign.length > 0) return { kind: "mixed", found: foreign.join(", ") };

  if (row.needsTxt) {
    const texts = await ask(dns.resolveTxt(txtNameOf(name)));
    if (!texts) return { kind: "silent" };
    if (!texts.some((parts) => parts.join("").trim() === row.targetCode)) return { kind: "unproven" };
  }
  const www = await addresses(dns, `www.${name}`);
  return { kind: "ours", withWww: www && all(www).length > 0 && all(www).every((address) => ours.has(address)) };
}

/**
 * Does the name lead to our server in any way, for whichever restaurant?
 * Null when nobody can say. A name somebody gave up is free for others only
 * on a clear no.
 */
export async function leadsToUs(name: string): Promise<boolean | null> {
  const dns = resolver();
  const [ourOwn, found, alias] = await Promise.all([
    addresses(dns, targetOf("pruefung")),
    addresses(dns, name),
    aliasOf(dns, name),
  ]);
  if (alias && `.${alias}`.endsWith(`.${TARGETS}`)) return true;
  if (!found || alias === undefined || !ourOwn || all(ourOwn).length === 0) return null;
  const ours = new Set(all(ourOwn));
  return all(found).some((address) => ours.has(address));
}
