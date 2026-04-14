"use client";

import { useState, useEffect } from "react";
import { useSession } from "next-auth/react";
import { Loader2, Check, X, User, KeyRound, Shield } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const roleLabels: Record<string, string> = {
  platform_admin: "Platform Admin",
  org_owner: "Org Owner",
  restaurant_owner: "Restaurant Owner",
  manager: "Manager",
  host: "Host",
};

export default function SettingsPage() {
  const { data: session, update: updateSession } = useSession();
  const user = session?.user;

  // Profile form
  const [profile, setProfile] = useState({
    firstName: "",
    lastName: "",
    email: "",
  });
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileSuccess, setProfileSuccess] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  // Password form
  const [password, setPassword] = useState({
    current: "",
    next: "",
    confirm: "",
  });
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [passwordSuccess, setPasswordSuccess] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      setProfile({
        firstName: user.firstName || "",
        lastName: user.lastName || "",
        email: user.email || "",
      });
    }
  }, [user]);

  async function handleProfileSave() {
    setProfileLoading(true);
    setProfileError(null);
    setProfileSuccess(false);
    try {
      const res = await fetch("/api/platform/settings", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(profile),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Fehler beim Speichern");
      }
      await updateSession();
      setProfileSuccess(true);
      setTimeout(() => setProfileSuccess(false), 3000);
    } catch (err: any) {
      setProfileError(err.message);
    } finally {
      setProfileLoading(false);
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
      const res = await fetch("/api/platform/settings/password", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword: password.current,
          newPassword: password.next,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Fehler beim Ändern");
      }
      setPassword({ current: "", next: "", confirm: "" });
      setPasswordSuccess(true);
      setTimeout(() => setPasswordSuccess(false), 3000);
    } catch (err: any) {
      setPasswordError(err.message);
    } finally {
      setPasswordLoading(false);
    }
  }

  return (
    <div className="flex-1 flex flex-col">
      <header className="pl-14 pr-4 md:px-8 py-4 sm:py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <h1 className="font-display text-lg sm:text-xl font-semibold text-[var(--color-on-surface)]">
          Einstellungen
        </h1>
        <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
          Konto- und Sicherheitseinstellungen
        </p>
      </header>

      <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 space-y-6 max-w-2xl">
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
                onChange={(e) =>
                  setProfile((p) => ({ ...p, firstName: e.target.value }))
                }
                autoComplete="given-name"
              />
              <Input
                label="Nachname"
                value={profile.lastName}
                onChange={(e) =>
                  setProfile((p) => ({ ...p, lastName: e.target.value }))
                }
                autoComplete="family-name"
              />
            </div>
            <Input
              label="E-Mail"
              type="email"
              value={profile.email}
              onChange={(e) =>
                setProfile((p) => ({ ...p, email: e.target.value }))
              }
              autoComplete="email"
            />
            <div className="flex items-center justify-between pt-2 border-t border-[var(--color-surface-container-low)]">
              <div className="flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-[var(--color-on-surface-variant)]" />
                <span className="text-xs text-[var(--color-on-surface-variant)]">
                  Rolle:{" "}
                  <span className="font-semibold text-[var(--color-on-surface)]">
                    {roleLabels[user?.role ?? ""] ?? user?.role ?? "-"}
                  </span>
                </span>
              </div>
              <div className="flex items-center gap-3">
                {profileError && (
                  <span className="text-xs text-[var(--color-error)] flex items-center gap-1">
                    <X className="w-3 h-3" /> {profileError}
                  </span>
                )}
                {profileSuccess && (
                  <span className="text-xs text-[var(--color-status-confirmed)] flex items-center gap-1">
                    <Check className="w-3 h-3" /> Gespeichert
                  </span>
                )}
                <Button
                  size="sm"
                  onClick={handleProfileSave}
                  disabled={
                    profileLoading ||
                    !profile.firstName ||
                    !profile.lastName ||
                    !profile.email
                  }
                >
                  {profileLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    "Speichern"
                  )}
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
          <div className="px-6 py-6 space-y-5">
            <Input
              label="Aktuelles Passwort"
              type="password"
              value={password.current}
              onChange={(e) =>
                setPassword((p) => ({ ...p, current: e.target.value }))
              }
              autoComplete="current-password"
            />
            <Input
              label="Neues Passwort"
              type="password"
              value={password.next}
              onChange={(e) =>
                setPassword((p) => ({ ...p, next: e.target.value }))
              }
              autoComplete="new-password"
            />
            <Input
              label="Neues Passwort bestätigen"
              type="password"
              value={password.confirm}
              onChange={(e) =>
                setPassword((p) => ({ ...p, confirm: e.target.value }))
              }
              autoComplete="new-password"
            />
            <div className="flex items-center justify-end gap-3 pt-2 border-t border-[var(--color-surface-container-low)]">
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
                onClick={handlePasswordChange}
                disabled={
                  passwordLoading ||
                  !password.current ||
                  !password.next ||
                  !password.confirm
                }
              >
                {passwordLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  "Passwort ändern"
                )}
              </Button>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
