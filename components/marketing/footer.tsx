import Link from "next/link";
import { PlatzeoLogo } from "@/components/platzeo-logo";
import { SUPPORT_PHONE } from "./site";
import { siteFacts } from "./site-facts";

const columns = [
  {
    heading: "Produkt",
    links: [
      { label: "Funktionen", href: "/features" },
      { label: "Integrationen", href: "/integrationen" },
      { label: "Preise", href: "/preise" },
      { label: "Zu platzeo wechseln", href: "/wechseln" },
      { label: "Status", href: "https://status.platzeo.de/" },
    ],
  },
  {
    heading: "Ressourcen",
    links: [
      { label: "Dokumentation", href: "/dokumentation" },
      { label: "API-Referenz", href: "/api-referenz" },
      { label: "WordPress-Plugin", href: "/wordpress-plugin" },
      { label: "Support", href: "/support" },
      { label: "Tisch finden", href: "/restaurants" },
    ],
  },
];

const contactClass =
  "flex min-h-11 items-center transition-colors hover:text-[var(--color-inverse-on-surface)]";

const legalLinks = [
  { label: "Über uns", href: "/ueber-uns" },
  { label: "Datenschutz", href: "/datenschutz" },
  { label: "AGB", href: "/agb" },
  { label: "Impressum", href: "/impressum" },
];

// The guests' pages come in English as well; the pages behind the links
// are German.
const ENGLISH: Record<string, string> = {
  Produkt: "Product",
  Funktionen: "Features",
  Integrationen: "Integrations",
  Preise: "Prices",
  "Zu platzeo wechseln": "Switch to platzeo",
  Ressourcen: "Resources",
  Dokumentation: "Documentation",
  "API-Referenz": "API reference",
  "WordPress-Plugin": "WordPress plugin",
  "Tisch finden": "Find a table",
  "Über uns": "About us",
  Datenschutz: "Privacy",
  AGB: "Terms",
  Impressum: "Imprint",
  Rechtliches: "Legal",
  "platzeo Startseite": "platzeo home page",
  "© 2026 platzeo.de. Alle Rechte vorbehalten.": "© 2026 platzeo.de. All rights reserved.",
};

/** `lang` is given by the guests' pages, which load nothing ahead (see MarketingNav). */
export async function MarketingFooter({ lang }: { lang?: "de" | "en" }) {
  const { directory } = await siteFacts();
  const prefetch = lang ? false : undefined;
  const t = (text: string) => (lang === "en" ? (ENGLISH[text] ?? text) : text);
  return (
    <footer className="marketing-gutter bg-[var(--color-inverse-surface)] pb-7 pt-14 font-display text-base text-[var(--color-inverse-on-surface-muted)] lg:pt-[72px]">
      <div className="grid grid-cols-2 gap-x-5 gap-y-9 lg:grid-cols-3 lg:gap-x-8">
        <div className="col-span-2 flex flex-col items-start gap-3.5 lg:col-span-1 lg:gap-[18px]">
          <Link href="/" prefetch={prefetch} aria-label={t("platzeo Startseite")} className="flex min-h-11 items-center">
            <PlatzeoLogo className="h-9 w-auto brightness-0 invert lg:h-10" />
          </Link>
          <div className="flex flex-col items-start">
            <a href={SUPPORT_PHONE.href} className={contactClass}>
              {SUPPORT_PHONE.text}
            </a>
            <a href="mailto:support@platzeo.de" className={contactClass}>
              support@platzeo.de
            </a>
          </div>
        </div>

        {columns.map(({ heading, links }) => (
          <nav key={heading} aria-label={t(heading)} className="flex flex-col items-start">
            <p className="mb-1.5 font-bold text-[var(--color-inverse-on-surface)]">
              {t(heading)}
            </p>
            {links.filter((link) => directory || link.href !== "/restaurants").map((link) => (
              <Link
                key={link.href}
                href={link.href}
                prefetch={prefetch}
                className="flex min-h-11 items-center transition-colors hover:text-[var(--color-inverse-on-surface)]"
              >
                {t(link.label)}
              </Link>
            ))}
          </nav>
        ))}
      </div>

      <div className="mt-9 grid grid-cols-1 items-center gap-x-8 gap-y-2 border-t border-white/10 pt-3 text-[0.9375rem] lg:mt-12 lg:grid-cols-3 lg:pt-4">
        <p className="order-last lg:order-none">
          {t("© 2026 platzeo.de. Alle Rechte vorbehalten.")}
        </p>
        <nav
          aria-label={t("Rechtliches")}
          className="flex flex-wrap gap-x-6 lg:col-span-2 lg:gap-x-8"
        >
          {legalLinks.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              prefetch={prefetch}
              className="flex min-h-11 items-center transition-colors hover:text-[var(--color-inverse-on-surface)]"
            >
              {t(link.label)}
            </Link>
          ))}
        </nav>
      </div>
    </footer>
  );
}
