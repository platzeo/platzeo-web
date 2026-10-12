"use client";

import { useState } from "react";

/**
 * The "Zu Google Wallet hinzufügen" badge of a card page. A button, not a
 * link: the tap posts the page's token to the google-save route, which sends
 * the card to Google and answers Google's save address; the page then goes
 * there. A crawler that follows links never sends a card (MF-01, S3CJ-01).
 * The same logic as the button of the route's own page
 * (lib/loyalty/wallet-page.ts).
 */
export function GoogleWalletButton({
  endpoint,
  token: initialToken,
  alt,
  tapAgain,
  offline,
}: {
  endpoint: string;
  token: string;
  alt: string;
  tapAgain: string;
  offline: string;
}) {
  const [token, setToken] = useState(initialToken);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function save() {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
        credentials: "same-origin",
      });
      const body = (await res.json().catch(() => ({}))) as { url?: string; page?: string; token?: string; error?: string };
      if (res.ok && body.url) {
        window.location.assign(body.url);
        return;
      }
      if (body.page) {
        window.location.assign(body.page);
        return;
      }
      // 409 (used token) and 502 (failed send) both carry a fresh token,
      // so the next tap goes through (S3CK-02).
      if (body.token) setToken(body.token);
      setNote(body.error || (body.token ? tapAgain : offline));
    } catch {
      setNote(offline);
    }
    setBusy(false);
  }

  return (
    <span className="inline-flex flex-col items-start gap-2">
      <button
        type="button"
        onClick={save}
        disabled={busy}
        className="inline-block cursor-pointer disabled:cursor-progress disabled:opacity-60"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/logos/wallet-badges/add-to-google-wallet.svg"
          alt={alt}
          width={195}
          height={54}
          className="block h-[54px] w-auto"
        />
      </button>
      {note && (
        <span role="alert" className="text-sm text-[var(--color-on-surface-variant)]">
          {note}
        </span>
      )}
    </span>
  );
}
