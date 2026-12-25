import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { trackingOf } from "@/lib/integrations/connections";
import { trackingSettings } from "@/lib/integrations/services";
import { FRAME_MESSAGE, FRAME_READY } from "@/lib/integrations/tracking-client";

const GOOGLE = "https://www.googletagmanager.com https://*.google-analytics.com https://analytics.google.com https://*.analytics.google.com";

/**
 * GET: the hidden frame of the booking page that runs Google's script
 * (lib/integrations/tracking-client.ts). The page opens it after the guest
 * said yes and tells it what happened. Its sandbox gives it no origin, also
 * when somebody opens the address on its own: it can read neither the page
 * around it nor cookies or storage of the restaurant's address.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [restaurant] = await db.select({ id: restaurants.id }).from(restaurants).where(eq(restaurants.slug, slug)).limit(1);
  const ga4 = restaurant && (await trackingOf(restaurant.id))?.ga4;
  // The id goes into a script: only one of the known form.
  if (!ga4 || !trackingSettings("ga4", ga4).ok) return new Response("Not found", { status: 404 });

  const nonce = randomBytes(16).toString("base64");
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Google Analytics</title>
<script nonce="${nonce}" async src="https://www.googletagmanager.com/gtag/js?id=${ga4.id}"></script>
<script nonce="${nonce}">
window.dataLayer = [];
function gtag() { dataLayer.push(arguments); }
gtag("consent", "default", { analytics_storage: "granted", ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" });
gtag("js", new Date());
var configured = false;
addEventListener("message", function (e) {
  var d = e.data;
  if (e.source !== parent || e.origin !== location.origin || !d || d.type !== "${FRAME_MESSAGE}") return;
  if (!configured) {
    configured = true;
    // No cookies in here: the page keeps the visitor id and hands it over.
    gtag("config", "${ga4.id}", {
      send_page_view: false, client_storage: "none", client_id: d.clientId, allow_google_signals: false, allow_ad_personalization_signals: false,
      page_location: d.page.address, page_title: d.page.title, page_referrer: d.page.referrer
    });
  }
  gtag("event", d.name, d.details);
});
parent.postMessage({ type: "${FRAME_READY}" }, "*");
</script></head><body></body></html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy":
        `sandbox allow-scripts; default-src 'none'; script-src 'nonce-${nonce}' https://www.googletagmanager.com; connect-src ${GOOGLE}; ` +
        `img-src ${GOOGLE}; frame-ancestors 'self'; base-uri 'none'; form-action 'none'`,
    },
  });
}
