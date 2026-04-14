/**
 * Apple PassKit Web Service — error log endpoint.
 *
 * Apple Wallet POSTs a JSON body of the form `{ logs: ["...", "..."] }` when a
 * pass update fails on-device. We log these server-side so phase-2 debugging
 * has a trail, and always return 200.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => null)) as { logs?: unknown } | null;
    const logs = Array.isArray(body?.logs) ? body!.logs : [];
    for (const line of logs) {
      console.warn("[apple-webservice] device log:", line);
    }
  } catch (err) {
    console.error("[apple-webservice] log endpoint error:", err);
  }
  return new Response(null, { status: 200 });
}
