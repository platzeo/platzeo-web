import { marketingMetadata } from "@/components/marketing/site";

// The page is a client component, so its title and the "noindex" live here.
// The address carries a one-time token and must not end up in a search index.
export const metadata = marketingMetadata({
  title: "Neues Passwort festlegen | platzeo.de",
  description: "Neues Passwort für Ihr Konto bei platzeo.de festlegen.",
  path: "/reset-password",
  index: false,
});

export default function ResetPasswordLayout({ children }: { children: React.ReactNode }) {
  return children;
}
