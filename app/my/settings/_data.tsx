"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getLoyaltyStrings, type GuestLang } from "@/lib/loyalty/guest-i18n";
import { MyField } from "../_components/field";

/**
 * The guest's own data: download everything that hangs on the account, and
 * delete the account. Deleting needs the password, or for an account without
 * one a sign-in that is at most 15 minutes old (POST /api/my/account/delete).
 */
export function DataSection({
  lang,
  email,
  hasPassword,
  hasCards,
}: {
  lang: GuestLang;
  email: string;
  hasPassword: boolean;
  hasCards: boolean;
}) {
  const s = getLoyaltyStrings(lang);
  const t = s.my;
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [deleteCards, setDeleteCards] = useState(false);
  const [busy, setBusy] = useState<"delete" | "link" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [linkSent, setLinkSent] = useState(false);

  async function remove(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (hasPassword && !password) {
      setError(t.deleteWrongPassword);
      return;
    }
    setBusy("delete");
    try {
      const res = await fetch("/api/my/account/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: hasPassword ? password : undefined, deleteCards }),
      });
      if (res.ok) {
        // A full load: the header and the navigation belong to the account that is gone.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign("/my/login?deleted=1");
        return;
      }
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (body?.error === "fresh_login_required") setNeedsLogin(true);
      else if (body?.error === "wrong_password") setError(t.deleteWrongPassword);
      else if (res.status === 429) setError(t.tooManyAttempts);
      else setError(t.deleteFailed);
    } catch {
      setError(s.errConnection);
    } finally {
      setBusy(null);
    }
  }

  async function sendLink() {
    setBusy("link");
    setError(null);
    try {
      const res = await fetch("/api/my/auth/magic-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      // Never "sent" when no mail went out.
      if (res.status === 429) setError(t.tooManyAttempts);
      else if (!res.ok) setError(s.errConnection);
      else setLinkSent(true);
    } catch {
      setError(s.errConnection);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="mt-12 space-y-8" data-testid="my-data">
      <div>
        <h2 className="font-semibold">{t.dataTitle}</h2>
        <p className="text-sm text-[var(--color-on-surface-variant)] mt-1 mb-3">{t.exportBody}</p>
        <a
          href="/api/my/account/export"
          download
          className="inline-flex items-center justify-center gap-2 h-12 px-5 rounded-[6px] text-sm font-medium bg-[var(--color-surface-container-high)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-highest)]"
        >
          <Download className="w-4 h-4" /> {t.exportButton}
        </a>
      </div>

      <div>
        <h2 className="font-semibold">{t.deleteTitle}</h2>
        <p className="text-sm text-[var(--color-on-surface-variant)] mt-1 mb-3">{t.deleteBody}</p>
        {!open ? (
          <Button variant="destructive" size="lg" onClick={() => setOpen(true)}>
            {t.deleteOpen}
          </Button>
        ) : needsLogin ? (
          <div className="space-y-3" role="status">
            <p className="text-sm">{linkSent ? t.deleteLinkSent(email) : t.deleteFreshLoginBody}</p>
            {!linkSent && (
              <Button variant="secondary" size="lg" onClick={sendLink} disabled={busy !== null}>
                {busy === "link" ? t.pleaseWait : t.deleteSendLink}
              </Button>
            )}
          </div>
        ) : (
          <form onSubmit={remove} className="space-y-4" noValidate>
            {hasCards && (
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={deleteCards}
                  onChange={(e) => setDeleteCards(e.target.checked)}
                  className="mt-0.5 w-5 h-5 shrink-0 accent-[var(--color-primary)]"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{t.deleteCardsLabel}</span>
                  <span className="block text-sm text-[var(--color-on-surface-variant)]">{t.deleteCardsHint}</span>
                </span>
              </label>
            )}
            {hasPassword && (
              <MyField
                label={t.deletePasswordLabel}
                type="password"
                value={password}
                onChange={(v) => {
                  setPassword(v);
                  setError(null);
                }}
                autoComplete="current-password"
                error={error}
              />
            )}
            {error && !hasPassword && (
              <p role="alert" className="text-sm text-[var(--color-error)]">
                {error}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="destructive" size="lg" disabled={busy !== null}>
                {busy === "delete" ? t.deleting : t.deleteConfirm}
              </Button>
              <Button type="button" variant="ghost" size="lg" onClick={() => setOpen(false)} disabled={busy !== null}>
                {lang === "en" ? "Cancel" : "Abbrechen"}
              </Button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
