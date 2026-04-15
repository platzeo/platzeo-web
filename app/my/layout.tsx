import Link from "next/link";
import { getGuestSession } from "@/lib/guest-auth";
import { LogoutButton } from "./_components/logout-button";
import { BottomNav } from "./_components/bottom-nav";

export const dynamic = "force-dynamic";

export default async function MyLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getGuestSession();
  const initials = session
    ? `${session.firstName[0]}${session.lastName[0]}`.toUpperCase()
    : null;

  return (
    <div className="min-h-screen bg-[var(--color-surface-container-lowest)] flex flex-col">
      <header className="sticky top-0 z-10 border-b border-[var(--color-surface-container)] bg-[var(--color-surface)]">
        <div className="max-w-3xl mx-auto px-4 h-14 flex items-center justify-between gap-4">
          <Link href="/my" className="shrink-0">
            <img
              src="/logos/platzeo-header.svg"
              alt="platzeo"
              className="h-7 w-auto"
            />
          </Link>

          {session ? (
            /* Desktop nav — hidden on mobile (bottom nav takes over) */
            <nav className="hidden sm:flex items-center gap-1">
              <Link
                href="/my"
                className="px-3 py-1.5 rounded-md text-sm text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-low)] transition-colors"
              >
                Meine Karten
              </Link>
              <Link
                href="/my/settings"
                className="px-3 py-1.5 rounded-md text-sm text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-low)] transition-colors"
              >
                Einstellungen
              </Link>
              <div className="ml-2 flex items-center gap-2 pl-2 border-l border-[var(--color-surface-container)]">
                <div className="w-7 h-7 rounded-full gradient-primary text-[var(--color-on-primary)] flex items-center justify-center text-xs font-semibold shrink-0 select-none">
                  {initials}
                </div>
                <LogoutButton />
              </div>
            </nav>
          ) : (
            <nav className="flex items-center gap-3 text-sm">
              <Link
                href="/my/login"
                className="px-3 py-1.5 rounded-md text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-low)] transition-colors"
              >
                Anmelden
              </Link>
              <Link
                href="/my/signup"
                className="gradient-primary text-[var(--color-on-primary)] px-4 py-1.5 rounded-md font-medium"
              >
                Registrieren
              </Link>
            </nav>
          )}
        </div>
      </header>

      {/* Extra bottom padding on mobile so content clears the fixed bottom nav */}
      <main className={`flex-1 ${session ? "pb-16 sm:pb-0" : ""}`}>
        {children}
      </main>

      {session && <BottomNav />}
    </div>
  );
}
