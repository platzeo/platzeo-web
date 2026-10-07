import type { Metadata } from "next";

// Generic: the page sets the localised <title> via generateMetadata.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function EmbedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
