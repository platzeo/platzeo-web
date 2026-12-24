"use client";

import { useEffect } from "react";
import Link from "next/link";
import { primaryButtonClass, textLinkClass } from "@/components/marketing/button-classes";
import { referenceOf, reportBrowserError } from "@/lib/error-report/client";

export type ErrorPageProps = { error: Error & { digest?: string }; retry: () => void };

const TEXT = {
  de: {
    heading: "Etwas ist schiefgelaufen",
    body: "Die Seite konnte nicht geladen werden. Bitte versuchen Sie es noch einmal.",
    retry: "Erneut versuchen",
    reference: "Fehlernummer",
    support: "Support kontaktieren",
  },
  en: {
    heading: "Something went wrong",
    body: "This page could not be loaded. Please try again.",
    retry: "Try again",
    reference: "Error number",
    support: "",
  },
} as const;

/** Guests read English restaurants' pages, which say so on <html>, and come from abroad. */
function guestLang(): "de" | "en" {
  if (typeof document === "undefined") return "de";
  if (document.documentElement.lang === "en") return "en";
  return /^de/i.test(navigator.language) ? "de" : "en";
}

/**
 * What an error.tsx shows. `within`: "page" stands alone, "shell" is the page
 * area of the admin or the platform, whose menu stays.
 */
export function ErrorScreen({
  error,
  retry,
  within = "page",
  guest = false,
  support = "/support",
}: ErrorPageProps & { within?: "page" | "shell"; guest?: boolean; support?: string }) {
  useEffect(() => reportBrowserError(error), [error]);
  const lang = guest ? guestLang() : "de";
  const t = TEXT[lang];
  const reference = (
    <p className="mt-6 text-sm text-[var(--color-on-surface-variant)]" data-testid="error-reference">
      {t.reference} <span className="font-mono">{referenceOf(error)}</span>
    </p>
  );

  if (within === "shell") {
    return (
      <main className="flex-1 px-6 py-16 md:px-10">
        <div className="max-w-lg">
          <h1 className="font-display text-2xl font-semibold text-[var(--color-on-surface)]">{t.heading}</h1>
          <p className="mt-3 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">{t.body}</p>
          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
            <button
              type="button"
              onClick={() => retry()}
              className="inline-flex h-10 pointer-coarse:h-11 items-center rounded-md gradient-primary px-4 text-sm font-medium text-white"
            >
              {t.retry}
            </button>
            <Link href={support} className={`${textLinkClass} inline-flex min-h-10 pointer-coarse:min-h-11 items-center text-sm`}>
              {t.support}
            </Link>
          </div>
          {reference}
        </div>
      </main>
    );
  }

  return (
    <main
      lang={lang}
      className="marketing-gutter flex min-h-screen flex-col justify-center bg-[var(--color-surface-container-lowest)] py-16 font-display text-[1.0625rem] leading-[1.6] text-[var(--color-on-surface-variant)]"
    >
      <h1 className="text-[clamp(2rem,9.6vw,2.75rem)] font-extrabold leading-[1.04] tracking-[-0.032em] text-[var(--color-on-surface)] sm:text-5xl">
        {t.heading}
      </h1>
      <p className="mt-5 max-w-[640px] text-lg leading-normal">{t.body}</p>
      <div className="mt-8 flex">
        <button type="button" onClick={() => retry()} className={primaryButtonClass}>
          {t.retry}
        </button>
      </div>
      {reference}
    </main>
  );
}
