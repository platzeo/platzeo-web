/**
 * Which methods a route handler answers, for the 405 of proxy.ts (MX-07).
 *
 * The table is generated from the route files (scripts/route-methods.mjs);
 * this file only finds the route an address belongs to, the way Next does:
 * segment by segment, a folder name before `[param]` before `[...rest]`.
 * Small and free of imports so that the proxy bundle stays small.
 */
import { ROUTE_METHODS, ROUTE_REFUSED } from "./route-methods";

type Segment = { kind: 0 | 1 | 2; name: string };

type Route = { pattern: string; segments: Segment[] };

/** Patterns made ready for `bestMatch`. */
export function compileRoutes(patterns: readonly string[]): Route[] {
  return patterns.map((pattern) => ({
    pattern,
    segments: pattern
      .split("/")
      .filter(Boolean)
      .map((name) =>
        name.startsWith("[[...") || name.startsWith("[...")
          ? { kind: 2 as const, name }
          : name.startsWith("[")
            ? { kind: 1 as const, name }
            : { kind: 0 as const, name },
      ),
  }));
}

const ROUTES = compileRoutes(Object.keys(ROUTE_METHODS));

/** The ranks of the segments that match, or null: lower is more specific. */
function rank(segments: Segment[], parts: string[]): number[] | null {
  const ranks: number[] = [];
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    if (segment.kind === 2) {
      const optional = segment.name.startsWith("[[");
      if (parts.length - i < (optional ? 0 : 1)) return null;
      ranks.push(2);
      return ranks;
    }
    if (i >= parts.length) return null;
    if (segment.kind === 0 && segment.name !== parts[i]) return null;
    ranks.push(segment.kind);
  }
  return parts.length === segments.length ? ranks : null;
}

/** The most specific of the patterns an address fits, or null for none. */
export function bestMatch(routes: readonly Route[], pathname: string): string | null {
  const parts = pathname.split("/").filter(Boolean);
  let best: { pattern: string; ranks: number[] } | null = null;
  for (const route of routes) {
    const ranks = rank(route.segments, parts);
    if (!ranks) continue;
    if (!best || moreSpecific(ranks, best.ranks)) best = { pattern: route.pattern, ranks };
  }
  return best?.pattern ?? null;
}

/** The route file pattern an address is answered by, or null for none. */
export function routeFor(pathname: string): string | null {
  return bestMatch(ROUTES, pathname);
}

function moreSpecific(a: number[], b: number[]): boolean {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return a.length > b.length;
}

/**
 * The methods the route of this address answers, as Next answers them: what
 * the file exports, HEAD wherever there is a GET, and OPTIONS always (Next
 * answers it itself when the file has none). Sorted, as in Next's own Allow
 * header. Null when no route handler answers the address.
 */
export function allowedMethods(pathname: string): string[] | null {
  const pattern = routeFor(pathname);
  if (!pattern) return null;
  const methods = new Set(ROUTE_METHODS[pattern]);
  if (methods.has("GET")) methods.add("HEAD");
  methods.add("OPTIONS");
  // A method the route exports only to refuse it is not offered (S3CB-1).
  for (const refused of ROUTE_REFUSED[pattern] ?? []) {
    methods.delete(refused);
    if (refused === "GET") methods.delete("HEAD");
  }
  return [...methods].sort();
}

/**
 * Whether the route of this address answers the method itself, also when it
 * only refuses it: the proxy then leaves the answer to the route, which may
 * carry headers of its own (CORS on /api/mcp).
 */
export function answeredByRoute(pathname: string, method: string): boolean {
  const pattern = routeFor(pathname);
  if (!pattern) return false;
  const methods = ROUTE_METHODS[pattern] ?? [];
  return methods.includes(method) || (method === "HEAD" && methods.includes("GET"));
}
