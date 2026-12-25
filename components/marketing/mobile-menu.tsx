"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Menu, X } from "lucide-react";
import { PlatzeoLogo } from "@/components/platzeo-logo";
import { TRIAL_DAYS } from "@/lib/billing/plans";
import { AccountLink } from "./account-link";

/** Tailwind's `lg`: from here on the desktop navigation is shown instead. */
const DESKTOP_QUERY = "(min-width: 1024px)";

export function MobileMenu({
  items,
  language = null,
  lang = "de",
}: {
  items: { label: string; href: string }[];
  /** On the guests' pages: the other language, in place of trial and login. */
  language?: { label: string; href: string } | null;
  lang?: "de" | "en";
}) {
  const words =
    lang === "en"
      ? { open: "Open menu", close: "Close menu", menu: "Menu", main: "Main menu" }
      : { open: "Menü öffnen", close: "Menü schließen", menu: "Menü", main: "Hauptmenü" };
  const [open, setOpen] = useState(false);
  const openButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  // Only a menu that was open hands the focus back to its button.
  const wasOpen = useRef(false);

  useEffect(() => {
    if (!open) {
      if (wasOpen.current) openButton.current?.focus();
      wasOpen.current = false;
      return;
    }
    wasOpen.current = true;
    closeButton.current?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        return;
      }
      if (e.key !== "Tab" || !dialog.current) return;
      // Keep the focus inside the dialog: it covers the whole page.
      const focusable = dialog.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled])");
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !dialog.current.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !dialog.current.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };

    // Rotating a tablet or widening the window can cross into the desktop
    // layout, where the menu is hidden: close it, or the page stays locked.
    const desktop = window.matchMedia(DESKTOP_QUERY);
    const onDesktop = () => {
      if (desktop.matches) setOpen(false);
    };

    document.addEventListener("keydown", onKey);
    desktop.addEventListener("change", onDesktop);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      desktop.removeEventListener("change", onDesktop);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  return (
    <div className="justify-self-end lg:hidden">
      <button
        ref={openButton}
        type="button"
        aria-label={words.open}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="-mr-2.5 flex h-11 w-11 items-center justify-center"
      >
        <Menu className="w-6 h-6" aria-hidden="true" />
      </button>

      {open && (
        <div
          ref={dialog}
          role="dialog"
          aria-modal="true"
          aria-label={words.menu}
          className="fixed inset-0 z-[60] flex flex-col overflow-y-auto bg-[var(--color-surface-container-lowest)] font-display text-[var(--color-on-surface)]"
        >
          <div className="marketing-gutter flex h-16 flex-shrink-0 items-center justify-between">
            <Link
              href="/"
              prefetch={language ? false : undefined}
              aria-label="platzeo Startseite"
              onClick={() => setOpen(false)}
              className="flex min-h-11 items-center"
            >
              <PlatzeoLogo className="h-8 w-auto" />
            </Link>
            <button
              ref={closeButton}
              type="button"
              aria-label={words.close}
              onClick={() => setOpen(false)}
              className="-mr-2.5 flex h-11 w-11 items-center justify-center"
            >
              <X className="w-6 h-6" aria-hidden="true" />
            </button>
          </div>

          <nav aria-label={words.main} className="marketing-gutter flex flex-1 flex-col pt-6">
            {items.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                prefetch={language ? false : undefined}
                onClick={() => setOpen(false)}
                className="py-3 text-2xl font-bold tracking-[-0.02em]"
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="marketing-gutter flex flex-col gap-1 pb-8 pt-6">
            {language ? (
              <a href={language.href} className="flex min-h-12 items-center text-lg font-medium">
                {language.label}
              </a>
            ) : (
              <>
                <Link
                  href="/signup"
                  onClick={() => setOpen(false)}
                  className="flex min-h-14 items-center justify-center rounded-md bg-[var(--color-primary)] text-lg font-bold text-white"
                >
                  {TRIAL_DAYS} Tage kostenlos testen
                </Link>
                <AccountLink
                  onClick={() => setOpen(false)}
                  className="flex min-h-12 items-center justify-center text-lg font-medium"
                />
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
