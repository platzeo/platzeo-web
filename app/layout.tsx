import type { Metadata } from "next";
import { Inter, Manrope } from "next/font/google";
import { rootOrigin } from "@/lib/restaurant-url";
import "./globals.css";

// Not preloaded: every page of the site would fetch both first, also a
// booking page in the restaurant's own font, which shows neither.
const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
  preload: false,
});

const manrope = Manrope({
  subsets: ["latin"],
  variable: "--font-manrope",
  display: "swap",
  preload: false,
});

export const metadata: Metadata = {
  // Base for relative URL-based metadata (og:image etc.). Restaurant pages
  // override with their own subdomain origin in app/[slug]/page.tsx.
  metadataBase: new URL(rootOrigin()),
  title: "platzeo.de",
  description: "Reservierungsplattform für Restaurants",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // suppressHydrationWarning: English guest pages (app/my/layout.tsx) set
    // `lang` on this element with an inline script before React takes over,
    // which React otherwise reports as a mismatch on every such page. It only
    // covers the attributes of <html> itself.
    <html lang="de" className={`${inter.variable} ${manrope.variable} h-full`} suppressHydrationWarning>
      <body className="min-h-full antialiased">
        {/*
          Deliberately no global providers/banners here: the root layout also
          wraps every tenant booking page and the embed widget.
          - <SessionProvider> lives in app/admin/layout.tsx,
            app/platform/layout.tsx and app/login/layout.tsx (the only places
            that call useSession), so public pages don't hit /api/auth/session.
          - <BetaBanner> is rendered by the marketing shell / home page only.
        */}
        {children}
      </body>
    </html>
  );
}
