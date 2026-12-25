"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Menu } from "lucide-react";
import { useAccess } from "@/components/access-provider";
import { entryForPath } from "@/lib/permissions/navigation";

/** Fired by the bar, heard by the sidebar (components/platform/sidebar.tsx). */
export const OPEN_PLATFORM_MENU_EVENT = "platzeo:open-platform-menu";

/**
 * The row of the menu button on a phone (PF-03). The button used to be fixed
 * over the page and lay over lists and forms while scrolling. This bar keeps
 * its own row at the top of the screen. The page's title appears beside the
 * button once the page's own heading has scrolled away, so it is never shown
 * twice; until then the bar says where one is. Hidden from md up, where the sidebar is always there.
 */
export function PlatformMobileBar() {
  const pathname = usePathname();
  const { overview } = useAccess();
  const area = overview.accountPermissions.includes("platform.restaurants.read") ? "Plattform" : "Organisation";
  const bar = useRef<HTMLDivElement>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [headingGone, setHeadingGone] = useState(false);

  useEffect(() => {
    // The observer reports the new page's heading at once.
    const column = bar.current?.parentElement;
    if (!column) return;
    let observer: IntersectionObserver | null = null;
    // The page renders after the bar; wait for its heading.
    const find = () => {
      const heading = column.querySelector<HTMLElement>("main h1, header h1, h1");
      if (!heading || observer) return;
      setTitle(heading.textContent?.trim() || entryForPath(pathname)?.label || null);
      observer = new IntersectionObserver(
        ([entry]) => setHeadingGone(!entry.isIntersecting && entry.boundingClientRect.top < 0),
        // The bar covers the top 56 px: a heading under it is gone too.
        { rootMargin: "-56px 0px 0px 0px" },
      );
      observer.observe(heading);
    };
    find();
    const watch = new MutationObserver(find);
    watch.observe(column, { childList: true, subtree: true });
    return () => {
      watch.disconnect();
      observer?.disconnect();
    };
  }, [pathname]);

  return (
    <div
      ref={bar}
      className="md:hidden sticky top-0 z-30 flex h-14 items-center gap-2 px-2 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]"
    >
      <button
        type="button"
        aria-label="Menü öffnen"
        onClick={() => window.dispatchEvent(new Event(OPEN_PLATFORM_MENU_EVENT))}
        className="w-11 h-11 flex-shrink-0 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)] transition-colors"
      >
        <Menu className="w-5 h-5" />
      </button>
      <p
        aria-hidden
        className={`min-w-0 truncate font-display text-base ${
          headingGone
            ? "font-semibold text-[var(--color-on-surface)]"
            : "text-[var(--color-on-surface-variant)]"
        }`}
      >
        {headingGone ? title : area}
      </p>
    </div>
  );
}
