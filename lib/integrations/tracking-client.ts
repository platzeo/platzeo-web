/**
 * Statistics of the booking page, in the guest's browser. Nothing here runs
 * before the guest said yes (components/booking/statistics-consent.tsx).
 *
 * The three services learn the same three things: the page was seen, a time
 * was chosen, a table was booked, the last two with the party size. No name,
 * no address, and the address of the page without what is in its query.
 *
 * No script of theirs can read what the guest types:
 *  - Google has nothing but its script, so it runs in a hidden frame of its
 *    own (app/api/booking/[slug]/statistics-frame). The frame is sandboxed
 *    without an origin, so the browser refuses it this page, its storage and
 *    its cookies, and it is not told this page's address. Only the frame's
 *    policy allows a host of Google's;
 *  - Matomo has a documented HTTP interface, so a plain request is enough
 *    (https://developer.matomo.org/api-reference/tracking-api);
 *  - Meta documents the pixel as an image address
 *    (https://developers.facebook.com/documentation/meta-pixel/advanced).
 */
import type { TrackingConfig } from "./services";

export type StatisticsEvent = { name: "view" } | { name: "time" | "booked"; partySize: number | null; status?: string };

export const FRAME_MESSAGE = "platzeo:statistics";
export const FRAME_READY = "platzeo:statistics-ready";

/** The page's address without its query, except what names a campaign. */
export function pageAddress(href: string): string {
  const url = new URL(href);
  const kept = [...url.searchParams].filter(([key]) => /^(?:utm_[a-z_]+|gclid|fbclid|mtm_[a-z_]+)$/.test(key));
  url.search = new URLSearchParams(kept).toString();
  url.hash = "";
  return url.href;
}

/**
 * Google's visitor id. The frame cannot keep one, so it lives in the storage
 * of this page, made after the yes and removed with a no.
 */
const clientKey = (slug: string) => `platzeo:statistics-client:${slug}`;

function visitorId(slug: string): string {
  try {
    const saved = localStorage.getItem(clientKey(slug));
    if (saved && /^\d+\.\d+$/.test(saved)) return saved;
  } catch {
    // Private mode: a new visitor with every page.
  }
  const id = `${crypto.getRandomValues(new Uint32Array(1))[0]}.${Math.floor(Date.now() / 1000)}`;
  try {
    localStorage.setItem(clientKey(slug), id);
  } catch {
    // As above.
  }
  return id;
}

type Page = { address: string; title: string; referrer: string };

/** Where Matomo's tracker gets what; exported for the test. */
export function matomoRequest(config: { url: string; siteId: string }, page: Page, event: StatisticsEvent): { url: string; body: URLSearchParams } {
  const body = new URLSearchParams({ idsite: config.siteId, rec: "1", send_image: "0", url: page.address, rand: String(Math.random()).slice(2) });
  if (page.referrer) body.set("urlref", page.referrer);
  if (event.name === "view") {
    body.set("action_name", page.title);
  } else {
    body.set("ca", "1");
    body.set("e_c", "Reservierung");
    body.set("e_a", event.name === "time" ? "Uhrzeit gewählt" : "Reserviert");
    if (event.status) body.set("e_n", event.status);
    if (event.partySize) body.set("e_v", String(event.partySize));
  }
  return { url: `${config.url}matomo.php`, body };
}

const META_EVENTS = { view: "PageView", time: "InitiateCheckout", booked: "Schedule" } as const;

export function metaAddress(id: string, page: Page, event: StatisticsEvent): string {
  const query = new URLSearchParams({ id, ev: META_EVENTS[event.name], dl: page.address });
  if (page.referrer) query.set("rl", page.referrer);
  if (event.name !== "view") {
    if (event.partySize) query.set("cd[num_items]", String(event.partySize));
    if (event.status) query.set("cd[status]", event.status);
  }
  query.set("noscript", "1");
  return `https://www.facebook.com/tr?${query}`;
}

const GOOGLE_EVENTS = { view: "page_view", time: "reservation_time_chosen", booked: "reservation_booked" } as const;

export function startStatistics(config: TrackingConfig, slug: string): { send(event: StatisticsEvent): void; stop(forget: boolean): void } {
  let referrer = "";
  try {
    // Which site, not which page of it.
    const from = document.referrer ? new URL(document.referrer) : null;
    if (from && from.origin !== window.location.origin) referrer = `${from.origin}/`;
  } catch {
    // No usable address.
  }
  const page: Page = { address: pageAddress(window.location.href), title: document.title, referrer };

  let frame: HTMLIFrameElement | null = null;
  let waiting: object[] | null = [];
  function toFrame(message: object) {
    if (waiting) waiting.push(message);
    // "*": a sandboxed frame has no origin to name. The message goes to this one window.
    else frame?.contentWindow?.postMessage(message, "*");
  }
  function onReady(e: MessageEvent) {
    if (!frame || e.source !== frame.contentWindow || (e.data as { type?: unknown } | null)?.type !== FRAME_READY) return;
    const held = waiting ?? [];
    waiting = null;
    held.forEach(toFrame);
  }
  const clientId = config.ga4 ? visitorId(slug) : null;
  if (config.ga4) {
    window.addEventListener("message", onReady);
    frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.referrerPolicy = "no-referrer";
    frame.src = `/api/booking/${encodeURIComponent(slug)}/statistics-frame`;
    frame.title = "Google Analytics";
    frame.hidden = true;
    document.body.appendChild(frame);
  }

  return {
    send(event) {
      // Statistics never get in the way of a booking.
      try {
        if (config.ga4) {
          const details = event.name === "view" ? {} : { party_size: event.partySize ?? undefined, status: event.status };
          toFrame({ type: FRAME_MESSAGE, page, clientId, name: GOOGLE_EVENTS[event.name], details });
        }
        if (config.matomo) {
          const { url, body } = matomoRequest(config.matomo, page, event);
          void fetch(url, { method: "POST", mode: "no-cors", credentials: "omit", keepalive: true, referrerPolicy: "origin", body }).catch(() => {});
        }
        if (config.meta) {
          const image = new Image();
          image.referrerPolicy = "origin";
          image.src = metaAddress(config.meta.id, page, event);
        }
      } catch {
        // Not counted.
      }
    },
    stop(forget) {
      window.removeEventListener("message", onReady);
      frame?.remove();
      frame = null;
      if (!forget) return;
      try {
        localStorage.removeItem(clientKey(slug));
      } catch {
        // Nothing was kept.
      }
    },
  };
}
