"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { getLoyaltyStrings, type GuestLang } from "@/lib/loyalty/guest-i18n";

export type NewsletterRow = { restaurantId: string; restaurantName: string; since: string | null };

/**
 * The newsletter consents the guest gave with a booking, one per restaurant,
 * each withdrawn with one click (DELETE /api/my/newsletter, S3DB-02).
 */
export function NewsletterSection({ lang, consents }: { lang: GuestLang; consents: NewsletterRow[] }) {
  const s = getLoyaltyStrings(lang);
  const t = s.my;
  const [rows, setRows] = useState(consents);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function withdraw(row: NewsletterRow) {
    setBusy(row.restaurantId);
    setError(null);
    setDone(null);
    try {
      const res = await fetch("/api/my/newsletter", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ restaurantId: row.restaurantId }),
      });
      // 404: withdrawn meanwhile (another tab, the restaurant): gone either way.
      if (res.ok || res.status === 404) {
        setRows((current) => current.filter((r) => r.restaurantId !== row.restaurantId));
        setDone(t.newsletterWithdrawn(row.restaurantName));
      } else {
        setError(t.newsletterFailed);
      }
    } catch {
      setError(s.errConnection);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="mt-12" data-testid="my-newsletter">
      <h2 className="font-semibold">{t.newsletterTitle}</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-[var(--color-on-surface-variant)] mt-1">{t.newsletterNone}</p>
      ) : (
        <>
          <p className="text-sm text-[var(--color-on-surface-variant)] mt-1 mb-2">{t.newsletterBody}</p>
          <ul>
            {rows.map((row) => (
              <li key={row.restaurantId} className="flex items-center justify-between gap-4 py-2">
                <span className="min-w-0">
                  <span className="block text-sm font-medium break-words">{row.restaurantName}</span>
                  {row.since && (
                    <span className="block text-sm text-[var(--color-on-surface-variant)]">
                      {t.newsletterSince(row.since)}
                    </span>
                  )}
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  size="lg"
                  className="shrink-0"
                  onClick={() => withdraw(row)}
                  disabled={busy !== null}
                  aria-label={t.newsletterWithdrawLabel(row.restaurantName)}
                >
                  {busy === row.restaurantId ? t.pleaseWait : t.newsletterWithdraw}
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
      {done && (
        <p role="status" className="text-sm text-[var(--color-primary)] font-medium mt-3">
          {done}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-[var(--color-error)] mt-3">
          {error}
        </p>
      )}
    </section>
  );
}
