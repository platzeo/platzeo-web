import { marketingMetadata } from "@/components/marketing/site";

// The page is a client component, so its title and the "noindex" live here.
export const metadata = marketingMetadata({
  title: "Passwort zurücksetzen | platzeo.de",
  description: "Link zum Zurücksetzen des Passworts für Ihr Konto bei platzeo.de anfordern.",
  path: "/forgot-password",
  index: false,
});

export default function ForgotPasswordLayout({ children }: { children: React.ReactNode }) {
  return children;
}
