"use client";

import { useEffect, useRef } from "react";
import { Check, X } from "lucide-react";

const WIDTH = 240;

/**
 * The text field for a label on the plan, placed where the label stands.
 * Enter or the check mark saves, Escape or the cross cancels. Leaving the
 * field saves as well, like the inline forms for areas and tags elsewhere.
 */
export function LabelEditor({
  left,
  top,
  boundsW,
  boundsH,
  value,
  onChange,
  onSave,
  onCancel,
}: {
  /** Where the label stands, in pixels of the canvas. */
  left: number;
  top: number;
  boundsW: number;
  boundsH: number;
  value: string;
  onChange: (text: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  // Saving or cancelling removes the field, and a field that is removed
  // while it has the focus may still report a blur: act once.
  const doneRef = useRef(false);
  const finish = (action: () => void) => {
    if (doneRef.current) return;
    doneRef.current = true;
    action();
  };
  const rootRef = useRef<HTMLDivElement>(null);
  const saveRef = useRef(onSave);
  useEffect(() => {
    saveRef.current = onSave;
  });
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
    // A press anywhere else ends the editing like leaving the field does.
    // (A finger on the canvas does not move the focus, so no blur comes.)
    function onPress(e: PointerEvent) {
      if (rootRef.current?.contains(e.target as Node)) return;
      if (doneRef.current) return;
      doneRef.current = true;
      saveRef.current();
    }
    document.addEventListener("pointerdown", onPress, true);
    return () => document.removeEventListener("pointerdown", onPress, true);
  }, []);

  // Keep the field on the canvas, also for a label near its edge.
  const width = Math.min(WIDTH, Math.max(160, boundsW - 16));
  const x = Math.max(8, Math.min(left - width / 2, boundsW - width - 8));
  const y = Math.max(8, Math.min(top - 22, boundsH - 76));
  // The buttons must not take the focus away, or leaving the field would
  // save before "cancel" is heard.
  const keepFocus = (e: React.PointerEvent | React.MouseEvent) => e.preventDefault();

  return (
    <div
      ref={rootRef}
      className="absolute z-40 rounded-md bg-[var(--color-surface-container-lowest)] border border-[var(--color-outline-variant)] shadow-lg p-1.5"
      style={{ left: x, top: y, width }}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <div className="flex items-center gap-1">
        <input
          ref={inputRef}
          type="text"
          value={value}
          maxLength={60}
          aria-label="Beschriftung"
          placeholder="Beschriftung"
          enterKeyHint="done"
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => finish(onSave)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              finish(onSave);
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              finish(onCancel);
            }
          }}
          className="flex-1 min-w-0 h-8 pointer-coarse:h-11 px-2 rounded-md text-sm pointer-coarse:text-base text-[var(--color-on-surface)] bg-[var(--color-surface-container-lowest)] border border-[var(--color-outline-variant)] focus:border-[var(--color-primary)] focus:outline-none"
        />
        <button
          type="button"
          onPointerDown={keepFocus}
          onMouseDown={keepFocus}
          onClick={() => finish(onSave)}
          title="Speichern"
          aria-label="Beschriftung speichern"
          className="w-8 h-8 pointer-coarse:w-11 pointer-coarse:h-11 flex-shrink-0 rounded-md flex items-center justify-center text-[var(--color-primary)] hover:bg-[var(--color-primary)]/10"
        >
          <Check className="w-4 h-4" />
        </button>
        <button
          type="button"
          onPointerDown={keepFocus}
          onMouseDown={keepFocus}
          onClick={() => finish(onCancel)}
          title="Abbrechen"
          aria-label="Abbrechen"
          className="w-8 h-8 pointer-coarse:w-11 pointer-coarse:h-11 flex-shrink-0 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <p className="mt-1 px-1 text-[11px] text-[var(--color-on-surface-variant)] pointer-coarse:hidden">
        Enter speichert · Esc bricht ab
      </p>
    </div>
  );
}
