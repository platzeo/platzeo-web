"use client";

import { useSyncExternalStore } from "react";

const QUERY = "(pointer: coarse)";
/** Below Tailwind's `sm`. */
const PHONE = "(max-width: 639.98px)";

const subscribeTo = (query: string) => (onChange: () => void) => {
  const mq = window.matchMedia(query);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
};
const subscribe = subscribeTo(QUERY);
const subscribeWidth = subscribeTo(PHONE);

/** True while the window is as narrow as a phone. */
export function usePhoneWidth(): boolean {
  return useSyncExternalStore(
    subscribeWidth,
    () => window.matchMedia(PHONE).matches,
    () => false,
  );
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
