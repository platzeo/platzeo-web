"use client";

import { useEffect } from "react";

/**
 * Sets `<html lang>` for a page whose language differs from the root
 * layout's "de". The not-found page cannot do it with an inline script the
 * way the booking page does: it is put into the document by React in the
 * browser, and a script inserted that way does not run.
 */
export function DocumentLang({ lang }: { lang: string }) {
  useEffect(() => {
    const before = document.documentElement.lang;
    document.documentElement.lang = lang;
    return () => {
      document.documentElement.lang = before;
    };
  }, [lang]);
  return null;
}
