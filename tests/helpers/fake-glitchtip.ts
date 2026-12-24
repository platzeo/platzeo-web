/**
 * A stand-in for GlitchTip on the port ERROR_REPORT_DSN names
 * (scripts/test-env.mjs): takes envelopes as the Sentry protocol describes
 * them and keeps the reports.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Report } from "@/lib/error-report/scrub";
import { FAKE_GLITCHTIP_PORT } from "./env";

export interface FakeGlitchtip {
  dsn: string;
  reports: Report[];
  /** Everything that was received, word for word. */
  raw: string[];
  /** The first report that fits, as soon as it is there. */
  waitFor(fits: (report: Report) => boolean, timeoutMs?: number): Promise<Report>;
  close(): Promise<void>;
}

/** `port` 0 takes any free one, for tests that send from their own process. */
export async function startFakeGlitchtip(port: number = FAKE_GLITCHTIP_PORT): Promise<FakeGlitchtip> {
  const reports: Report[] = [];
  const raw: string[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const known = req.url === "/api/7/envelope/" && /sentry_key=test-only-key/.test(String(req.headers["x-sentry-auth"]));
      if (known) {
        raw.push(body);
        const [, item, payload] = body.split("\n");
        if (JSON.parse(item).type === "event") reports.push(JSON.parse(payload) as Report);
      }
      res.writeHead(known ? 200 : 403, { "Content-Type": "application/json" }).end("{}");
    });
  });
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(port, "127.0.0.1", resolve));
  const at = (server.address() as AddressInfo).port;
  return {
    dsn: `http://test-only-key@127.0.0.1:${at}/7`,
    reports,
    raw,
    async waitFor(fits, timeoutMs = 5_000) {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const found = reports.find(fits);
        if (found) return found;
        if (Date.now() > deadline) throw new Error(`No such report. Received: ${JSON.stringify(reports.map((r) => [r.tags, r.exception.values.at(-1)]))}`);
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
