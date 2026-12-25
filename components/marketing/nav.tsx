import Link from "next/link";
import { PlatzeoLogo } from "@/components/platzeo-logo";
import { AccountLink } from "./account-link";
import { MobileMenu } from "./mobile-menu";
import type { GuestLang } from "@/lib/guest-language";

const navItems = [
  { label: "Funktionen", href: "/features" },
  { label: "Integrationen", href: "/integrationen" },
  { label: "Preise", href: "/preise" },
  { label: "Dokumentation", href: "/dokumentation" },
];

/** What the guests' pages (the directory) show instead. */
function guestNav(lang: GuestLang) {
  const en = lang === "en";
  return {
    items: [
      { label: en ? "Find a table" : "Tisch finden", href: en ? "/restaurants?lang=en" : "/restaurants" },
      { label: en ? "My reservations" : "Meine Reservierungen", href: "/my" },
      { label: en ? "For restaurants" : "Für Restaurants", href: "/" },
    ],
    otherLanguage: en ? "Deutsch" : "English",
  };
}

/**
 * `overlay` is the home page variant: white, not sticky, sitting on top of
 * the hero photo. It is placed over the top of its positioned parent, so it
 * can stand before `<main>` in the document while the hero is the first
 * section inside it. Everywhere else the nav is a sticky white bar.
 *
 * `guest` is the variant for guests: their links and the other language, no
 * trial and no login. Those pages set no cookie: nothing asks for a session,
 * and nothing is loaded ahead, because the site's other pages answer with
 * the cookies of the login.
 */
export function MarketingNav({
  overlay = false,
  guest,
}: {
  overlay?: boolean;
  guest?: { lang: GuestLang; otherLanguage: string };
}) {
  const forGuests = guest ? guestNav(guest.lang) : null;
  const items = forGuests?.items ?? navItems;
  const language = guest && forGuests ? { label: forGuests.otherLanguage, href: guest.otherLanguage } : null;
  return (
    <header
      className={
        overlay
          ? "absolute inset-x-0 top-0 z-10 font-display text-white"
          : "sticky top-0 z-50 border-b border-[var(--color-surface-container)] bg-[var(--color-surface-container-lowest)] font-display text-[var(--color-on-surface-variant)]"
      }
    >
      <div className="marketing-gutter grid h-16 grid-cols-[1fr_auto] items-center gap-x-6 lg:h-20 lg:grid-cols-[auto_1fr] xl:gap-x-8 xl:grid-cols-3">
        <Link
          href="/"
          prefetch={guest ? false : undefined}
          aria-label="platzeo Startseite"
          className="flex min-h-11 items-center justify-self-start"
        >
          <PlatzeoLogo className={`h-8 w-auto lg:h-[38px] ${overlay ? "brightness-0 invert" : ""}`} />
        </Link>

        <div className="hidden items-center justify-between whitespace-nowrap font-medium lg:flex xl:col-span-2">
          <nav aria-label={guest?.lang === "en" ? "Main menu" : "Hauptmenü"} className="flex items-center gap-4 max-xl:ml-auto max-xl:mr-4 xl:gap-6 min-[1400px]:gap-8">
            {items.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                prefetch={guest ? false : undefined}
                className="py-2.5 transition-opacity hover:opacity-75"
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-4 xl:gap-6">
            {language ? (
              // A full page load: <html lang> is set by a script of the page.
              <a href={language.href} className="py-2.5 transition-opacity hover:opacity-75">
                {language.label}
              </a>
            ) : (
              <AccountLink className="py-2.5 transition-opacity hover:opacity-75" />
            )}
            {!overlay && !language && (
              <Link
                href="/signup"
                className="flex h-11 items-center rounded-md bg-[var(--color-primary)] px-4 font-bold xl:px-5 text-white transition-colors hover:bg-[var(--color-primary-hover)]"
              >
                Kostenlos testen
              </Link>
            )}
          </div>
        </div>

        <MobileMenu items={items} language={language} lang={guest?.lang} />
      </div>
    </header>
  );
}
