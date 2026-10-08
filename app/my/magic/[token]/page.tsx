"use client";

import { Suspense, use, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { safeRedirectTarget } from "@/lib/safe-redirect";

function safeNext(next: string | null): string {
  // Paths only, so any origin does for resolving.
  return safeRedirectTarget(next, "https://platzeo.invalid", { pathPrefix: "/my" }) ?? "/my";
}

function MagicRunner({ token }: { token: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = safeNext(searchParams.get("next"));
  const purposeParam = searchParams.get("purpose");
  const purpose =
    purposeParam === "verify" || purposeParam === "reset" ? purposeParam : "magic";

  const [status, setStatus] = useState<"loading" | "error">("loading");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/my/auth/magic-consume", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token, purpose }),
        });
        if (cancelled) return;
        if (!res.ok) {
          setStatus("error");
          return;
        }
        // Full reload so any server components re-read the new cookie.
        window.location.href = next;
      } catch {
        if (!cancelled) setStatus("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, purpose, next, router]);

  if (status === "error") {
    return (
      <div className="min-h-[60vh] flex items-center justify-center px-4">
        <div className="max-w-sm w-full text-center space-y-4">
          <h1 className="text-2xl font-bold text-[var(--color-on-surface)]">
            Link ungültig
          </h1>
          <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed">
            Dieser Anmeldelink ist abgelaufen oder wurde bereits verwendet.
          </p>
          <p className="text-sm">
            <Link
              href="/my/login"
              className="text-[var(--color-primary)] hover:underline"
            >
              Neuen Link anfordern
            </Link>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[60vh] flex items-center justify-center px-4">
      <div className="text-sm text-[var(--color-on-surface-variant)]">
        Anmelden...
      </div>
    </div>
  );
}

interface PageProps {
  params: Promise<{ token: string }>;
}

export default function MagicLinkPage({ params }: PageProps) {
  const { token } = use(params);
  return (
    <Suspense>
      <MagicRunner token={token} />
    </Suspense>
  );
}
