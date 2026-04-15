"use client";

import { useEffect, useState } from "react";
import { Smartphone, QrCode, Loader2, Copy, Check, RefreshCw } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";

interface TeamMember {
  userId: string;
  role: string;
  firstName: string;
  lastName: string;
  email: string;
}

interface QrData {
  token: string;
  expiresAt: string;
  qrValue: string;
}

export default function StaffAppPage() {
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedUser, setSelectedUser] = useState<string | null>(null);
  const [qrData, setQrData] = useState<QrData | null>(null);
  const [generating, setGenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [timeLeft, setTimeLeft] = useState(0);

  useEffect(() => {
    loadTeam();
  }, []);

  // Countdown timer for QR expiry
  useEffect(() => {
    if (!qrData) return;
    const interval = setInterval(() => {
      const remaining = Math.max(0, Math.floor((new Date(qrData.expiresAt).getTime() - Date.now()) / 1000));
      setTimeLeft(remaining);
      if (remaining === 0) {
        setQrData(null);
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [qrData]);

  async function loadTeam() {
    try {
      const res = await fetch("/api/admin/staff-app/team", { credentials: "include" });
      if (!res.ok) throw new Error();
      const data = await res.json();
      setMembers(data.members);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }

  async function generateQr(userId: string) {
    setGenerating(true);
    setSelectedUser(userId);
    try {
      const res = await fetch("/api/admin/staff-app/generate", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId }),
      });
      if (!res.ok) throw new Error();
      const data: QrData = await res.json();
      setQrData(data);
      setTimeLeft(Math.floor((new Date(data.expiresAt).getTime() - Date.now()) / 1000));
    } catch (err) {
      alert("Fehler beim Generieren des QR-Codes");
    } finally {
      setGenerating(false);
    }
  }

  function copyToken() {
    if (qrData) {
      navigator.clipboard.writeText(qrData.qrValue);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }

  const selectedMember = members.find((m) => m.userId === selectedUser);

  const roleLabels: Record<string, string> = {
    platform_admin: "Platform Admin",
    org_owner: "Organisation",
    restaurant_owner: "Inhaber",
    restaurant_manager: "Manager",
    host: "Gastgeber",
    viewer: "Nur Lesen",
  };

  return (
    <>
      <AdminHeader
        title="Staff App"
        subtitle="QR-Code Login für Mitarbeiter-Tablets"
      />

      <div className="p-6 space-y-6 max-w-4xl">
        {/* Intro */}
        <div className="bg-[var(--color-surface-container-low)] rounded-xl p-6 flex gap-4 items-start">
          <div className="w-10 h-10 rounded-lg bg-[var(--color-primary)] flex items-center justify-center shrink-0">
            <Smartphone className="w-5 h-5 text-[var(--color-on-primary)]" />
          </div>
          <div>
            <h3 className="font-semibold text-[var(--color-on-surface)] mb-1">
              Mitarbeiter anmelden
            </h3>
            <p className="text-sm text-[var(--color-on-surface-variant)]">
              Wählen Sie einen Mitarbeiter aus und lassen Sie den QR-Code auf dem Tablet scannen.
              Der Code ist 5 Minuten gültig und kann nur einmal verwendet werden.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Team members list */}
          <div className="bg-[var(--color-surface-container-low)] rounded-xl p-6">
            <h3 className="font-semibold text-[var(--color-on-surface)] mb-4">
              Team-Mitglieder
            </h3>

            {loading ? (
              <div className="flex justify-center py-8">
                <Loader2 className="w-6 h-6 animate-spin text-[var(--color-on-surface-variant)]" />
              </div>
            ) : members.length === 0 ? (
              <p className="text-sm text-[var(--color-on-surface-variant)] py-4">
                Keine Mitarbeiter gefunden. Laden Sie zuerst Teammitglieder ein.
              </p>
            ) : (
              <div className="space-y-2">
                {members.map((member) => (
                  <button
                    key={member.userId}
                    onClick={() => generateQr(member.userId)}
                    disabled={generating}
                    className={`w-full flex items-center gap-3 p-3 rounded-lg transition-colors text-left cursor-pointer ${
                      selectedUser === member.userId
                        ? "bg-[var(--color-primary-container)] text-[var(--color-on-primary-container)]"
                        : "hover:bg-[var(--color-surface-container)] text-[var(--color-on-surface)]"
                    }`}
                  >
                    <div className="w-9 h-9 rounded-full bg-[var(--color-surface-container-highest)] flex items-center justify-center shrink-0">
                      <span className="text-sm font-medium">
                        {member.firstName[0]}{member.lastName[0]}
                      </span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-sm truncate">
                        {member.firstName} {member.lastName}
                      </div>
                      <div className="text-xs opacity-60">
                        {roleLabels[member.role] ?? member.role}
                      </div>
                    </div>
                    <QrCode className="w-4 h-4 opacity-40 shrink-0" />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* QR Code display */}
          <div className="bg-[var(--color-surface-container-low)] rounded-xl p-6">
            <h3 className="font-semibold text-[var(--color-on-surface)] mb-4">
              QR-Code
            </h3>

            {generating ? (
              <div className="flex flex-col items-center justify-center py-12 gap-3">
                <Loader2 className="w-8 h-8 animate-spin text-[var(--color-primary)]" />
                <p className="text-sm text-[var(--color-on-surface-variant)]">
                  Code wird generiert…
                </p>
              </div>
            ) : qrData && selectedMember ? (
              <div className="flex flex-col items-center gap-4">
                <p className="text-sm text-[var(--color-on-surface-variant)]">
                  Login für <strong>{selectedMember.firstName} {selectedMember.lastName}</strong>
                </p>

                {/* QR Code rendered via API */}
                <div className="bg-white rounded-xl p-4 shadow-sm">
                  <img
                    src={`https://api.qrserver.com/v1/create-qr-code/?size=240x240&data=${encodeURIComponent(qrData.qrValue)}`}
                    alt="Login QR Code"
                    width={240}
                    height={240}
                    className="block"
                  />
                </div>

                {/* Timer */}
                <div className={`text-sm font-medium ${timeLeft < 60 ? "text-[var(--color-error)]" : "text-[var(--color-on-surface-variant)]"}`}>
                  Gültig noch {Math.floor(timeLeft / 60)}:{String(timeLeft % 60).padStart(2, "0")}
                </div>

                {/* Actions */}
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={copyToken}
                  >
                    {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                    {copied ? "Kopiert" : "Link kopieren"}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => generateQr(selectedUser!)}
                  >
                    <RefreshCw className="w-4 h-4" />
                    Neu generieren
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-12 gap-3 text-[var(--color-on-surface-variant)]">
                <QrCode className="w-12 h-12 opacity-30" />
                <p className="text-sm text-center">
                  Wählen Sie einen Mitarbeiter aus,<br />
                  um einen Login-QR-Code zu generieren.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Instructions */}
        <div className="bg-[var(--color-surface-container-low)] rounded-xl p-6">
          <h3 className="font-semibold text-[var(--color-on-surface)] mb-3">
            So funktioniert&apos;s
          </h3>
          <ol className="space-y-2 text-sm text-[var(--color-on-surface-variant)]">
            <li className="flex gap-3">
              <span className="w-6 h-6 rounded-full bg-[var(--color-primary)] text-[var(--color-on-primary)] flex items-center justify-center shrink-0 text-xs font-bold">1</span>
              Öffnen Sie die platzeo Staff App auf dem Tablet
            </li>
            <li className="flex gap-3">
              <span className="w-6 h-6 rounded-full bg-[var(--color-primary)] text-[var(--color-on-primary)] flex items-center justify-center shrink-0 text-xs font-bold">2</span>
              Tippen Sie auf „Mit QR-Code anmelden"
            </li>
            <li className="flex gap-3">
              <span className="w-6 h-6 rounded-full bg-[var(--color-primary)] text-[var(--color-on-primary)] flex items-center justify-center shrink-0 text-xs font-bold">3</span>
              Scannen Sie den QR-Code vom Bildschirm
            </li>
            <li className="flex gap-3">
              <span className="w-6 h-6 rounded-full bg-[var(--color-primary)] text-[var(--color-on-primary)] flex items-center justify-center shrink-0 text-xs font-bold">4</span>
              Das Tablet ist sofort angemeldet — fertig!
            </li>
          </ol>
        </div>
      </div>
    </>
  );
}
