"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

export type MenuItem =
  | { kind: "item"; label: string; icon?: React.ReactNode; shortcut?: string; onClick: () => void; danger?: boolean; disabled?: boolean }
  | { kind: "separator" }
  | { kind: "header"; label: string }
  | { kind: "submenu"; label: string; icon?: React.ReactNode; items: MenuItem[] };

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

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (!ref.current) return;
      if (!ref.current.contains(e.target as Node)) onClose();
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  // Reposition if it would clip the viewport.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const overflowX = rect.right - window.innerWidth;
    const overflowY = rect.bottom - window.innerHeight;
    if (overflowX > 0) el.style.left = `${x - overflowX - 8}px`;
    if (overflowY > 0) el.style.top = `${y - overflowY - 8}px`;
  }, [x, y]);

  return (
    <div
      ref={ref}
      role="menu"
      className="fixed z-50 min-w-[200px] rounded-lg border border-[var(--color-outline-variant)] bg-[var(--color-surface-container-highest)] py-1 shadow-lg"
      style={{ left: x, top: y }}
    >
      {items.map((it, i) => <RenderItem key={i} item={it} onClose={onClose} />)}
    </div>
  );
}

function RenderItem({ item, onClose }: { item: MenuItem; onClose: () => void }) {
  if (item.kind === "separator") {
    return <div className="my-1 h-px bg-[var(--color-outline-variant)]/40" />;
  }
  if (item.kind === "header") {
    return (
      <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]/70">
        {item.label}
      </div>
    );
  }
  if (item.kind === "submenu") {
    return (
      <div className="relative group">
        <div className="flex items-center justify-between gap-3 px-3 h-7 text-xs text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)] cursor-default">
          <span className="flex items-center gap-2">
            {item.icon}
            {item.label}
          </span>
          <span>›</span>
        </div>
        <div className="absolute left-full top-0 ml-0.5 hidden group-hover:block min-w-[200px] rounded-lg border border-[var(--color-outline-variant)] bg-[var(--color-surface-container-highest)] py-1 shadow-lg">
          {item.items.map((it, i) => <RenderItem key={i} item={it} onClose={onClose} />)}
        </div>
      </div>
    );
  }
  return (
    <button
      role="menuitem"
      disabled={item.disabled}
      onClick={() => { item.onClick(); onClose(); }}
      className={cn(
        "w-full flex items-center justify-between gap-3 px-3 h-7 text-xs text-left",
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
