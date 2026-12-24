"use client";

import { useEffect } from "react";
import { referenceOf, reportBrowserError } from "@/lib/error-report/client";

/**
 * Only when the root layout itself breaks. It replaces the whole document, so
 * none of the site's styles are there. Every other error has the error.tsx
 * next to it (components/error-screen.tsx).
 */
export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => reportBrowserError(error), [error]);
  return (
    <html lang="de">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          boxSizing: "border-box",
          padding: "64px 24px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          alignItems: "flex-start",
          background: "#fff",
          color: "#4a4a4a",
          fontFamily: "Manrope, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
          fontSize: 17,
          lineHeight: 1.6,
        }}
      >
        <title>Etwas ist schiefgelaufen</title>
        <h1 style={{ margin: 0, fontSize: 36, lineHeight: 1.1, color: "#1a1a1a" }}>Etwas ist schiefgelaufen</h1>
        <p style={{ margin: "20px 0 0" }}>Die Seite konnte nicht geladen werden. Bitte versuchen Sie es noch einmal.</p>
        <button
          type="button"
          onClick={() => retry()}
          style={{
            marginTop: 32,
            minHeight: 48,
            padding: "0 24px",
            background: "#14422b",
            color: "#fff",
            border: 0,
            borderRadius: 6,
            font: "inherit",
            fontWeight: 700,
            cursor: "pointer",
          }}
        >
          Erneut versuchen
        </button>
        <p style={{ margin: "24px 0 0", fontSize: 14 }}>
          Fehlernummer <span style={{ fontFamily: "monospace" }}>{referenceOf(error)}</span>
        </p>
      </body>
    </html>
  );
}
