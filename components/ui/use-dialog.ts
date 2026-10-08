"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Open dialogs, oldest first. Only the one on top reacts to Escape and Tab.
const stack: object[] = [];

// ── Unsaved input and the browser (reload, Back) ────────────────────
//
// A dialog that has held unsaved input keeps one entry of its own in the
// session history, under the address of the page, until it closes. Back then
// lands on the page's own entry instead of leaving: the entry is put back
// and the dialog is asked to close, which asks first while there is unsaved
// input, as Escape does. When the dialog closes, its entry is taken away.
// (The entry stays while the dialog is open even if the input is emptied
// again: taking it away and putting it back with every keystroke would walk
// the history under the user's hands.)

const GUARD_KEY = "__platzeoDialog";
/** Dialogs that keep such an entry, oldest first. */
const guards: { id: string; close: () => void; dirty: () => boolean }[] = [];
/** History steps this module took itself; their `popstate` is not a Back by the user. */
let ownSteps = 0;

function guardOnTop(): string | null {
  try {
    const state: unknown = window.history.state;
    const id = state && typeof state === "object" ? (state as Record<string, unknown>)[GUARD_KEY] : null;
    return typeof id === "string" ? id : null;
  } catch {
    return null;
  }
}

function pushGuard(id: string): boolean {
  try {
    const state: unknown = window.history.state;
    window.history.pushState({ ...(state && typeof state === "object" ? state : {}), [GUARD_KEY]: id }, "");
    return true;
  } catch {
    // No session history (sandboxed frame): Escape and the buttons still ask.
    return false;
  }
}

function onPopState() {
  if (ownSteps > 0) {
    ownSteps--;
    return;
  }
  const top = guards[guards.length - 1];
  if (!top || guardOnTop() === top.id) return;
  // Back left the dialog's entry: stay on the page and close the dialog the
  // way Escape does.
  pushGuard(top.id);
  top.close();
}

function warnBeforeUnload(e: BeforeUnloadEvent) {
  if (!guards.some((g) => g.dirty())) return;
  e.preventDefault();
  // Legacy browsers need returnValue for the prompt to appear.
  e.returnValue = "";
}

function addGuard(id: string, close: () => void, dirty: () => boolean): () => void {
  const guard = { id, close, dirty };
  if (guards.length === 0) {
    window.addEventListener("popstate", onPopState);
    window.addEventListener("beforeunload", warnBeforeUnload);
  }
  guards.push(guard);
  const pushed = guardOnTop() === id || pushGuard(id);
  return () => {
    const i = guards.indexOf(guard);
    if (i >= 0) guards.splice(i, 1);
    if (guards.length === 0) {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("beforeunload", warnBeforeUnload);
    }
    // Take the entry away again, unless a navigation has already put another
    // page on top of it (a save that leads elsewhere).
    if (pushed && guardOnTop() === id) {
      ownSteps++;
      try {
        window.history.back();
      } catch {
        ownSteps--;
      }
    }
  };
}

/**
 * What a modal dialog owes the keyboard and screen readers, shared by Modal
 * and Drawer: focus moves into the dialog when it opens and back to where it
 * was when it closes, Tab stays inside, Escape closes. When `dirty` is set,
 * closing by Escape, backdrop or the close button first asks whether the
 * unsaved input may be discarded (`confirming`), so a slip of the finger
 * does not throw away a filled form. The same holds for the browser: Back
 * asks instead of leaving the page, and a reload or closing the tab gets the
 * browser's own warning (AC-219).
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

  // From the first unsaved input until the dialog closes (see above).
  const [guarded, setGuarded] = useState(false);
  if (guarded !== (open && (guarded || dirty))) setGuarded(open && (guarded || dirty));
  const guardId = useId();
  useEffect(() => {
    if (!open || !guarded) return;
    return addGuard(guardId, requestClose, () => dirtyRef.current);
  }, [open, guarded, guardId, requestClose]);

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
