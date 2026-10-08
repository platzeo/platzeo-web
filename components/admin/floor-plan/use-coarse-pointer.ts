"use client";

import { useSyncExternalStore } from "react";

const QUERY = "(pointer: coarse)";

function subscribe(onChange: () => void) {
  const mq = window.matchMedia(QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

/**
 * True on a device whose main pointer is a finger (phone, tablet). The floor
 * plan words its hints for touch there and offers buttons for what a mouse
 * does with a double click or the keyboard. Sizes are handled in CSS
 * (`pointer-coarse:`), so the first paint is right without this hook.
 */
export function useCoarsePointer(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(QUERY).matches,
    () => false,
  );
}
