import type { Metadata } from "next";
import Link from "next/link";
import { PlatzeoLogo } from "@/components/platzeo-logo";
import { getGuestSession } from "@/lib/guest-auth";
import { getLoyaltyStrings } from "@/lib/loyalty/guest-i18n";
import { LogoutButton } from "./_components/logout-button";
import { BottomNav } from "./_components/bottom-nav";
import { DocumentLang } from "./_components/document-lang";
import { ShellSync } from "./_components/shell-sync";
import { myLang } from "./_lib/lang";

export const dynamic = "force-dynamic";

// The account pages show personal data behind a login: nothing to index.
export const metadata: Metadata = {
  title: "platzeo",
  robots: { index: false, follow: false },
};

export default async function MyLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getGuestSession();
  const lang = await myLang(session?.id);
  const t = getLoyaltyStrings(lang).my;
  const initials = session
    ? `${session.firstName[0] ?? ""}${session.lastName[0] ?? ""}`.toUpperCase()
    : null;

  return (
    <div className="min-h-screen bg-[var(--color-surface)] flex flex-col" lang={lang}>
      {/* The root layout says lang="de"; an English page corrects the document. */}
      {lang !== "de" && (
        <script dangerouslySetInnerHTML={{ __html: `document.documentElement.lang=${JSON.stringify(lang)}` }} />
      )}
      {/* The script above runs once per page load; this follows a change in the settings. */}
      <DocumentLang lang={lang} />
      <ShellSync signedIn={session !== null} />
      <header className="sticky top-0 z-10 bg-[var(--color-surface-container-lowest)]">
        {/* Tighter below 640 px: logo, "Anmelden" and "Registrieren" have to
            fit a 320 px screen side by side. */}
        <div className="max-w-3xl mx-auto px-3 sm:px-4 h-14 flex items-center justify-between gap-2 sm:gap-4">
          <Link href="/my" className="shrink-0 inline-flex items-center pointer-coarse:min-h-11">
            <PlatzeoLogo className="h-6 sm:h-7 w-auto" />
          </Link>

          {session ? (
            /* Desktop nav - hidden on mobile (bottom nav takes over) */
            <nav className="hidden sm:flex items-center gap-1">
              <Link
                href="/my"
                className="px-3 py-2 pointer-coarse:min-h-11 inline-flex items-center rounded-md text-sm text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-low)] transition-colors"
              >
                {t.navCards}
              </Link>
              <Link
                href="/my/settings"
                className="px-3 py-2 pointer-coarse:min-h-11 inline-flex items-center rounded-md text-sm text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-low)] transition-colors"
              >
                {t.navSettings}
              </Link>
              <div className="ml-2 flex items-center gap-2 pl-2">
                <div
                  aria-hidden
                  className="w-7 h-7 rounded-full gradient-primary text-[var(--color-on-primary)] flex items-center justify-center text-xs font-semibold shrink-0 select-none"
                >
                  {initials}
                </div>
                <LogoutButton lang={lang} />
              </div>
            </nav>
          ) : (
            <nav className="flex items-center gap-1 sm:gap-2 text-sm whitespace-nowrap">
              <Link
                href="/my/login"
                className="px-2 sm:px-3 h-10 pointer-coarse:h-11 inline-flex items-center rounded-md text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-low)] transition-colors"
              >
                {t.login}
              </Link>
              <Link
                href="/my/signup"
                className="gradient-primary text-[var(--color-on-primary)] px-3 sm:px-4 h-10 pointer-coarse:h-11 inline-flex items-center rounded-md font-medium"
              >
                {t.register}
              </Link>
            </nav>
          )}
        </div>
      </header>

      {/* Extra bottom padding on mobile so content clears the fixed bottom nav */}
      <main className={`flex-1 ${session ? "pb-20 sm:pb-0" : ""}`}>{children}</main>

      {session && <BottomNav lang={lang} />}
    </div>
  );
}
