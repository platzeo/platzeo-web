import { marketingMetadata } from "@/components/marketing/site";

// The page is a client component, so its title and the "noindex" live here.
// The address carries a one-time token and must not end up in a search index.
export const metadata = marketingMetadata({
  title: "Konto aktivieren | platzeo.de",
  description: "Passwort festlegen und das Konto bei platzeo.de aktivieren.",
  path: "/invite",
  index: false,
});

export default function InviteLayout({ children }: { children: React.ReactNode }) {
  return children;
}
