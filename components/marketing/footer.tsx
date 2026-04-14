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
      { label: "API Referenz", href: "/api-referenz" },
      { label: "WordPress Plugin", href: "/wordpress-plugin" },
      { label: "Support", href: "/support" },
    ],
  },
  {
    heading: "Unternehmen",
    links: [
      { label: "Über uns", href: "/ueber-uns" },
      { label: "Datenschutz", href: "/datenschutz" },
      { label: "AGB", href: "/agb" },
      { label: "Impressum", href: "/impressum" },
    ],
  },
];

export function MarketingFooter() {
  return (
    <footer className="bg-[var(--color-inverse-surface)] py-14">
      <div className="max-w-6xl mx-auto px-6">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-8 mb-12">
          <div className="col-span-2 md:col-span-1 space-y-4">
            <Link href="/" className="flex items-center gap-2.5">
              <img
                src="/logos/platzeo-icon-white.svg"
                alt="platzeo"
                className="h-18 w-auto"
              />
              <span className="font-display text-xl font-semibold text-[var(--color-inverse-on-surface)]">
                platzeo.de
              </span>
            </Link>
            <p className="text-xs text-[var(--color-inverse-on-surface-muted)] leading-relaxed">
              Die moderne Reservierungsplattform für anspruchsvolle Gastronomen.
            </p>
          </div>

          {columns.map(({ heading, links }) => (
            <div key={heading}>
              <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--color-inverse-on-surface-muted)] mb-4">
                {heading}
              </p>
              <ul className="space-y-2.5">
                {links.map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      className="text-sm text-[var(--color-inverse-on-surface-muted)] hover:text-[var(--color-inverse-on-surface)] transition-colors"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="border-t border-white/5 pt-6 flex flex-col sm:flex-row items-center justify-between gap-3">
          <p className="text-xs text-[var(--color-inverse-on-surface-muted)]">
            © 2026 platzeo.de - Alle Rechte vorbehalten.
          </p>
          <div className="flex items-center gap-2 text-xs text-[var(--color-inverse-on-surface-muted)]">
            <span>Entwickelt mit</span>
            <Link
              href="/admin"
              className="hover:text-[var(--color-inverse-on-surface)] transition-colors underline underline-offset-2"
            >
              platzeo.de Admin →
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
