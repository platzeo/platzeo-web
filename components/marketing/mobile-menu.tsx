"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Menu, X } from "lucide-react";
import { TRIAL_DAYS } from "@/lib/billing/plans";

export function MobileMenu({
  items,
}: {
  items: { label: string; href: string }[];
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open]);

  return (
    <div className="justify-self-end lg:hidden">
      <button
        type="button"
        aria-label="Menü öffnen"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="-mr-2.5 flex h-11 w-11 items-center justify-center"
      >
        <Menu className="w-6 h-6" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Menü"
          className="fixed inset-0 z-[60] flex flex-col overflow-y-auto bg-[var(--color-surface-container-lowest)] font-display text-[var(--color-on-surface)]"
        >
          <div className="marketing-gutter flex h-16 flex-shrink-0 items-center justify-between">
            <Link href="/" onClick={() => setOpen(false)}>
              <img
                src="/logos/platzeo-header.svg"
                alt="platzeo"
                className="h-8 w-auto"
              />
            </Link>
            <button
              type="button"
              aria-label="Menü schließen"
              onClick={() => setOpen(false)}
              className="-mr-2.5 flex h-11 w-11 items-center justify-center"
            >
              <X className="w-6 h-6" />
            </button>
          </div>

          <nav className="marketing-gutter flex flex-1 flex-col pt-6">
            {items.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setOpen(false)}
                className="py-3 text-2xl font-bold tracking-[-0.02em]"
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="marketing-gutter flex flex-col gap-1 pb-8 pt-6">
            <Link
              href="/signup"
              onClick={() => setOpen(false)}
              className="flex min-h-14 items-center justify-center rounded-md bg-[var(--color-primary)] text-lg font-bold text-white"
            >
              {TRIAL_DAYS} Tage kostenlos testen
            </Link>
            <Link
              href="/admin"
              onClick={() => setOpen(false)}
              className="flex min-h-12 items-center justify-center text-lg font-medium"
            >
              Anmelden
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
