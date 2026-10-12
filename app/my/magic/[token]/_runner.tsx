"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { getLoyaltyStrings, type GuestLang } from "@/lib/loyalty/guest-i18n";
import { safeRedirectTarget } from "@/lib/safe-redirect";
import { PASSWORD_DROPPED_PARAM } from "../../_lib/password-dropped";

function safeNext(next: string | null): string {
  // Paths only, so any origin does for resolving.
  return safeRedirectTarget(next, "https://platzeo.invalid", { pathPrefix: "/my" }) ?? "/my";
}

export function MagicRunner({ token, lang }: { token: string; lang: GuestLang }) {
  const t = getLoyaltyStrings(lang).my;
  const searchParams = useSearchParams();
  const next = safeNext(searchParams.get("next"));
  const purposeParam = searchParams.get("purpose");
  const purpose = purposeParam === "verify" || purposeParam === "reset" ? purposeParam : "magic";

  const [status, setStatus] = useState<"loading" | "error">("loading");

  useEffect(() => {
    // A reset link signs nobody in: it belongs to the page where the new
    // password is set. Links of this older shape are sent on to it.
    if (purpose === "reset") {
      window.location.replace(`/my/reset-password?token=${encodeURIComponent(token)}`);
      return;
    }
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
        // The password chosen at sign-up was dropped (another browser opened
        // the link): /my says so once and shows how to set one (S2LO-2).
        const data = (await res.json().catch(() => null)) as { passwordDropped?: boolean } | null;
        const target = data?.passwordDropped
          ? `${next}${next.includes("?") ? "&" : "?"}${PASSWORD_DROPPED_PARAM}`
          : next;
        // Full reload so any server components re-read the new cookie.
        window.location.href = target;
      } catch {
        if (!cancelled) setStatus("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, purpose, next]);

  if (status === "error") {
    return (
      <div className="max-w-sm mx-auto px-4 py-12 space-y-3" role="alert">
        <h1 className="text-2xl font-display font-semibold">{t.magicInvalidTitle}</h1>
        <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed">{t.magicInvalidBody}</p>
        <p className="text-sm">
          <Link href="/my/login" className="inline-flex items-center pointer-coarse:min-h-11 text-[var(--color-primary)] underline">
            {t.magicNewLink}
          </Link>
        </p>
      </div>
    );
  }

  return (
    <div className="max-w-sm mx-auto px-4 py-12 text-sm text-[var(--color-on-surface-variant)]" role="status">
      {t.magicWorking}
    </div>
  );
}
