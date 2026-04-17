import type { Metadata } from "next";
import { Inter, Manrope } from "next/font/google";
import { SessionProvider } from "@/components/session-provider";
import { BetaBanner } from "@/components/beta-banner";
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
        <BetaBanner />
        <SessionProvider>{children}</SessionProvider>
      </body>
    </html>
  );
}
