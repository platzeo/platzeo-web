"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export type MenuItem =
  | { kind: "item"; label: string; icon?: React.ReactNode; shortcut?: string; onClick: () => void; danger?: boolean; disabled?: boolean }
  | { kind: "separator" }
  | { kind: "header"; label: string }
  | { kind: "submenu"; label: string; icon?: React.ReactNode; items: MenuItem[] };

// Rows are 28 px for a mouse and 44 px for a finger.
const ROW = "h-7 pointer-coarse:h-11 text-xs pointer-coarse:text-sm";

export function ContextMenu({
  x,
  y,
  items,
  onClose,
}: {
  x: number;
  y: number;
  items: MenuItem[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Which submenu is open. One at a time; opened by a click or tap, so it
  // also works where nothing hovers.
  const [openSub, setOpenSub] = useState<number | null>(null);

  useEffect(() => {
    // `pointerdown`, not `mousedown`: after a long press the browser sends a
    // late mousedown for the finger that opened the menu, which would close
    // it again at once.
    function onDoc(e: PointerEvent) {
      if (!ref.current) return;
      if (!ref.current.contains(e.target as Node)) onClose();
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("pointerdown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  // Keep the menu inside the window, also after a submenu made it taller.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    const rect = el.getBoundingClientRect();
    const overflowX = rect.right - window.innerWidth;
    const overflowY = rect.bottom - window.innerHeight;
    if (overflowX > 0) el.style.left = `${Math.max(8, x - overflowX - 8)}px`;
    if (overflowY > 0) el.style.top = `${Math.max(8, y - overflowY - 8)}px`;
  }, [x, y, openSub]);

  return (
    <div
      ref={ref}
      role="menu"
      className="fixed z-50 min-w-[200px] max-w-[calc(100vw-16px)] max-h-[calc(100dvh-16px)] overflow-y-auto rounded-lg border border-[var(--color-outline-variant)] bg-[var(--color-surface-container-highest)] py-1 shadow-lg"
      style={{ left: x, top: y }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((it, i) => (
        <RenderItem
          key={i}
          item={it}
          onClose={onClose}
          open={openSub === i}
          onToggle={() => setOpenSub((cur) => (cur === i ? null : i))}
        />
      ))}
    </div>
  );
}

function RenderItem({
  item,
  onClose,
  open = false,
  onToggle,
}: {
  item: MenuItem;
  onClose: () => void;
  open?: boolean;
  onToggle?: () => void;
}) {
  if (item.kind === "separator") {
    return <div className="my-1 h-px bg-[var(--color-outline-variant)]/40" />;
  }
  if (item.kind === "header") {
    return (
      <div className="px-3 py-1 text-xs font-semibold text-[var(--color-on-surface-variant)]">
        {item.label}
      </div>
    );
  }
  if (item.kind === "submenu") {
    // The entries open in place, below their row: a fly-out to the side has
    // no room on a phone and needs a pointer that can hover.
    return (
      <div>
        <button
          type="button"
          role="menuitem"
          aria-expanded={open}
          onClick={onToggle}
          className={cn(
            ROW,
            "w-full flex items-center justify-between gap-3 px-3 text-left text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)]",
          )}
        >
          <span className="flex items-center gap-2">
            {item.icon}
            {item.label}
          </span>
          <span aria-hidden className={cn("transition-transform", open && "rotate-90")}>›</span>
        </button>
        {open && (
          <div className="pl-3 pb-1 bg-[var(--color-surface-container-high)]/40">
            {item.items.map((it, i) => <RenderItem key={i} item={it} onClose={onClose} />)}
          </div>
        )}
      </div>
    );
  }
  return (
    <button
      type="button"
      role="menuitem"
      disabled={item.disabled}
      onClick={() => { item.onClick(); onClose(); }}
      className={cn(
        ROW,
        "w-full flex items-center justify-between gap-3 px-3 text-left",
        item.disabled
          ? "text-[var(--color-on-surface-variant)]/40 cursor-not-allowed"
          : item.danger
          ? "text-[var(--color-error)] hover:bg-[var(--color-error-container)]"
          : "text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)]",
      )}
    >
      <span className="flex items-center gap-2">
        {item.icon}
        {item.label}
      </span>
      {item.shortcut && (
        <span className="text-[10px] text-[var(--color-on-surface-variant)]/60 tabular-nums">
          {item.shortcut}
        </span>
      )}
    </button>
  );
}
