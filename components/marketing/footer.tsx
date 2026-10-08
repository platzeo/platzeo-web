import Link from "next/link";

const columns = [
  {
    heading: "Produkt",
    links: [
      { label: "Features", href: "/features" },
      { label: "Integrationen", href: "/integrationen" },
      { label: "Preise", href: "/preise" },
      { label: "Status", href: "/status" },
    ],
  },
  {
    heading: "Ressourcen",
    links: [
      { label: "Dokumentation", href: "/dokumentation" },
      { label: "API-Referenz", href: "/api-referenz" },
      { label: "WordPress-Plugin", href: "/wordpress-plugin" },
      { label: "Support", href: "/support" },
    ],
  },
];

const legalLinks = [
  { label: "Über uns", href: "/ueber-uns" },
  { label: "Datenschutz", href: "/datenschutz" },
  { label: "AGB", href: "/agb" },
  { label: "Impressum", href: "/impressum" },
];

export function MarketingFooter() {
  return (
    <footer className="marketing-gutter bg-[var(--color-inverse-surface)] pb-7 pt-14 font-display text-base text-[var(--color-inverse-on-surface-muted)] lg:pt-[72px]">
      <div className="grid grid-cols-2 gap-x-5 gap-y-9 lg:grid-cols-3 lg:gap-x-8">
        <div className="col-span-2 flex flex-col items-start gap-3.5 lg:col-span-1 lg:gap-[18px]">
          <Link href="/" aria-label="platzeo Startseite" className="flex min-h-11 items-center">
            <img
              src="/logos/platzeo-header.svg"
              alt="platzeo"
              className="h-9 w-auto brightness-0 invert lg:h-10"
            />
          </Link>
          <p className="max-w-[300px] leading-relaxed">
            Die moderne Reservierungsplattform für anspruchsvolle Gastronomen.
          </p>
        </div>

        {columns.map(({ heading, links }) => (
          <nav key={heading} aria-label={heading} className="flex flex-col items-start">
            <p className="mb-1.5 font-bold text-[var(--color-inverse-on-surface)]">
              {heading}
            </p>
            {links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="flex min-h-11 items-center transition-colors hover:text-[var(--color-inverse-on-surface)]"
              >
                {link.label}
              </Link>
            ))}
          </nav>
        ))}
      </div>

      <div className="mt-9 grid grid-cols-1 items-center gap-x-8 gap-y-2 border-t border-white/10 pt-3 text-[0.9375rem] lg:mt-12 lg:grid-cols-3 lg:pt-4">
        <p className="order-last lg:order-none">
          © 2026 platzeo.de. Alle Rechte vorbehalten.
        </p>
        <nav
          aria-label="Rechtliches"
          className="flex flex-wrap gap-x-6 lg:col-span-2 lg:gap-x-8"
        >
          {legalLinks.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="flex min-h-11 items-center transition-colors hover:text-[var(--color-inverse-on-surface)]"
            >
              {link.label}
            </Link>
          ))}
        </nav>
      </div>
    </footer>
  );
}
