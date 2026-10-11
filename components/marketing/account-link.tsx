"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

/**
 * "Anmelden", or "Zum Dashboard" for someone who is signed in. The marketing
 * pages are static, so the session is asked for in the browser: one request
 * to /api/auth/session, which without a session cookie answers without
 * touching the database. Until it answers, the link reads "Anmelden"; both
 * go to /admin, which sends a visitor without a session to the login page.
 */
export function AccountLink({
  className,
  onClick,
}: {
  className?: string;
  onClick?: () => void;
}) {
  const signedIn = useSignedIn();
  return (
    <Link href="/admin" onClick={onClick} className={className}>
      {signedIn ? "Zum Dashboard" : "Anmelden"}
    </Link>
  );
}

function useSignedIn(): boolean {
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => {
    let active = true;
    fetch("/api/auth/session", { credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : null))
      .then((session: { user?: unknown } | null) => {
        if (active) setSignedIn(Boolean(session?.user));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  return signedIn;
}
