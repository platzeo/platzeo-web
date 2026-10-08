import Link from "next/link";
import { PlatzeoLogo } from "@/components/platzeo-logo";
import { MobileMenu } from "./mobile-menu";

const navItems = [
  { label: "Features", href: "/features" },
  { label: "Integrationen", href: "/integrationen" },
  { label: "Preise", href: "/preise" },
  { label: "Dokumentation", href: "/dokumentation" },
];

/**
 * `overlay` is the home page variant: white, not sticky, sitting on top of
 * the hero photo. It is placed over the top of its positioned parent, so it
 * can stand before `<main>` in the document while the hero is the first
 * section inside it. Everywhere else the nav is a sticky white bar.
 */
export function MarketingNav({ overlay = false }: { overlay?: boolean }) {
  return (
    <header
      className={
        overlay
          ? "absolute inset-x-0 top-0 z-10 font-display text-white"
          : "sticky top-0 z-50 border-b border-[var(--color-surface-container)] bg-[var(--color-surface-container-lowest)] font-display text-[var(--color-on-surface-variant)]"
      }
    >
      <div className="marketing-gutter grid h-16 grid-cols-[1fr_auto] items-center gap-x-8 lg:h-20 lg:grid-cols-3">
        <Link
          href="/"
          aria-label="platzeo Startseite"
          className="flex min-h-11 items-center justify-self-start"
        >
          <PlatzeoLogo className={`h-8 w-auto lg:h-[38px] ${overlay ? "brightness-0 invert" : ""}`} />
        </Link>

        <div className="hidden items-center justify-between font-medium lg:col-span-2 lg:flex">
          <nav aria-label="Hauptmenü" className="flex items-center gap-8">
            {navItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="py-2.5 transition-opacity hover:opacity-75"
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-6">
            <Link
              href="/admin"
              className="py-2.5 transition-opacity hover:opacity-75"
            >
              Anmelden
            </Link>
            {!overlay && (
              <Link
                href="/signup"
                className="flex h-11 items-center rounded-md bg-[var(--color-primary)] px-5 font-bold text-white transition-colors hover:bg-[var(--color-primary-hover)]"
              >
                Kostenlos testen
              </Link>
            )}
          </div>
        </div>

        <MobileMenu items={navItems} />
      </div>
    </header>
  );
}
