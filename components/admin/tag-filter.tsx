"use client";

import { useEffect, useRef, useState } from "react";
import { Tag as TagIcon, X, Search } from "lucide-react";
import { useAdminStore } from "@/lib/store";
import { cn } from "@/lib/utils";

interface TagFilterProps {
  selectedTagIds: string[];
  onChange: (ids: string[]) => void;
  label?: string;
  placeholder?: string;
  compact?: boolean;
}

export function TagFilter({
  selectedTagIds,
  onChange,
  label = "Tags filtern",
  placeholder = "Tag suchen…",
  compact = false,
}: TagFilterProps) {
  const { tags } = useAdminStore();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [open]);

  const selected = tags.filter((t) => selectedTagIds.includes(t.id));
  const q = query.toLowerCase().trim();
  const suggestions = tags
    .filter((t) => !selectedTagIds.includes(t.id))
    .filter((t) => !q || t.name.toLowerCase().includes(q));

  function addTag(id: string) {
    if (selectedTagIds.includes(id)) return;
    onChange([...selectedTagIds, id]);
    setQuery("");
    setTimeout(() => inputRef.current?.focus(), 0);
  }

  function removeTag(id: string) {
    onChange(selectedTagIds.filter((x) => x !== id));
  }

  if (tags.length === 0) return null;

  return (
    <div className="flex flex-col gap-1" ref={ref}>
      <label
        className={cn(
          "font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] flex items-center gap-1.5",
          compact ? "text-[10px]" : "text-xs",
        )}
      >
        <TagIcon className="w-3 h-3" />
        {label}
      </label>

      <div className="relative">
        <div
          onClick={() => {
            setOpen(true);
            setTimeout(() => inputRef.current?.focus(), 0);
          }}
          className={cn(
            "flex flex-wrap items-center gap-1 px-2 py-1.5 rounded-md bg-[var(--color-surface-container)] cursor-text min-h-[32px]",
            open && "ring-1 ring-[var(--color-primary)]",
          )}
        >
          {selected.length === 0 && !open && (
            <span className="text-xs text-[var(--color-outline)] flex items-center gap-1.5">
              <Search className="w-3 h-3" />
              Tag auswählen…
            </span>
          )}
          {selected.map((t) => (
            <span
              key={t.id}
              className="inline-flex items-center gap-1 h-6 pl-2 pr-1 rounded-full bg-[var(--color-primary)]/10 text-[var(--color-primary)] text-xs font-medium"
            >
              {t.name}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  removeTag(t.id);
                }}
                className="w-4 h-4 rounded-full flex items-center justify-center hover:bg-[var(--color-primary)]/20"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            </span>
          ))}
          {open && (
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={selected.length === 0 ? placeholder : ""}
              className="flex-1 min-w-[60px] text-base pointer-fine:text-xs bg-transparent outline-none text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)]"
              onKeyDown={(e) => {
                if (e.key === "Enter" && suggestions[0]) {
                  e.preventDefault();
                  addTag(suggestions[0].id);
                }
                if (e.key === "Backspace" && !query && selected.length > 0) {
                  removeTag(selected[selected.length - 1].id);
                }
                if (e.key === "Escape") {
                  setOpen(false);
                  setQuery("");
                }
              }}
            />
          )}
        </div>

        {open && suggestions.length > 0 && (
          <div
            className="absolute left-0 right-0 top-full mt-1 z-50 bg-[var(--color-surface-container-lowest)] border border-[var(--color-surface-container-high)] rounded-lg shadow-lg overflow-hidden max-h-48 overflow-y-auto"
          >
            {suggestions.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => addTag(t.id)}
                className="w-full text-left px-3 py-1.5 text-xs hover:bg-[var(--color-surface-container)] transition-colors flex items-center gap-2"
              >
                <TagIcon className="w-3 h-3 text-[var(--color-outline)]" />
                {t.name}
              </button>
            ))}
          </div>
        )}

        {open && suggestions.length === 0 && query && (
          <div className="absolute left-0 right-0 top-full mt-1 z-50 bg-[var(--color-surface-container-lowest)] border border-[var(--color-surface-container-high)] rounded-lg shadow-lg px-3 py-2 text-xs text-[var(--color-outline)]">
            Kein Tag gefunden
          </div>
        )}
      </div>
    </div>
  );
}
