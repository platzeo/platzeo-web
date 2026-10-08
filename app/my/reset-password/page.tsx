import type { Metadata } from "next";
import { headers } from "next/headers";
import { guestAccountLangFromHeader, guestResetStrings } from "@/lib/guest-account-texts";
import { ResetPasswordForm } from "./_form";

type Search = Promise<{ token?: string | string[] }>;

export async function generateMetadata(): Promise<Metadata> {
  const lang = guestAccountLangFromHeader((await headers()).get("accept-language"));
  return {
    title: `${guestResetStrings(lang).resetTitle} – platzeo`,
    robots: { index: false, follow: false },
    // The address carries the token: do not hand it to other sites.
    referrer: "no-referrer",
  };
}

/**
 * Guest account: the page behind the link of the reset mail. Open without a
 * login. Whether the link is still good is only decided when the form is
 * sent, so opening the page (or a mail scanner doing so) uses nothing up and
 * reveals nothing about the account.
 */
export default async function GuestResetPasswordPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const lang = guestAccountLangFromHeader((await headers()).get("accept-language"));
  const raw = Array.isArray(params.token) ? params.token[0] : params.token;
  const token = typeof raw === "string" && raw.length >= 16 && raw.length <= 256 ? raw : null;
  return <ResetPasswordForm lang={lang} token={token} />;
}
