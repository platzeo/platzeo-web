"use client";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const isDev = process.env.NODE_ENV !== "production";
  return (
    <html lang="de">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          background: "#eceae4",
          fontFamily:
            "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
          color: "#1a1a1a",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 32,
        }}
      >
        <div
          style={{
            background: "#fff",
            maxWidth: 520,
            width: "100%",
            borderRadius: 12,
            boxShadow: "0 1px 3px rgba(0,0,0,.06)",
            padding: 40,
          }}
        >
          <p
            style={{
              margin: "0 0 12px",
              fontSize: 12,
              fontWeight: 600,
              letterSpacing: 1,
              textTransform: "uppercase",
              color: "#6b6b6b",
            }}
          >
            Fehler 500
          </p>
          <h1
            style={{
              margin: "0 0 12px",
              fontSize: 24,
              fontWeight: 600,
              color: "#14422b",
              lineHeight: 1.3,
            }}
          >
            Etwas ist schiefgelaufen
          </h1>
          <p style={{ margin: "0 0 8px", fontSize: 15, lineHeight: 1.6, color: "#4a4a4a" }}>
            Beim Laden der Seite ist ein Fehler aufgetreten. Bitte versuchen Sie es erneut.
          </p>
          {isDev && error?.message ? (
            <pre
              style={{
                margin: "24px 0 0",
                padding: 16,
                background: "#f4f4f2",
                borderRadius: 8,
                fontSize: 12,
                color: "#555",
                overflow: "auto",
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
              }}
            >
              {error.message}
              {error.digest ? `\n\nDigest: ${error.digest}` : ""}
            </pre>
          ) : error?.digest ? (
            <p style={{ margin: "16px 0 0", fontSize: 12, color: "#888" }}>
              Referenz: {error.digest}
            </p>
          ) : null}
          <button
            onClick={() => reset()}
            style={{
              display: "inline-block",
              marginTop: 20,
              padding: "10px 22px",
              background: "#14422b",
              color: "#fff",
              border: 0,
              borderRadius: 6,
              fontSize: 14,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Erneut versuchen
          </button>
        </div>
      </body>
    </html>
  );
}
