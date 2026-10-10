import { marketingMetadata } from "@/components/marketing/site";

// The page is a client component, so its title and the "noindex" live here.
// The address carries a one-time token and must not end up in a search index.
export const metadata = marketingMetadata({
  title: "E-Mail-Adresse bestätigen | platzeo.de",
  description: "Die E-Mail-Adresse Ihres Kontos bei platzeo.de bestätigen.",
  path: "/invite/verify",
  index: false,
});

export default function VerifyEmailLayout({ children }: { children: React.ReactNode }) {
  return children;
}
