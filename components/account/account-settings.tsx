"use client";

import { useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { Check, KeyRound, Loader2, Shield, User, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
// A sentence somebody can act on: a 5xx or a dropped connection has no text
// for people ("Internal Server Error", "Failed to fetch"); the server's own
// German refusals are passed on (S2AD-1).
import { adminErrorMessage, CONNECTION_ERROR, SERVER_ERROR } from "@/lib/admin-errors";
import { usePathname, useRouter } from "next/navigation";
import { useOptionalAccess } from "@/components/access-provider";
import { useRoleContext } from "@/components/admin/access/role-context";
import type { AccessOverview } from "@/lib/permissions/overview";
import { TwoFactorSection } from "./two-factor-section";

export const ROLE_LABELS: Record<string, string> = {
  platform_admin: "Platform Admin",
  org_owner: "Organisations-Inhaber",
  restaurant_owner: "Restaurant-Inhaber",
  manager: "Manager",
  host: "Host",
};

/**
 * The role line of the account panel. In the restaurant admin it names the
 * role in the active restaurant and how the person got in (membership,
 * organisation, time-limited platform entry); in the platform area the
 * account role, which is what counts there.
 */
function AccountRole({ overview }: { overview: AccessOverview }) {
  const pathname = usePathname() ?? "";
  const context = useRoleContext(overview);
  const inRestaurant = pathname.startsWith("/admin") && overview.restaurant !== null;
  return (
    <p
      className="min-w-0 break-words text-xs leading-relaxed text-[var(--color-on-surface-variant)]"
      data-testid="account-role"
    >
      {inRestaurant ? `Rolle in ${overview.restaurant!.name}: ` : "Rolle: "}
      <span className="font-semibold text-[var(--color-on-surface)]">
        {inRestaurant ? context.role : overview.user.accountRoleLabel}
      </span>
      {inRestaurant && context.detail && <span className="block">{context.detail}</span>}
    </p>
  );
}

/**
 * Self-service "my account" panel: name / e-mail and password change.
 * Used by both the platform settings page and the restaurant admin
 * settings page so every staff user can maintain their own login.
 */
export function AccountSettings() {
  const { data: session, update: updateSession } = useSession();
  const user = session?.user;

  const [profile, setProfile] = useState({ firstName: "", lastName: "", email: "" });
  // The address the account has right now. Changing it needs the password.
  const [savedEmail, setSavedEmail] = useState("");
  const [emailPassword, setEmailPassword] = useState("");
  // A new address that still waits for the link sent to it to be confirmed.
  const [pendingEmail, setPendingEmail] = useState<{ newEmail: string; expiresAt: string } | null>(null);
  const [pendingBusy, setPendingBusy] = useState(false);
  // What happened to the mail with the link: "failed" when the server could
  // not send it (the change is stored, but nobody got a link), "resent"
  // after the person asked for it again.
  const [pendingMail, setPendingMail] = useState<"sent" | "failed" | "resent">("sent");
  const access = useOptionalAccess();
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileSuccess, setProfileSuccess] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [password, setPassword] = useState({ current: "", next: "", confirm: "" });
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [passwordSuccess, setPasswordSuccess] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  // Seed from the (fast) session once, then take the values from the DB. The
  // session token keeps the old name and address for a while after a change,
  // so it must not overwrite the form again: a saved change would look undone
  // and the password field for a new address would come back.
  const seeded = useRef(false);
  // Set by the first keystroke: an answer that arrives later (the session,
  // or a slow first read of the account) must not overwrite what was typed.
  const touched = useRef(false);
  function edit(patch: Partial<{ firstName: string; lastName: string; email: string }>) {
    touched.current = true;
    setProfile((p) => ({ ...p, ...patch }));
  }
  const router = useRouter();
  useEffect(() => {
    if (user && !seeded.current && !touched.current) {
      seeded.current = true;
      setProfile({
        firstName: user.firstName || "",
        lastName: user.lastName || "",
        email: user.email || "",
      });
      setSavedEmail(user.email || "");
    }
  }, [user]);

  useEffect(() => {
    let cancelled = false;
    api.account
      .get()
      .then((me) => {
        if (cancelled || !me) return;
        seeded.current = true;
        setPendingEmail(me.pendingEmail ?? null);
        if (touched.current) {
          // Only the address on file is still needed, to know whether the
          // typed one differs from it.
          setSavedEmail((current) => current || me.email || "");
          return;
        }
        setProfile({
          firstName: me.firstName || "",
          lastName: me.lastName || "",
          email: me.email || "",
        });
        setSavedEmail(me.email || "");
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  async function handleProfileSave() {
    setProfileLoading(true);
    setProfileError(null);
    setProfileSuccess(false);
    try {
      const emailChanges = profile.email.trim().toLowerCase() !== savedEmail.trim().toLowerCase();
      const saved = await api.account.update(
        emailChanges ? { ...profile, currentPassword: emailPassword } : profile,
      );
      await updateSession();
      if (emailChanges) {
        // The login stays the old address until the link sent to the new
        // one is confirmed, so the field goes back to what is on file.
        setPendingEmail(saved?.pendingEmail ?? null);
        setPendingMail(saved?.mailed === false ? "failed" : "sent");
        setProfile((p) => ({ ...p, email: savedEmail }));
        setEmailPassword("");
      }
      setProfileSuccess(true);
      setTimeout(() => setProfileSuccess(false), 3000);
      // The shell shows the name too; let the layout read it again.
      router.refresh();
    } catch (err) {
      setProfileError(adminErrorMessage(err, "Die Änderungen konnten nicht gespeichert werden. Bitte versuchen Sie es erneut."));
    } finally {
      setProfileLoading(false);
    }
  }

  async function resendPendingEmail() {
    setPendingBusy(true);
    setProfileError(null);
    // The "Gespeichert" of the save before is over: one message at a time.
    setProfileSuccess(false);
    try {
      const sent = await api.account.resendEmailChange();
      setPendingEmail(sent?.pendingEmail ?? null);
      setPendingMail(sent?.mailed === false ? "failed" : "resent");
    } catch (err) {
      setProfileError(adminErrorMessage(err, "Die E-Mail konnte nicht gesendet werden. Bitte versuchen Sie es erneut."));
    } finally {
      setPendingBusy(false);
    }
  }

  async function cancelPendingEmail() {
    setPendingBusy(true);
    setProfileError(null);
    setProfileSuccess(false);
    try {
      let res: Response;
      try {
        res = await fetch("/api/platform/settings/email-change", { method: "DELETE" });
      } catch {
        throw new Error(CONNECTION_ERROR);
      }
      // 404: nothing is waiting any more (confirmed or run out meanwhile).
      if (!res.ok && res.status !== 404) {
        if (res.status >= 500) throw new Error(SERVER_ERROR);
        const body = await res.json().catch(() => null);
        throw new Error(
          typeof body?.error === "string" && body.error
            ? body.error
            : "Die Änderung konnte nicht abgebrochen werden. Bitte versuchen Sie es erneut.",
        );
      }
      setPendingEmail(null);
      if (res.status === 404) {
        const me = await api.account.get().catch(() => null);
        if (me?.email) {
          setSavedEmail(me.email);
          setProfile((p) => ({ ...p, email: me.email }));
        }
      }
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : "Die Änderung konnte nicht abgebrochen werden.");
    } finally {
      setPendingBusy(false);
    }
  }

  async function handlePasswordChange() {
    setPasswordError(null);
    setPasswordSuccess(false);
    if (password.next !== password.confirm) {
      setPasswordError("Passwörter stimmen nicht überein");
      return;
    }
    if (password.next.length < 8) {
      setPasswordError("Das neue Passwort muss mindestens 8 Zeichen lang sein");
      return;
    }
    setPasswordLoading(true);
    try {
      await api.account.changePassword(password.current, password.next);
      setPassword({ current: "", next: "", confirm: "" });
      setPasswordSuccess(true);
      setTimeout(() => setPasswordSuccess(false), 3000);
    } catch (err) {
      setPasswordError(adminErrorMessage(err, "Das Passwort konnte nicht geändert werden. Bitte versuchen Sie es erneut."));
    } finally {
      setPasswordLoading(false);
    }
  }

  return (
    <div className="space-y-6 max-w-2xl">
      {/* ── Profil ── */}
      <section
        className="bg-[var(--color-surface-container-lowest)] rounded-lg overflow-hidden"
        style={{ boxShadow: "var(--shadow-ambient)" }}
      >
        <div className="px-6 py-4 border-b border-[var(--color-surface-container)] flex items-center gap-2">
          <User className="w-4 h-4 text-[var(--color-on-surface-variant)]" />
          <h2 className="font-display text-base font-semibold text-[var(--color-on-surface)]">
            Mein Profil
          </h2>
        </div>
        <div className="px-6 py-6 space-y-5">
          <div className="grid grid-cols-2 gap-4">
            <Input
              label="Vorname"
              value={profile.firstName}
              onChange={(e) => edit({ firstName: e.target.value })}
              autoComplete="given-name"
            />
            <Input
              label="Nachname"
              value={profile.lastName}
              onChange={(e) => edit({ lastName: e.target.value })}
              autoComplete="family-name"
            />
          </div>
          <Input
            label="E-Mail (Login)"
            type="email"
            value={profile.email}
            onChange={(e) => edit({ email: e.target.value })}
            autoComplete="email"
          />
          {profile.email.trim().toLowerCase() !== savedEmail.trim().toLowerCase() && savedEmail !== "" && (
            <div className="space-y-1.5">
              <Input
                // Its own id: the password form below has a field with the same label.
                id="email-change-password"
                label="Aktuelles Passwort"
                type="password"
                value={emailPassword}
                onChange={(e) => setEmailPassword(e.target.value)}
                autoComplete="current-password"
              />
              <p className="text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
                Mit der E-Mail-Adresse melden Sie sich an. Bitte bestätigen Sie die Änderung mit Ihrem Passwort.
                Die neue Adresse gilt erst, wenn Sie den Link bestätigt haben, den wir dorthin senden. Bis dahin
                melden Sie sich wie bisher an.
              </p>
            </div>
          )}
          {pendingEmail && (
            <div
              className="pl-4 text-sm leading-relaxed text-[var(--color-on-surface-variant)]"
              style={{ borderLeft: "4px solid var(--color-status-pending)" }}
              data-testid="pending-email"
              role="status"
            >
              <p className="font-semibold text-[var(--color-on-surface)]">
                {pendingMail === "failed"
                  ? "Die E-Mail mit dem Bestätigungs-Link konnte nicht gesendet werden"
                  : "Neue Adresse wartet auf Bestätigung"}
              </p>
              {pendingMail === "failed" ? (
                <p className="mt-1" data-testid="pending-email-failed">
                  Die neue Adresse{" "}
                  <span className="font-semibold text-[var(--color-on-surface)] [overflow-wrap:anywhere]">
                    {pendingEmail.newEmail}
                  </span>{" "}
                  ist vorgemerkt, aber es ist noch kein Link dorthin unterwegs. Senden Sie die E-Mail bitte
                  erneut. Bis die Adresse bestätigt ist, melden Sie sich weiter mit{" "}
                  <span className="[overflow-wrap:anywhere]">{savedEmail}</span> an.
                </p>
              ) : (
                <p className="mt-1">
                  {pendingMail === "resent" ? "Wir haben den Link erneut an" : "Wir haben einen Link an"}{" "}
                  <span className="font-semibold text-[var(--color-on-surface)] [overflow-wrap:anywhere]">
                    {pendingEmail.newEmail}
                  </span>{" "}
                  gesendet.{pendingMail === "resent" ? " Der Link aus der früheren E-Mail gilt nicht mehr." : ""} Er
                  gilt 24 Stunden. Bis Sie ihn bestätigt haben, melden Sie sich weiter mit{" "}
                  <span className="[overflow-wrap:anywhere]">{savedEmail}</span> an.
                </p>
              )}
              <div className="mt-1 flex flex-wrap gap-x-4">
                <button
                  type="button"
                  onClick={resendPendingEmail}
                  disabled={pendingBusy}
                  className="-mx-1.5 inline-flex cursor-pointer items-center rounded-[4px] px-1.5 py-1 pointer-coarse:min-h-11 text-sm font-medium text-[var(--color-primary)] hover:bg-[var(--color-surface-container-low)] disabled:cursor-default disabled:opacity-50"
                >
                  E-Mail erneut senden
                </button>
                <button
                  type="button"
                  onClick={cancelPendingEmail}
                  disabled={pendingBusy}
                  className="-mx-1.5 inline-flex cursor-pointer items-center rounded-[4px] px-1.5 py-1 pointer-coarse:min-h-11 text-sm font-medium text-[var(--color-primary)] hover:bg-[var(--color-surface-container-low)] disabled:cursor-default disabled:opacity-50"
                >
                  Änderung abbrechen
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-start justify-between gap-3 pt-2 border-t border-[var(--color-surface-container-low)]">
            <div className="flex min-w-0 items-start gap-1.5">
              <Shield className="mt-0.5 w-3.5 h-3.5 flex-shrink-0 text-[var(--color-on-surface-variant)]" />
              {access ? (
                <AccountRole overview={access.overview} />
              ) : (
                <span className="text-xs text-[var(--color-on-surface-variant)]">
                  Rolle:{" "}
                  <span className="font-semibold text-[var(--color-on-surface)]">
                    {ROLE_LABELS[user?.role ?? ""] ?? user?.role ?? "-"}
                  </span>
                </span>
              )}
            </div>
            <div className="flex items-center gap-3 flex-wrap justify-end">
              {profileError && (
                <span className="text-xs text-[var(--color-error)] flex items-center gap-1">
                  <X className="w-3 h-3" /> {profileError}
                </span>
              )}
              {profileSuccess && !profileError && (
                <span className="text-xs text-[var(--color-status-confirmed)] flex items-center gap-1">
                  <Check className="w-3 h-3" /> Gespeichert
                </span>
              )}
              <Button
                size="sm"
                onClick={handleProfileSave}
                disabled={
                  profileLoading ||
                  !profile.firstName.trim() ||
                  !profile.lastName.trim() ||
                  !profile.email.trim()
                }
              >
                {profileLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Speichern"}
              </Button>
            </div>
          </div>
        </div>
      </section>

      {/* ── Passwort ── */}
      <section
        className="bg-[var(--color-surface-container-lowest)] rounded-lg overflow-hidden"
        style={{ boxShadow: "var(--shadow-ambient)" }}
      >
        <div className="px-6 py-4 border-b border-[var(--color-surface-container)] flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-[var(--color-on-surface-variant)]" />
          <h2 className="font-display text-base font-semibold text-[var(--color-on-surface)]">
            Passwort ändern
          </h2>
        </div>
        <form
          className="px-6 py-6 space-y-5"
          onSubmit={(e) => { e.preventDefault(); handlePasswordChange(); }}
        >
          <Input
            label="Aktuelles Passwort"
            type="password"
            value={password.current}
            onChange={(e) => setPassword((p) => ({ ...p, current: e.target.value }))}
            autoComplete="current-password"
          />
          <Input
            label="Neues Passwort"
            type="password"
            value={password.next}
            onChange={(e) => setPassword((p) => ({ ...p, next: e.target.value }))}
            autoComplete="new-password"
            placeholder="Mindestens 8 Zeichen"
          />
          <Input
            label="Neues Passwort bestätigen"
            type="password"
            value={password.confirm}
            onChange={(e) => setPassword((p) => ({ ...p, confirm: e.target.value }))}
            autoComplete="new-password"
          />
          <div className="flex items-center justify-end gap-3 flex-wrap pt-2 border-t border-[var(--color-surface-container-low)]">
            {passwordError && (
              <span className="text-xs text-[var(--color-error)] flex items-center gap-1">
                <X className="w-3 h-3" /> {passwordError}
              </span>
            )}
            {passwordSuccess && (
              <span className="text-xs text-[var(--color-status-confirmed)] flex items-center gap-1">
                <Check className="w-3 h-3" /> Passwort geändert
              </span>
            )}
            <Button
              size="sm"
              type="submit"
              disabled={
                passwordLoading || !password.current || !password.next || !password.confirm
              }
            >
              {passwordLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Passwort ändern"}
            </Button>
          </div>
        </form>
      </section>

      <TwoFactorSection />
    </div>
  );
}
