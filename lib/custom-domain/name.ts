/**
 * What a restaurant may enter as its own name, and how that is written.
 * No server imports: the form uses it too.
 */
import { isPlatzeoHost } from "@/lib/platform/own-hosts";

const HOST_NAME = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/;

export type DomainName = { ok: true; name: string } | { ok: false; code: "INVALID" | "RESERVED" };

/** `https://Reservierung.Alte-Mühle.de/` → `reservierung.xn--alte-mhle-u9a.de`. */
export function parseDomainName(raw: unknown): DomainName {
  if (typeof raw !== "string") return { ok: false, code: "INVALID" };
  const typed = raw
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/[/?#].*$/, "")
    .replace(/:\d+$/, "")
    .replace(/\.$/, "");
  if (!typed || /[\s@:%\\[\]]/.test(typed)) return { ok: false, code: "INVALID" };
  let name: string;
  try {
    // Lower case and umlauts as DNS has them (xn--…).
    name = new URL(`http://${typed}`).hostname;
  } catch {
    return { ok: false, code: "INVALID" };
  }
  if (isPlatzeoHost(name)) return { ok: false, code: "RESERVED" };
  return HOST_NAME.test(name) ? { ok: true, name } : { ok: false, code: "INVALID" };
}

/** Endings under which names are registered one level further down. */
const TWO_PART_ENDING = /\.(?:co|com|net|org|or|ac|gv)\.[a-z]{2}$/;

/**
 * alte-muehle.de itself, not a name below it. DNS allows no CNAME there, so
 * it needs A and AAAA entries.
 */
export function isBareDomain(name: string): boolean {
  return name.split(".").length === (TWO_PART_ENDING.test(name) ? 3 : 2);
}

/** alte-muehle.de and www.alte-muehle.de belong together: whoever has one has both. */
export function nameFamily(name: string): [string, string] {
  const bare = name.replace(/^www\./, "");
  return [bare, `www.${bare}`];
}
