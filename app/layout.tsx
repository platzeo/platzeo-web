import type { Metadata } from "next";
import { Inter, Manrope } from "next/font/google";
import { rootOrigin } from "@/lib/restaurant-url";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const manrope = Manrope({
  subsets: ["latin"],
  variable: "--font-manrope",
  display: "swap",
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
    <html lang="de" className={`${inter.variable} ${manrope.variable} h-full`}>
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
