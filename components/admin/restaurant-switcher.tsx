"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Check, ChevronDown, Plus } from "lucide-react";
import { useAccess } from "@/components/access-provider";
import type { AccessOverview } from "@/lib/permissions/overview";
import { entryForPath, firstAdminPage, mayOpen } from "@/lib/permissions/navigation";
import { ADD_RESTAURANT_PATH, mayAddRestaurant } from "@/lib/organisation/landing";
import { cn } from "@/lib/utils";

/** From this many restaurants on, the list gets a search field. */
const SEARCH_FROM = 7;

const RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70";

/**
 * Switches the active restaurant (decision R3). Rendered in the admin
 * sidebar for people who can open more than one restaurant.
 *
 * A button opens the list; a restaurant is only switched to with Enter or a
 * click. (A plain select would switch, and reload the page, on every arrow
 * key.) Arrow keys, Home and End move through the list, Escape closes it.
 */
export function RestaurantSwitcher() {
  const { overview } = useAccess();
  const pathname = usePathname() ?? "/admin/dashboard";
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();

  const active = overview.restaurant?.id ?? "";
  const searchable = overview.restaurants.length >= SEARCH_FROM;

  const matches = useMemo(() => {
    const q = query.trim().toLocaleLowerCase("de-DE");
    if (!q) return overview.restaurants;
    return overview.restaurants.filter((r) =>
      `${r.name} ${r.city ?? ""}`.toLocaleLowerCase("de-DE").includes(q),
    );
  }, [overview.restaurants, query]);

  // Put the focus into the list when it opens: the search field if there is
  // one, otherwise the active restaurant.
  useEffect(() => {
    if (!open) return;
    const target =
      panel.current?.querySelector<HTMLElement>("input") ??
      panel.current?.querySelector<HTMLElement>("[aria-current='true']") ??
      panel.current?.querySelector<HTMLElement>("button");
    target?.focus();
  }, [open]);

  // Organisation owners can add a restaurant from here (decision B19). With
  // a single restaurant there is nothing to switch, only that entry.
  const addEntry = mayAddRestaurant(overview) ? (
    <Link
      href={ADD_RESTAURANT_PATH}
      className={cn(
        "flex items-center gap-2 rounded-md px-3 py-2 pointer-coarse:min-h-11 text-xs text-[var(--color-inverse-on-surface-muted)] hover:bg-white/5 hover:text-[var(--color-inverse-on-surface)] transition-colors",
        RING,
      )}
    >
      <Plus className="w-3.5 h-3.5 opacity-70" aria-hidden />
      Restaurant hinzufügen
    </Link>
  ) : null;

  if (overview.restaurants.length < 2) {
    return addEntry ? <div className="px-3 py-2 border-b border-white/5">{addEntry}</div> : null;
  }

  function close(returnFocus = true) {
    setOpen(false);
    setQuery("");
    if (returnFocus) toggle.current?.focus();
  }

  async function switchTo(restaurantId: string) {
    if (busy) return;
    if (restaurantId === active) {
      close();
      return;
    }
    setBusy(restaurantId);
    setError(null);
    try {
      const res = await fetch("/api/admin/me/restaurant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ restaurantId }),
      });
      const body = (await res.json().catch(() => null)) as (AccessOverview & { error?: string }) | null;
      if (!res.ok) {
        throw new Error(
          res.status === 404
            ? "Dieses Restaurant ist für Sie nicht mehr verfügbar. Bitte laden Sie die Seite neu."
            : "Der Wechsel hat nicht funktioniert. Bitte versuchen Sie es erneut.",
        );
      }
      // Stay in the same area if the role over there has it; otherwise go to
      // the first page that role may open. A full load either way: every
      // list on screen belongs to the old restaurant.
      const held = body?.permissions ?? [];
      const here = entryForPath(pathname);
      const stay = here && here.href.startsWith("/admin") && mayOpen(here, held);
      window.location.assign(stay ? here.href : firstAdminPage(held));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Der Wechsel hat nicht funktioniert.");
      setBusy(null);
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const items = Array.from(panel.current?.querySelectorAll<HTMLElement>("[data-restaurant]") ?? []);
    if (items.length === 0) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    // In the search field Home and End belong to the text.
    if (at === -1 && (e.key === "Home" || e.key === "End")) return;
    e.preventDefault();
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? items.length - 1
          : e.key === "ArrowDown"
            ? Math.min(items.length - 1, at + 1)
            : at <= 0
              ? -1
              : at - 1;
    if (next === -1) {
      (panel.current?.querySelector<HTMLElement>("input") ?? items[0]).focus();
    } else {
      items[next].focus();
    }
  }

  return (
    <div className="px-3 pt-3 pb-3 border-b border-white/5">
      <button
        ref={toggle}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => (open ? close() : setOpen(true))}
        className={cn(
          "w-full flex items-center justify-between gap-2 rounded-md bg-white/10 px-3 h-9 pointer-coarse:h-11 text-sm text-[var(--color-inverse-on-surface)] hover:bg-white/15 cursor-pointer",
          RING,
        )}
      >
        <span>Restaurant wechseln</span>
        <ChevronDown
          className={cn("w-4 h-4 opacity-70 transition-transform", open && "rotate-180")}
          aria-hidden
        />
      </button>

      {open && (
        <div
          id={panelId}
          ref={panel}
          onKeyDown={onKeyDown}
          onBlur={(e) => {
            // Close when the focus leaves the switcher altogether.
            const next = e.relatedTarget as Node | null;
            if (busy || !next) return;
            if (!panel.current?.contains(next) && next !== toggle.current) close(false);
          }}
          className="mt-2"
        >
          {searchable && (
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Restaurant suchen"
              aria-label="Restaurant suchen"
              className={cn(
                "mb-2 w-full h-9 rounded-md bg-white/10 px-3 text-sm text-[var(--color-inverse-on-surface)] placeholder:text-[var(--color-inverse-on-surface-muted)] outline-none",
                RING,
              )}
            />
          )}
          <ul aria-label="Ihre Restaurants" className="max-h-64 overflow-y-auto space-y-0.5 pr-0.5">
            {matches.map((r) => {
              const current = r.id === active;
              return (
                <li key={r.id}>
                  <button
                    type="button"
                    data-restaurant
                    aria-current={current ? "true" : undefined}
                    disabled={busy !== null}
                    onClick={() => switchTo(r.id)}
                    className={cn(
                      "w-full flex items-start gap-2 rounded-md px-3 py-2 text-left cursor-pointer transition-colors disabled:cursor-default",
                      current ? "bg-white/10" : "hover:bg-white/5",
                      busy !== null && busy !== r.id && "opacity-50",
                      RING,
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-sm leading-snug text-[var(--color-inverse-on-surface)]">
                        {r.name}
                      </span>
                      <span className="block break-words text-[11px] leading-snug text-[var(--color-inverse-on-surface-muted)]">
                        {busy === r.id
                          ? "Wird geöffnet …"
                          : [r.city, r.roleLabel, r.archived ? "archiviert" : null].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    {current && (
                      <Check className="mt-0.5 w-4 h-4 flex-shrink-0 text-[var(--color-inverse-on-surface)]" aria-label="aktiv" />
                    )}
                  </button>
                </li>
              );
            })}
            {matches.length === 0 && (
              <li className="px-3 py-2 text-xs text-[var(--color-inverse-on-surface-muted)]">
                Kein Restaurant mit diesem Namen.
              </li>
            )}
          </ul>
          {addEntry && <div className="mt-1">{addEntry}</div>}
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2 px-1 text-[11px] leading-snug text-[var(--color-error-container)]">
          {error}
        </p>
      )}
    </div>
  );
}
