"use client";

// Ties the steps of something on a guest page to the browser's Back button.
//
// The booking form has three steps, the dialogs for events and activities
// are open or closed. Without this, Back left the page from any of them and
// took what the guest had typed along. A component says how deep it is
// (`depth`: 0 = the page as it loads, 1 = one step in, …) and this hook
// keeps that many entries in the session history, all under the address of
// the page:
//
//   - going deeper adds an entry,
//   - Back (and Forward) call `onDepth` with the depth of the entry reached,
//   - going back on the page itself (a "Zurück" button, closing a dialog,
//     the booking being sent) takes the entries away again, so the history
//     never holds more than the guest sees.
//
// Inside the embed the entries belong to the frame: Back walks the steps of
// the form first and leaves the website around it alone until the form is
// back at its first step.

import { useEffect, useRef } from "react";

function readState(): Record<string, unknown> {
  try {
    const state: unknown = window.history.state;
    return state && typeof state === "object" ? (state as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The depth the current history entry stands for (0 when it has none). */
export function historyDepth(key: string): number {
  if (typeof window === "undefined") return 0;
  const value = readState()[key];
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 0;
}

/**
 * @param depth    how many steps in the component is right now
 * @param onDepth  Back or Forward reached an entry of another depth. Return
 *                 `false` to refuse it (Forward into a step that is not
 *                 filled in); the history then returns to where it was.
 * @param key      name of the entry in `history.state`, one per component
 * @param enabled  `false` leaves the history alone (admin preview, or while
 *                 a form is still being restored after a reload)
 */
export function useHistoryDepth(
  depth: number,
  onDepth: (depth: number) => boolean | void,
  key: string,
  enabled = true,
): void {
  const depthRef = useRef(depth);
  const onDepthRef = useRef(onDepth);
  useEffect(() => {
    depthRef.current = depth;
    onDepthRef.current = onDepth;
  });

  useEffect(() => {
    if (!enabled) return;
    try {
      const current = historyDepth(key);
      if (depth > current) {
        for (let d = current + 1; d <= depth; d++) {
          window.history.pushState({ ...readState(), [key]: d }, "");
        }
      } else if (depth < current) {
        window.history.go(depth - current);
      }
    } catch {
      // No session history (sandboxed frame): the buttons on the page work.
    }
  }, [depth, key, enabled]);

  useEffect(() => {
    if (!enabled) return;
    function onPop() {
      const reached = historyDepth(key);
      if (reached === depthRef.current) return;
      if (onDepthRef.current(reached) === false) {
        try {
          window.history.go(depthRef.current - reached);
        } catch {
          /* nothing to return to */
        }
      }
    }
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [key, enabled]);
}
