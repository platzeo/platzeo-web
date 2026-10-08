"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Keeps unsaved edits from being lost by a click.
 *
 * Reload and closing the tab are covered by `beforeunload` (the browser asks
 * with its own box). Links inside the admin never fire that event: the
 * sidebar swapped the page at once and the edit was gone. While `dirty` is
 * true, a click on a link to another page is held back and reported as
 * `pendingHref`; the page shows its own question and then calls `leave()` or
 * `stay()`.
 */
/**
 * Sent on `window` when a click on a link was held back. The link's own click
 * handler does not run then, so a menu that closes itself on a click stayed
 * open behind the question (S2PP-2). The menus listen for this and close.
 */
export const NAVIGATION_HELD_EVENT = "platzeo:navigation-held";

export function useUnsavedChanges(dirty: boolean) {
  const router = useRouter();
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  // Set while leave() navigates, so the click guard lets that one through.
  const leavingRef = useRef(false);

  useEffect(() => {
    if (!dirty) return;

    function warn(e: BeforeUnloadEvent) {
      if (leavingRef.current) return;
      e.preventDefault();
      // Legacy browsers need returnValue for the prompt to appear.
      e.returnValue = "";
    }

    function onClick(e: MouseEvent) {
      if (leavingRef.current || e.defaultPrevented) return;
      // New tab, download and the like do not leave this page.
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const target = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!(target instanceof HTMLAnchorElement)) return;
      if (target.target && target.target !== "_self") return;
      if (target.hasAttribute("download")) return;
      let url: URL;
      try {
        url = new URL(target.href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return; // beforeunload asks
      const here = window.location;
      if (url.pathname === here.pathname && url.search === here.search) return; // #anchor
      e.preventDefault();
      e.stopPropagation();
      window.dispatchEvent(new Event(NAVIGATION_HELD_EVENT));
      setPendingHref(url.pathname + url.search + url.hash);
    }

    window.addEventListener("beforeunload", warn);
    // Capture phase: before the router's own click handling sees the event.
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty]);

  const stay = useCallback(() => setPendingHref(null), []);

  const leave = useCallback(() => {
    const href = pendingHref;
    if (!href) return;
    leavingRef.current = true;
    setPendingHref(null);
    router.push(href);
  }, [pendingHref, router]);

  return { pendingHref, stay, leave };
}
