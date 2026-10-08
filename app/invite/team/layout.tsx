import { marketingMetadata } from "@/components/marketing/site";

// The address carries a one-time token and must not end up in a search index.
export const metadata = marketingMetadata({
  title: "Einladung ins Team | platzeo.de",
  description: "Einladung in das Team eines Restaurants bei platzeo.de annehmen oder ablehnen.",
  path: "/invite/team",
  index: false,
});

export default function TeamInviteLayout({ children }: { children: React.ReactNode }) {
  return children;
}
