"use client";

import { useEffect } from "react";
import type { GuestLang } from "@/lib/loyalty/guest-i18n";

/**
 * Keeps `<html lang>` in step with the language of the guest pages while the
 * document stays loaded. The inline script in the layout only runs when the
 * page is loaded from the server: after the language is changed in the
 * settings the layout is rendered again in the browser, where a script that
 * React inserts does not run (and going back to German removes it without
 * undoing what it did).
 */
export function DocumentLang({ lang }: { lang: GuestLang }) {
  useEffect(() => {
    document.documentElement.lang = lang;
    return () => {
      // Leaving the guest pages: back to what the root layout says.
      document.documentElement.lang = "de";
    };
  }, [lang]);
  return null;
}
