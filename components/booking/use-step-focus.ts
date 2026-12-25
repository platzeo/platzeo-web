"use client";

import { useEffect, useRef } from "react";

/**
 * Puts the focus on the heading of a form when its step changes. The button
 * that was pressed is gone by then, and with it the place of a keyboard or a
 * screen reader. Not on the first render: a page that opens leaves the focus
 * where the browser puts it.
 *
 * The heading needs `tabIndex={-1}`. It is brought into view, because a new
 * step begins above the button that led to it.
 */
export function useStepFocus<T extends HTMLElement>(step: string | null) {
  const heading = useRef<T>(null);
  const before = useRef(step);
  useEffect(() => {
    if (before.current === step) return;
    before.current = step;
    const el = heading.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    // Inside a frame on another website the frame is as high as its content
    // and the website decides where it is scrolled to.
    if (window.parent === window && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: "start" });
  }, [step]);
  return heading;
}

/** Puts the focus on the first field a form marked as wrong, once React has marked it. */
export function focusFirstProblem(form: HTMLElement | null) {
  requestAnimationFrame(() => form?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
}
