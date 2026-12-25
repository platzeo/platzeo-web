/** The description of the public API names what exists, no more and no less. */
import { describe, expect, it } from "vitest";
import { V1_ERRORS } from "@/lib/api-v1-error-codes";
import { V1_ENDPOINTS, openApiDocument } from "@/lib/api-v1-openapi";
import { ROUTE_MANIFEST } from "@/lib/permissions/route-manifest";

const asRoute = (path: string) => `/api/v1${path.replace(/\{(\w+)\}/g, "[$1]")}`;

describe("OpenAPI", () => {
  it("lists every endpoint of /api/v1 with its permission", () => {
    const described = V1_ENDPOINTS.map((e) => `${e.method} ${asRoute(e.path)} ${e.scope}`).sort();
    const real = ROUTE_MANIFEST.filter((r) => r.api).map(
      (r) => `${r.method} ${r.path} ${r.access.kind === "permission" ? r.access.anyOf.join(",") : r.access.kind}`,
    );
    expect(described).toEqual(real.sort());
  });

  it("gives every operation a name of its own", () => {
    const doc = openApiDocument({ payments: true }) as { paths: Record<string, Record<string, { operationId: string }>> };
    const ids = Object.values(doc.paths).flatMap((methods) => Object.values(methods).map((m) => m.operationId));
    expect(new Set(ids).size).toBe(V1_ENDPOINTS.length);
  });

  it("has every error code of an endpoint in the table of the reference page", () => {
    const explained = new Set(V1_ERRORS.flatMap((e) => e.code.split(", ")));
    const missing = V1_ENDPOINTS.flatMap((e) => e.errors ?? []).filter((code) => !explained.has(code));
    expect(missing).toEqual([]);
  });

  it("says nothing about payments where guests cannot pay", () => {
    const about = /"payment|keepPayment|GUARANTEE_REQUIRED|RESERVATION_LOCKED/;
    expect(JSON.stringify(openApiDocument({ payments: true }))).toMatch(about);
    expect(JSON.stringify(openApiDocument({ payments: false }))).not.toMatch(about);
  });
});
