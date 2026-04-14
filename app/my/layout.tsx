import Link from "next/link";
import { getGuestSession } from "@/lib/guest-auth";
import { LogoutButton } from "./_components/logout-button";

export const dynamic = "force-dynamic";

// Route-protection is enforced at the proxy layer (see proxy.ts) which knows
// the request pathname reliably. This layout just renders the chrome and
// decides header state based on whether a session cookie is present.
export default async function MyLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getGuestSession();

  return (
    <div className="min-h-screen bg-[var(--color-surface-container-lowest)] flex flex-col">
      <header className="border-b border-[var(--color-surface-container)] bg-[var(--color-surface)]">
        <div className="max-w-5xl mx-auto px-4 h-14 flex items-center justify-between">
          <Link href="/my" className="flex items-center gap-2">
            <img
              src="/logos/platzeo-header.svg"
              alt="platzeo"
              className="h-7 w-auto"
            />
          </Link>
          {session ? (
            <nav className="flex items-center gap-2 sm:gap-4 text-sm">
              <Link
                href="/my"
                className="px-2 py-1 text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] transition-colors"
              >
                Meine Karten
              </Link>
              <Link
                href="/my/settings"
                className="px-2 py-1 text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] transition-colors"
              >
                Einstellungen
              </Link>
              <LogoutButton />
            </nav>
          ) : (
            <nav className="flex items-center gap-4 text-sm">
              <Link
                href="/my/login"
                className="text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] transition-colors"
              >
                Anmelden
              </Link>
            </nav>
          )}
        </div>
      </header>
      <main className="flex-1">{children}</main>
    </div>
  );
}
