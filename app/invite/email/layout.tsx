import { marketingMetadata } from "@/components/marketing/site";

// The address carries a one-time token and must not end up in a search index.
export const metadata = marketingMetadata({
  title: "Anmelde-Adresse ändern | platzeo.de",
  description: "Neue Anmelde-Adresse für ein Konto bei platzeo.de bestätigen oder die Änderung ablehnen.",
  path: "/invite/email",
  index: false,
});

export default function EmailChangeLayout({ children }: { children: React.ReactNode }) {
  return children;
}
