import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { FoundingPartnerBanner } from "./founding-partner-banner";

const navItems = [
  { label: "Features", href: "/features" },
  { label: "Integrationen", href: "/integrationen" },
  { label: "Preise", href: "/preise" },
  { label: "Dokumentation", href: "/dokumentation" },
];

export function MarketingNav() {
  return (
    <header className="sticky top-0 z-50 bg-[var(--color-surface-container-lowest)]/90 backdrop-blur-md border-b border-[var(--color-surface-container)]">
      <FoundingPartnerBanner />
      <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
        <Link href="/" className="flex items-center">
          <img
            src="/logos/platzeo-header.svg"
            alt="platzeo"
            className="h-10 w-auto"
          />
        </Link>

        <nav className="hidden md:flex items-center gap-6">
          {navItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="text-sm text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] transition-colors"
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-3">
          <Link
            href="/admin"
            className="text-sm text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] transition-colors hidden sm:block"
          >
            Anmelden
          </Link>
          <Link
            href="/signup"
            className="gradient-primary text-white text-sm font-medium px-4 h-9 rounded-md flex items-center gap-1.5 hover:opacity-90 transition-opacity"
          >
            Kostenlos starten
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>
    </header>
  );
}
