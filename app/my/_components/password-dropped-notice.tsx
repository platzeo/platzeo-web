"use client";

import { useEffect } from "react";
import Link from "next/link";
import { PASSWORD_DROPPED_KEY } from "../_lib/password-dropped";

/**
 * Shown once on /my after a confirmation link dropped the password chosen at
 * sign-up (S2LO-2). The parameter leaves the address at once, so a reload or
 * a bookmark does not show it again.
 */
export function PasswordDroppedNotice({ text, linkText }: { text: string; linkText: string }) {
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(PASSWORD_DROPPED_KEY)) return;
    url.searchParams.delete(PASSWORD_DROPPED_KEY);
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, []);

  return (
    <div
      role="status"
      data-testid="my-password-dropped"
      className="mb-8 max-w-xl border-l-4 border-[var(--color-primary)] bg-[var(--color-surface-container-low)] px-4 py-3 text-sm"
    >
      <p className="leading-relaxed">{text}</p>
      <p className="mt-2">
        <Link href="/my/settings#password" className="inline-flex items-center pointer-coarse:min-h-11 font-medium text-[var(--color-primary)] underline underline-offset-2">
          {linkText}
        </Link>
      </p>
    </div>
  );
}
