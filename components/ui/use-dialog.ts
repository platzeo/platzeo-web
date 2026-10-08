"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Open dialogs, oldest first. Only the one on top reacts to Escape and Tab.
const stack: object[] = [];

/**
 * What a modal dialog owes the keyboard and screen readers, shared by Modal
 * and Drawer: focus moves into the dialog when it opens and back to where it
 * was when it closes, Tab stays inside, Escape closes. When `dirty` is set,
 * closing by Escape, backdrop or the close button first asks whether the
 * unsaved input may be discarded (`confirming`), so a slip of the finger
 * does not throw away a filled form.
 */
export function useDialog(open: boolean, onClose: () => void, dirty = false) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [confirming, setConfirming] = useState(false);
  const dirtyRef = useRef(dirty);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    dirtyRef.current = dirty;
    onCloseRef.current = onClose;
  });

  /** Close unless there is unsaved input; then ask first. */
  const requestClose = useCallback(() => {
    if (dirtyRef.current) setConfirming(true);
    else onCloseRef.current();
  }, []);

  const discard = useCallback(() => {
    setConfirming(false);
    onCloseRef.current();
  }, []);

  const keepEditing = useCallback(() => setConfirming(false), []);

  useEffect(() => {
    if (!open) return;
    const token = {};
    stack.push(token);
    const previous = document.activeElement as HTMLElement | null;

    // Focus the panel itself: the first field would open the keyboard on a
    // phone and scroll the dialog before anybody has read it.
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== token) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        requestClose();
        return;
      }
      if (e.key !== "Tab" || !panelRef.current) return;
      const items = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      );
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      const inside = !!active && panelRef.current.contains(active);
      if (e.shiftKey && (!inside || active === first || active === panelRef.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || active === last)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      const i = stack.indexOf(token);
      if (i >= 0) stack.splice(i, 1);
      if (previous && document.contains(previous)) previous.focus({ preventScroll: true });
      // The next time the dialog opens it starts without the question.
      setConfirming(false);
    };
  }, [open, requestClose]);

  return { panelRef, confirming: confirming && open, requestClose, discard, keepEditing };
}
