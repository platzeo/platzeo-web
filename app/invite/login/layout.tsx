import { marketingMetadata } from "@/components/marketing/site";

// The address carries a signed token and must not end up in a search index.
export const metadata = marketingMetadata({
  title: "Anmeldung bestätigen | platzeo.de",
  description: "Eine Anmeldung bei platzeo.de aus einem neuen Netz bestätigen.",
  path: "/invite/login",
  index: false,
});

export default function LoginAddressLayout({ children }: { children: React.ReactNode }) {
  return children;
}
