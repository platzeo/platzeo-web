"use client";

import { useEffect } from "react";

interface EmbedBridgeProps {
  /** Echoed in every message. Left out by the notice for an unknown
   *  restaurant, which cannot see the query: the id is then read from the
   *  address, trimmed and cut like app/[slug]/embed/page.tsx does it. */
  widgetId?: string;
  /** The restaurant's slug, for the loader's events. The notice for an unknown address has none. */
  slug?: string;
  /** False when the frame shows no form (booking closed, unknown
   *  restaurant): no step is announced then. */
  hasForm?: boolean;
  /** Language and title of the frame, for the loader's `title` attribute.
   *  Left out: taken from the document. */
  lang?: "de" | "en";
  title?: string;
  /** What a seamless frame without a fixed theme was drawn as (EmbedLook in
   *  ./options.ts). Null or left out: the frame takes no word about the page. */
  backdropGuess?: "light" | "own" | null;
}

const ID_MAX = 64;
/** A height is reported once nothing has changed for this long. */
const SETTLE_MS = 60;
/** How long the first height, and a smaller one, wait for the form to finish loading. */
const FIRST_HEIGHT_CAP_MS = 2000;
const SMALLER_HEIGHT_CAP_MS = 1000;
/** Safety net for everything no observer reports (see below). */
const POLL_MS = 500;
/** What the form shows while it waits for the server: its spinner, and the
 *  calendar while a month reloads (components/booking/booking-form.tsx). */
const BUSY_SELECTOR = '.animate-spin, [aria-busy="true"]';

function idFromAddress(): string {
  const id = new URLSearchParams(window.location.search).get("id")?.trim();
  return id ? id.slice(0, ID_MAX) : "default";
}

function post(id: string, type: string, extra?: Record<string, unknown>) {
  if (!window.parent) return;
  window.parent.postMessage({ type, id, ...extra }, "*");
}

/**
 * Talks to the page around the frame through postMessage (the loader
 * public/widget.js, the WordPress plugin, or the website's own code):
 *
 *   platzeo:ready              { lang, title, slug }   once, first
 *   platzeo:resize             { height }
 *   platzeo:step-changed       { step, partySize }
 *   platzeo:booking-confirmed  { status, partySize }   confirmed | pending | unverified
 *   platzeo:escape             {}                Escape pressed in the frame and
 *                                                not used by the form itself
 *
 * and takes one message from it:
 *
 *   platzeo:backdrop           { backdrop }      light | dark | unknown
 */
export function EmbedBridge({ widgetId, slug, hasForm = true, lang, title, backdropGuess = null }: EmbedBridgeProps) {
  // Height of the content, reported whenever it changes.
  useEffect(() => {
    const id = widgetId ?? idFromAddress();
    let sent = 0;
    let waitingSince: number | null = null;
    let lastChange = performance.now();
    let timer: ReturnType<typeof setTimeout> | null = null;

    function send(height: number) {
      sent = height;
      waitingSince = null;
      post(id, "platzeo:resize", { height });
    }

    function check() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      // The height of the content, not of the document: the document is
      // never shorter than the frame, so a frame that had grown for a long
      // step kept that height (and its empty space) for good.
      // Reading it makes the browser lay the page out, also while it has
      // paused rendering for a frame that is not on screen.
      const content = document.querySelector<HTMLElement>(".platzeo-booking-embed");
      const height = Math.ceil(content?.getBoundingClientRect().height ?? document.documentElement.scrollHeight);
      // 0: the frame is not displayed (a closed tab of the website).
      if (height <= 0 || height === sent) {
        waitingSince = null;
        return;
      }
      // More content: at once, or it would be cut off or scroll in the frame.
      if (sent > 0 && height > sent) {
        send(height);
        return;
      }
      // The first height and a smaller one wait until the page has settled:
      // while it loads, the form goes from the server's markup to a spinner
      // to the calendar, and each of them used to move the website around
      // the frame (560, 1161, 706, 1105 px within half a second).
      const now = performance.now();
      waitingSince ??= now;
      const busy = !!content?.querySelector(BUSY_SELECTOR);
      const settled = now - lastChange >= SETTLE_MS;
      const cap = sent > 0 ? SMALLER_HEIGHT_CAP_MS : FIRST_HEIGHT_CAP_MS;
      if ((settled && !busy) || now - waitingSince >= cap) {
        send(height);
        return;
      }
      timer = setTimeout(check, SETTLE_MS);
    }

    function changed() {
      lastChange = performance.now();
      check();
    }

    changed();

    // Timers and a measurement after every change of the page, not
    // requestAnimationFrame and not ResizeObserver alone: Chromium runs
    // neither in a frame of another site that is outside the window. A
    // widget further down the page kept its first height until the guest
    // scrolled to it, and the page then moved under them.
    const mutations = new MutationObserver(changed);
    mutations.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });

    const resizes = new ResizeObserver(changed);
    resizes.observe(document.body);
    const content = document.querySelector(".platzeo-booking-embed");
    if (content) resizes.observe(content);

    // Fonts and images change the height without changing the page.
    window.addEventListener("load", changed);
    window.addEventListener("resize", changed);
    document.addEventListener("load", changed, true);
    document.fonts?.ready.then(changed).catch(() => {});
    const poll = setInterval(check, POLL_MS);

    return () => {
      mutations.disconnect();
      resizes.disconnect();
      window.removeEventListener("load", changed);
      window.removeEventListener("resize", changed);
      document.removeEventListener("load", changed, true);
      clearInterval(poll);
      if (timer) clearTimeout(timer);
    };
  }, [widgetId]);

  // Language and title for the loader, then the events of the booking form.
  useEffect(() => {
    const id = widgetId ?? idFromAddress();
    const pageLang = lang ?? (document.documentElement.lang === "en" ? "en" : "de");
    post(id, "platzeo:ready", { lang: pageLang, title: title ?? document.title, slug });

    function handleBookingConfirmed(e: Event) {
      const { status, partySize } = (e as CustomEvent).detail ?? {};
      post(id, "platzeo:booking-confirmed", { status: typeof status === "string" ? status : "confirmed", partySize });
    }

    function handleStepChanged(e: Event) {
      const detail = (e as CustomEvent).detail;
      post(id, "platzeo:step-changed", { step: detail?.step, partySize: detail?.partySize });
    }

    window.addEventListener("platzeo:booking-confirmed", handleBookingConfirmed);
    window.addEventListener("platzeo:step-changed", handleStepChanged);
    // The form announces its first step before this listener exists. A page
    // without a form has no step: a website's statistics counted a started
    // booking for every visitor of a restaurant that takes none online.
    if (hasForm) post(id, "platzeo:step-changed", { step: "datetime" });

    return () => {
      window.removeEventListener("platzeo:booking-confirmed", handleBookingConfirmed);
      window.removeEventListener("platzeo:step-changed", handleStepChanged);
    };
  }, [widgetId, slug, hasForm, lang, title]);

  // Escape inside the frame never reaches the website: an overlay around the
  // frame (the WordPress plugin's) could not close on it while the guest was
  // in the form. The frame says so, unless something of its own used the key
  // (a dialog of the form, an open list).
  useEffect(() => {
    if (window.parent === window) return;
    const id = widgetId ?? idFromAddress();
    function handleKey(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"], [aria-modal="true"], [aria-expanded="true"]')) return;
      post(id, "platzeo:escape");
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [widgetId]);

  // A seamless frame whose address names no light or dark theme was drawn on
  // a guess. public/widget.js sees the page and says what is behind the
  // frame; when the guess does not fit, the frame loads itself once more
  // with the theme spelled out. After that the address is explicit, the
  // guess is null and nothing listens any more.
  useEffect(() => {
    if (!backdropGuess || window.parent === window) return;
    function handleBackdrop(e: MessageEvent) {
      if (e.source !== window.parent) return;
      const data = e.data as { type?: unknown; backdrop?: unknown } | null;
      if (!data || typeof data !== "object" || data.type !== "platzeo:backdrop") return;
      const url = new URL(window.location.href);
      if (data.backdrop === "light" || data.backdrop === "dark") {
        if (data.backdrop === "light" && backdropGuess === "light") return;
        url.searchParams.set("theme", data.backdrop);
      } else if (data.backdrop === "unknown") {
        // Nobody can tell what is behind the frame: its own background.
        if (backdropGuess === "own") return;
        url.searchParams.delete("seamless");
      } else {
        return;
      }
      window.removeEventListener("message", handleBackdrop);
      window.location.replace(url.href);
    }
    window.addEventListener("message", handleBackdrop);
    return () => window.removeEventListener("message", handleBackdrop);
  }, [backdropGuess]);

  return null;
}
