/**
 * A stand-in for seven.io on the port SEVEN_API_URL names
 * (scripts/test-env.mjs): takes texts as docs.seven.io describes it, keeps
 * them, and signs delivery reports the way seven.io does. No test ever sends
 * a real one.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import http from "node:http";
import { FAKE_SEVEN_PORT, FAKE_SEVEN_SIGNING_KEY, TEST_ORIGIN } from "./env";
import { request } from "./http";

export type FakeText = { id: string; to: string; from: string; text: string; foreign_id: string };

export async function startFakeSeven() {
  const texts: FakeText[] = [];
  /**
   * What the next calls get, "100" when empty: a return code, "drop" (the
   * text is taken, the connection breaks before the answer) or
   * "report:NOTDELIVERED" (the report comes before the answer).
   */
  const answers: string[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => (body += chunk));
    req.on("end", async () => {
      res.setHeader("Content-Type", "application/json");
      if (req.method !== "POST" || req.url !== "/api/sms" || req.headers["x-api-key"] !== "test-only-seven-key") {
        res.end(JSON.stringify("900"));
        return;
      }
      const code = answers.shift() ?? "100";
      const taken = code === "drop" || code.startsWith("report:");
      if (code !== "100" && !taken) {
        res.end(JSON.stringify({ success: code, messages: [] }));
        return;
      }
      const text = { id: String(77_000_000 + texts.length), ...(JSON.parse(body) as Omit<FakeText, "id">) };
      texts.push(text);
      if (code === "drop") {
        req.socket.destroy();
        return;
      }
      if (taken) await report(text, code.slice("report:".length));
      const message = { id: text.id, sender: text.from, recipient: text.to, text: text.text, encoding: "gsm", parts: 1, price: 0.075, success: true, error: null, error_text: null };
      res.end(JSON.stringify({ success: "100", total_price: 0.075, balance: 100, debug: "false", sms_type: "direct", messages: [message] }));
    });
  });
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(FAKE_SEVEN_PORT, "127.0.0.1", resolve));
  type Forge = { key?: string; at?: number };
  /** What became of a text, as seven.io reports it: body and signed headers. */
  function reportOf(text: FakeText, status: string, forge: Forge = {}) {
    const body = JSON.stringify({
      webhook_event: "dlr",
      webhook_timestamp: new Date().toISOString(),
      data: { msg_id: text.id, status, timestamp: `${Date.now() / 1000}`, foreign_id: text.foreign_id },
    });
    const at = String(forge.at ?? Math.floor(Date.now() / 1000));
    const nonce = randomBytes(16).toString("hex");
    const toSign = [at, nonce, "POST", `${TEST_ORIGIN}/api/sms/report`, createHash("md5").update(body).digest("hex")].join("\n");
    const signature = createHmac("sha256", forge.key ?? FAKE_SEVEN_SIGNING_KEY).update(toSign).digest("hex");
    return { method: "POST", body, headers: { "Content-Type": "application/json", "X-Timestamp": at, "X-Nonce": nonce, "X-Signature": signature } };
  }
  const report = (text: FakeText, status: string, forge?: Forge) => request("/api/sms/report", reportOf(text, status, forge));
  return {
    report,
    reportOf,
    texts,
    answers,
    /** The texts to one number, "4915112345678". */
    to: (number: string) => texts.filter((t) => t.to === number),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
