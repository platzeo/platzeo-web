import type { Metadata } from "next";

// Token-gated payment page: never index.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function PayLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
