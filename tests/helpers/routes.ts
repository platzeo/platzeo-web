/**
 * Finds the app's API routes on disk, so access-control tests cover every
 * route that exists, including ones added after the test was written.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { WEB_DIR } from "../../scripts/test-env.mjs";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ApiRoute {
  /** Route pattern as on disk, e.g. `/api/admin/tables/[id]`. */
  pattern: string;
  /** Requestable path with a random UUID in every dynamic segment. */
  path: string;
  methods: HttpMethod[];
}

const PLACEHOLDER_ID = "00000000-0000-4000-8000-000000000000";
const METHOD_EXPORT = /export\s+(?:async\s+function|function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/g;

function routeFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) routeFiles(path, out);
    else if (entry.name === "route.ts") out.push(path);
  }
  return out;
}

/**
 * Every route below an app directory, with the methods it exports.
 *
 *   apiRoutes("app/api/admin")
 */
export function apiRoutes(appDir: string): ApiRoute[] {
  const root = join(WEB_DIR, appDir);
  return routeFiles(root)
    .map((file) => {
      const pattern =
        "/" + relative(join(WEB_DIR, "app"), join(file, "..")).split(sep).join("/");
      const source = readFileSync(file, "utf8");
      const methods = [...new Set([...source.matchAll(METHOD_EXPORT)].map((m) => m[1] as HttpMethod))];
      return {
        pattern,
        path: pattern.replace(/\[\.\.\.[^\]]+\]|\[[^\]]+\]/g, PLACEHOLDER_ID),
        methods,
      };
    })
    .sort((a, b) => a.pattern.localeCompare(b.pattern));
}

/** One entry per route and method, labelled `GET /api/admin/tables/[id]`. */
export function routeCalls(routes: ApiRoute[]): { label: string; method: HttpMethod; path: string }[] {
  return routes.flatMap((route) =>
    route.methods.map((method) => ({
      label: `${method} ${route.pattern}`,
      method,
      path: route.path,
    })),
  );
}
