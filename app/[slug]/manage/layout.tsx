import type { Metadata } from "next";

// Token-gated reservation management page: never index.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function ManageLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
