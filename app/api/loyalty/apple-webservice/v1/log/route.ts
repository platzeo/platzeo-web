/**
 * Apple PassKit Web Service - error log endpoint.
 *
 * Apple Wallet POSTs a JSON body of the form `{ logs: ["...", "..."] }` when a
 * pass update fails on-device. We log these server-side so phase-2 debugging
 * has a trail, and always return 200.
 *
 * Anyone can call this, so what reaches the server log is bounded: a body of
 * at most 16 kB, at most 20 lines of 300 characters, without control
 * characters (a line break in a "log line" would forge log entries).
 */
const MAX_BODY_BYTES = 16 * 1024;
const MAX_LINES = 20;
const MAX_LINE_LENGTH = 300;
/** Serials, tokens and the ids of phones, which these lines like to name. */
const LONG_ID = /[\w-]{20,}/g;

export async function POST(req: Request) {
  try {
    const declared = Number(req.headers.get("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      return new Response(null, { status: 200 });
    }
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) return new Response(null, { status: 200 });

    let body: { logs?: unknown } | null = null;
    try {
      body = JSON.parse(text) as { logs?: unknown } | null;
    } catch {
      body = null;
    }
    const logs = Array.isArray(body?.logs) ? body.logs : [];
    for (const line of logs.slice(0, MAX_LINES)) {
      if (typeof line !== "string") continue;
      const clean = line.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(LONG_ID, "…").slice(0, MAX_LINE_LENGTH);
      console.warn("[apple-webservice] device log:", clean);
    }
  } catch (err) {
    console.error("[apple-webservice] log endpoint error:", err);
  }
  return new Response(null, { status: 200 });
}
