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
//
// Taking entries away means stepping the history back, and the history of a
// tab is one list for the page, every frame in it and every component here.
// A step back undoes whatever was added last. So the hook steps back only
// when the entries it wants to drop are provably the last ones; a second
// widget on the page, a link inside the website or another dialog may have
// added theirs since (finding V2G-103: "Zurück" in one form threw the other
// form back, or swallowed the website's own entry). Otherwise it leaves the
// history alone and writes the new depth into its current entry; the
// entries it could not remove are marked as old and do nothing when Back
// reaches them.

import { useEffect, useRef } from "react";

function readState(): Record<string, unknown> {
  try {
    const state: unknown = window.history.state;
    return state && typeof state === "object" ? (state as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function wholeNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

/** The depth the current history entry stands for (0 when it has none). */
export function historyDepth(key: string): number {
  if (typeof window === "undefined") return 0;
  const value = wholeNumber(readState()[key]);
  return value && value > 0 ? value : 0;
}

// What an entry of ours carries besides its depth:
//   <key>:p  its place in the tab's history (0 = oldest), noted when added
//   <key>:r  how many entries directly below it, itself included, are ours
//   <key>:g  the generation; entries of an older one are left-overs
const placeKey = (key: string) => `${key}:p`;
const runKey = (key: string) => `${key}:r`;
const generationKey = (key: string) => `${key}:g`;

/** Browsers keep at most this many entries per tab. */
const HISTORY_LIMIT = 50;

type NavigationLike = { entries?: () => unknown[]; currentEntry?: { index?: number } | null };

/**
 * How many entries of this document lie ahead of the current one (left
 * there by a step back). Null where the browser cannot say.
 */
function ownEntriesAhead(): number | null {
  try {
    const navigation = (window as unknown as { navigation?: NavigationLike }).navigation;
    const entries = navigation?.entries?.();
    const index = navigation?.currentEntry?.index;
    if (!entries || typeof index !== "number" || index < 0 || index >= entries.length) return null;
    return entries.length - 1 - index;
  } catch {
    return null;
  }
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
  // The generation of the entries that count; null until the first look.
  const generationRef = useRef<number | null>(null);
  // After our own step back the entries ahead are ours, as long as nothing
  // was added: the length of the history then, and the places they cover.
  const aheadRef = useRef<{ length: number; from: number; to: number } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    try {
      const state = readState();
      if (generationRef.current === null) generationRef.current = wholeNumber(state[generationKey(key)]) ?? 0;
      const current = historyDepth(key);
      if (depth > current) {
        for (let d = current + 1; d <= depth; d++) {
          const before = readState();
          const placeBefore = wholeNumber(before[placeKey(key)]);
          const runBefore = wholeNumber(before[runKey(key)]) ?? 0;
          window.history.pushState({ ...before, [key]: d, [generationKey(key)]: generationRef.current }, "");
          // The new entry is the last one of the tab now.
          const place = window.history.length - 1;
          const run = placeBefore !== null && placeBefore === place - 1 ? runBefore + 1 : 1;
          window.history.replaceState({ ...readState(), [placeKey(key)]: place, [runKey(key)]: run }, "");
          aheadRef.current = { length: window.history.length, from: place - run + 1, to: place };
        }
      } else if (depth < current) {
        const steps = current - depth;
        const place = wholeNumber(state[placeKey(key)]);
        const run = wholeNumber(state[runKey(key)]) ?? 0;
        // Entries above ours: none, or only our own from an earlier step back.
        const length = window.history.length;
        let nothingForeignAbove = false;
        // A full history drops its oldest entry with every new one, and the
        // places noted no longer hold: nothing can be proved then.
        if (place !== null && place < length && length < HISTORY_LIMIT) {
          const above = length - 1 - place;
          const ahead = ownEntriesAhead();
          const remembered = aheadRef.current;
          nothingForeignAbove =
            above === 0 ||
            (ahead !== null
              ? ahead === above
              : !!remembered && remembered.length === length && place >= remembered.from && place <= remembered.to);
        }
        if (nothingForeignAbove && run >= steps) {
          window.history.go(-steps);
        } else {
          // Somebody else's entry is on top, or lies between ours: the
          // history stays as it is. This entry now stands for the new
          // depth, and what is left of ours below it is old.
          generationRef.current = (generationRef.current ?? 0) + 1;
          aheadRef.current = null;
          const next: Record<string, unknown> = { ...state, [generationKey(key)]: generationRef.current, [runKey(key)]: 0 };
          if (depth > 0) next[key] = depth;
          else delete next[key];
          window.history.replaceState(next, "");
        }
      }
    } catch {
      // No session history (sandboxed frame): the buttons on the page work.
    }
  }, [depth, key, enabled]);

  useEffect(() => {
    if (!enabled) return;
    function onPop() {
      const state = readState();
      const reached = historyDepth(key);
      // A left-over of an older generation: it stands for nothing any more.
      // It takes the current depth, so the next look at it finds no change.
      const generation = wholeNumber(state[generationKey(key)]) ?? 0;
      if (reached > 0 && generationRef.current !== null && generation !== generationRef.current) {
        try {
          const next: Record<string, unknown> = { ...state, [generationKey(key)]: generationRef.current, [runKey(key)]: 0 };
          if (depthRef.current > 0) next[key] = depthRef.current;
          else delete next[key];
          window.history.replaceState(next, "");
        } catch {
          /* the entry stays as it is */
        }
        return;
      }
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
