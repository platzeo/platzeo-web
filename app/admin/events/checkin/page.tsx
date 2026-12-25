import type { Metadata } from "next";
import { CheckIn } from "./check-in";

export const metadata: Metadata = { title: "Einlass", robots: { index: false, follow: false } };

/** The door: `?code=` when a phone's own camera read the square code of a guest. */
export default async function CheckInPage({ searchParams }: { searchParams: Promise<{ code?: string | string[] }> }) {
  const { code } = await searchParams;
  return <CheckIn code={typeof code === "string" ? code : null} />;
}
