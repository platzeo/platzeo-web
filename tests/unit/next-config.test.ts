/**
 * M-042 and S2CJ-1: what next.config.ts sends and allows.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { PROXY_BODY_LIMIT_BYTES } from "@/lib/body-limit";

const original = process.env.NODE_ENV;

async function loadConfig(nodeEnv: string) {
  vi.resetModules();
  vi.stubEnv("NODE_ENV", nodeEnv);
  return (await import("../../next.config")).default;
}

async function policies(nodeEnv: string): Promise<string[]> {
  const config = await loadConfig(nodeEnv);
  const rules = await config.headers!();
  return rules.flatMap((rule) => rule.headers.filter((h) => h.key === "Content-Security-Policy").map((h) => h.value));
}

afterEach(() => {
  vi.unstubAllEnvs();
  expect(process.env.NODE_ENV).toBe(original);
});

describe("the page policy", () => {
  it("allows no eval in production and keeps inline scripts", async () => {
    const all = await policies("production");
    const scripts = all.filter((p) => p.includes("script-src"));
    expect(scripts.length).toBeGreaterThanOrEqual(2);
    for (const policy of scripts) {
      expect(policy).toContain("script-src 'self' 'unsafe-inline';");
      expect(policy).not.toContain("unsafe-eval");
    }
  });

  it("keeps eval for the dev server, which needs it", async () => {
    const scripts = (await policies("development")).filter((p) => p.includes("script-src"));
    for (const policy of scripts) expect(policy).toContain("'unsafe-eval'");
  });

  it("sends no X-Powered-By", async () => {
    expect((await loadConfig("production")).poweredByHeader).toBe(false);
  });
});

describe("the largest body", () => {
  it("is the same number for Next's buffer and for the proxy's 413", async () => {
    const config = await loadConfig("production");
    expect(config.experimental?.proxyClientMaxBodySize).toBe(PROXY_BODY_LIMIT_BYTES);
  });
});
