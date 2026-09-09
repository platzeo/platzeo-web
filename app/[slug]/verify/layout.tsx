import type { Metadata } from "next";

// Token-gated e-mail verification page: never index.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function VerifyLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
