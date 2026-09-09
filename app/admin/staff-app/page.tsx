"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  Smartphone,
  QrCode,
  Loader2,
  Copy,
  Check,
  CheckCircle2,
  RefreshCw,
  Lock,
  Unlock,
  LogOut,
  Trash2,
  ChevronRight,
  History,
  X,
} from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";

interface TeamMember {
  userId: string;
  role: string;
  firstName: string;
  lastName: string;
  email: string;
}

interface Device {
  id: string;
  userId: string;
  name: string;
  platform: string;
  model: string;
  appVersion: string;
  fingerprint: string;
  locked: boolean;
  lockedReason: string | null;
  lastSeenAt: string | null;
  firstSeenAt: string;
  activeSessions: number;
  firstName: string;
  lastName: string;
  email: string;
  userRole: string;
}

interface QrData {
  token: string;
  expiresAt: string;
  qrValue: string;
}

interface SessionRow {
  id: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  lastSeenAt: string | null;
  active: boolean;
}

const ROLE_LABELS: Record<string, string> = {
  platform_admin: "Platform Admin",
  org_owner: "Organisation",
  restaurant_owner: "Inhaber",
  manager: "Manager",
  host: "Gastgeber",
  viewer: "Nur Lesen",
};

function relativeTime(iso: string | null): string {
  if (!iso) return "Noch nie";
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.floor(diff / 60000);
  if (min < 1) return "gerade eben";
  if (min < 60) return `vor ${min} Min.`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `vor ${hr} Std.`;
  const d = Math.floor(hr / 24);
  if (d < 30) return `vor ${d} Tg.`;
  return new Date(iso).toLocaleDateString("de-DE");
}

export default function StaffAppPage() {
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  // `loading` = first load only (full spinner); `refreshing` = silent
  // background refetch after a mutation (list + selection stay put).
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const loadedRef = useRef(false);
  const [selectedUser, setSelectedUser] = useState<string | null>(null);

  const [qrData, setQrData] = useState<QrData | null>(null);
  const [qrImage, setQrImage] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [timeLeft, setTimeLeft] = useState(0);
  const [reauthDevice, setReauthDevice] = useState<Device | null>(null);
  const [qrIssuedAt, setQrIssuedAt] = useState<number>(0);

  const [sessionsOpenFor, setSessionsOpenFor] = useState<Device | null>(null);
  const [sessionRows, setSessionRows] = useState<SessionRow[] | null>(null);
  const [scanSuccess, setScanSuccess] = useState<{ deviceName: string; reauth: boolean } | null>(null);

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (!qrData) {
      setQrImage(null);
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(qrData.qrValue, { width: 200, margin: 1 })
      .then((url) => {
        if (!cancelled) setQrImage(url);
      })
      .catch(() => {
        if (!cancelled) setQrImage(null);
      });
    return () => {
      cancelled = true;
    };
  }, [qrData]);

  useEffect(() => {
    if (!qrData) return;
    const interval = setInterval(() => {
      const remaining = Math.max(
        0,
        Math.floor((new Date(qrData.expiresAt).getTime() - Date.now()) / 1000)
      );
      setTimeLeft(remaining);
      if (remaining === 0) setQrData(null);
    }, 1000);
    return () => clearInterval(interval);
  }, [qrData]);

  // Poll devices while a QR is active so a successful scan shows up immediately.
  useEffect(() => {
    if (!qrData || !selectedUser) return;
    const baselineIds = new Set(
      (devicesByUser.get(selectedUser) ?? []).map((d) => d.id)
    );
    const reauthId = reauthDevice?.id ?? null;
    const reauthName = reauthDevice?.name ?? "";
    const interval = setInterval(async () => {
      const res = await fetch("/api/admin/staff-app/devices", { credentials: "include" });
      if (!res.ok) return;
      const data = await res.json();
      setDevices(data.devices);
      if (reauthId) {
        const row = (data.devices as Device[]).find((d) => d.id === reauthId);
        const seen = row?.lastSeenAt ? new Date(row.lastSeenAt).getTime() : 0;
        if (seen > qrIssuedAt) {
          setQrData(null);
          setReauthDevice(null);
          setScanSuccess({ deviceName: reauthName || "Unbenanntes Gerät", reauth: true });
        }
      } else {
        const userDevices = (data.devices as Device[]).filter((d) => d.userId === selectedUser);
        const newDevice = userDevices.find((d) => !baselineIds.has(d.id));
        if (newDevice) {
          setQrData(null);
          setScanSuccess({ deviceName: newDevice.name || "Unbenanntes Gerät", reauth: false });
        }
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [qrData, selectedUser, reauthDevice, qrIssuedAt]);

  // Auto-dismiss the success banner after a few seconds.
  useEffect(() => {
    if (!scanSuccess) return;
    const t = setTimeout(() => setScanSuccess(null), 6000);
    return () => clearTimeout(t);
  }, [scanSuccess]);

  async function load() {
    const initial = !loadedRef.current;
    if (initial) setLoading(true);
    else setRefreshing(true);
    try {
      const [teamRes, devicesRes] = await Promise.all([
        fetch("/api/admin/staff-app/team", { credentials: "include" }),
        fetch("/api/admin/staff-app/devices", { credentials: "include" }),
      ]);
      if (teamRes.ok) setMembers((await teamRes.json()).members);
      if (devicesRes.ok) setDevices((await devicesRes.json()).devices);
      loadedRef.current = true;
    } finally {
      if (initial) setLoading(false);
      setRefreshing(false);
    }
  }

  async function generateQr(userId: string) {
    setGenerating(true);
    setSelectedUser(userId);
    setReauthDevice(null);
    setQrData(null);
    setScanSuccess(null);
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
      setQrIssuedAt(Date.now());
      setTimeLeft(Math.floor((new Date(data.expiresAt).getTime() - Date.now()) / 1000));
    } catch {
      alert("Fehler beim Generieren des QR-Codes");
    } finally {
      setGenerating(false);
    }
  }

  async function reauthenticateDevice(device: Device) {
    if (device.locked) {
      alert("Das Gerät ist gesperrt. Bitte zuerst entsperren.");
      return;
    }
    if (
      !confirm(
        `Gerät "${device.name || "Unbenannt"}" neu anmelden? Alle aktiven Sitzungen werden beendet; bestehende Berechtigungen bleiben erhalten.`
      )
    )
      return;
    setGenerating(true);
    setSelectedUser(device.userId);
    setReauthDevice(device);
    setQrData(null);
    setScanSuccess(null);
    try {
      const res = await fetch("/api/admin/staff-app/generate", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId: device.id }),
      });
      if (!res.ok) throw new Error();
      const data: QrData = await res.json();
      setQrData(data);
      setQrIssuedAt(Date.now());
      setTimeLeft(Math.floor((new Date(data.expiresAt).getTime() - Date.now()) / 1000));
    } catch {
      setReauthDevice(null);
      alert("Fehler beim Generieren des QR-Codes");
    } finally {
      setGenerating(false);
    }
  }

  async function toggleLock(device: Device) {
    const locking = !device.locked;
    if (locking && !confirm(`Gerät "${device.name || "Unbenannt"}" sperren? Aktive Sitzungen werden beendet.`)) return;
    const res = await fetch(`/api/admin/staff-app/devices/${device.id}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ locked: locking }),
    });
    if (!res.ok) {
      alert("Aktion fehlgeschlagen");
      return;
    }
    await load();
  }

  async function revokeSessions(device: Device) {
    if (!confirm(`Alle aktiven Sitzungen für "${device.name || "Unbenannt"}" beenden?`)) return;
    const res = await fetch(`/api/admin/staff-app/devices/${device.id}/sessions`, {
      method: "DELETE",
      credentials: "include",
    });
    if (!res.ok) {
      alert("Abmelden fehlgeschlagen");
      return;
    }
    await load();
  }

  async function removeDevice(device: Device) {
    if (!confirm(`Gerät "${device.name || "Unbenannt"}" entfernen? Dies kann nicht rückgängig gemacht werden.`)) return;
    const res = await fetch(`/api/admin/staff-app/devices/${device.id}`, {
      method: "DELETE",
      credentials: "include",
    });
    if (!res.ok) {
      alert("Entfernen fehlgeschlagen");
      return;
    }
    await load();
  }

  async function renameDevice(device: Device) {
    const name = prompt("Neuer Name für das Gerät", device.name);
    if (name == null || name === device.name) return;
    const res = await fetch(`/api/admin/staff-app/devices/${device.id}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    if (!res.ok) {
      alert("Umbenennen fehlgeschlagen");
      return;
    }
    await load();
  }

  async function openSessions(device: Device) {
    setSessionsOpenFor(device);
    setSessionRows(null);
    const res = await fetch(`/api/admin/staff-app/devices/${device.id}/sessions`, {
      credentials: "include",
    });
    if (res.ok) {
      const data = await res.json();
      setSessionRows(data.sessions);
    } else {
      setSessionRows([]);
    }
  }

  function copyToken() {
    if (!qrData) return;
    navigator.clipboard.writeText(qrData.qrValue);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  const devicesByUser = useMemo(() => {
    const map = new Map<string, Device[]>();
    for (const d of devices) {
      if (!map.has(d.userId)) map.set(d.userId, []);
      map.get(d.userId)!.push(d);
    }
    return map;
  }, [devices]);

  const selectedMember = members.find((m) => m.userId === selectedUser);
  const selectedDevices = selectedUser ? devicesByUser.get(selectedUser) ?? [] : [];

  return (
    <>
      <AdminHeader title="Staff App" subtitle="Benutzer, Geräte und Sitzungen verwalten" />

      <div className="p-6 space-y-6 max-w-6xl">
        <div className="bg-[var(--color-surface-container-low)] rounded-xl p-6 flex gap-4 items-start">
          <div className="w-10 h-10 rounded-lg bg-[var(--color-primary)] flex items-center justify-center shrink-0">
            <Smartphone className="w-5 h-5 text-[var(--color-on-primary)]" />
          </div>
          <div>
            <h3 className="font-semibold text-[var(--color-on-surface)] mb-1">
              Staff App verwalten
            </h3>
            <p className="text-sm text-[var(--color-on-surface-variant)]">
              Wählen Sie einen Mitarbeiter, um dessen Geräte zu sehen, einzelne Geräte zu
              sperren, Sitzungen einzusehen oder ein neues Tablet per QR-Code anzumelden.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-6">
          {/* Team list */}
          <div className="bg-[var(--color-surface-container-low)] rounded-xl p-4">
            <h3 className="font-semibold text-[var(--color-on-surface)] mb-3 px-2 flex items-center gap-2">
              Team
              {refreshing && (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--color-on-surface-variant)]" aria-label="Aktualisiere…" />
              )}
            </h3>
            {loading ? (
              <div className="flex justify-center py-8">
                <Loader2 className="w-6 h-6 animate-spin text-[var(--color-on-surface-variant)]" />
              </div>
            ) : members.length === 0 ? (
              <p className="text-sm text-[var(--color-on-surface-variant)] p-3">
                Keine Mitarbeiter. Laden Sie zuerst Teammitglieder ein.
              </p>
            ) : (
              <div className="space-y-1">
                {members.map((m) => {
                  const count = devicesByUser.get(m.userId)?.length ?? 0;
                  const lockedCount = devicesByUser.get(m.userId)?.filter((d) => d.locked).length ?? 0;
                  const active = selectedUser === m.userId;
                  return (
                    <button
                      key={m.userId}
                      onClick={() => setSelectedUser(m.userId)}
                      className={`w-full flex items-center gap-3 p-2.5 rounded-lg text-left cursor-pointer transition-colors ${
                        active
                          ? "bg-[var(--color-primary-container)] text-[var(--color-on-primary-container)]"
                          : "hover:bg-[var(--color-surface-container)] text-[var(--color-on-surface)]"
                      }`}
                    >
                      <div className="w-9 h-9 rounded-full bg-[var(--color-surface-container-highest)] flex items-center justify-center shrink-0">
                        <span className="text-sm font-medium">
                          {m.firstName[0]}
                          {m.lastName[0]}
                        </span>
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-sm truncate">
                          {m.firstName} {m.lastName}
                        </div>
                        <div className="text-xs opacity-60">
                          {ROLE_LABELS[m.role] ?? m.role}
                          {count > 0 && (
                            <>
                              {" · "}
                              {count} Gerät{count === 1 ? "" : "e"}
                              {lockedCount > 0 && ` (${lockedCount} gesperrt)`}
                            </>
                          )}
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 opacity-40 shrink-0" />
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right pane */}
          <div className="space-y-6 min-w-0">
            {!selectedMember ? (
              <div className="bg-[var(--color-surface-container-low)] rounded-xl p-12 flex flex-col items-center text-center gap-3 text-[var(--color-on-surface-variant)]">
                <Smartphone className="w-10 h-10 opacity-30" />
                <p className="text-sm">
                  Wählen Sie links einen Mitarbeiter.
                </p>
              </div>
            ) : (
              <>
                <div className="bg-[var(--color-surface-container-low)] rounded-xl p-6">
                  <div className="flex items-start justify-between gap-4 flex-wrap">
                    <div>
                      <h3 className="font-semibold text-[var(--color-on-surface)]">
                        {selectedMember.firstName} {selectedMember.lastName}
                      </h3>
                      <p className="text-sm text-[var(--color-on-surface-variant)]">
                        {selectedMember.email} · {ROLE_LABELS[selectedMember.role] ?? selectedMember.role}
                      </p>
                    </div>
                    <Button onClick={() => generateQr(selectedMember.userId)} disabled={generating}>
                      <QrCode className="w-4 h-4" />
                      Neues Gerät anmelden
                    </Button>
                  </div>

                  {(generating || qrData || scanSuccess) && (
                    <div className="mt-6 pt-6 border-t border-[var(--color-outline-variant)]">
                      {scanSuccess ? (
                        <div className="flex items-start gap-3 rounded-xl bg-[var(--color-primary)] text-[var(--color-on-primary)] p-4">
                          <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
                          <div className="flex-1 text-sm">
                            <div className="font-semibold">
                              {scanSuccess.reauth
                                ? "Neuanmeldung erfolgreich"
                                : "Gerät erfolgreich angemeldet"}
                            </div>
                            <div className="mt-0.5">
                              {scanSuccess.deviceName} ist jetzt verbunden.
                            </div>
                          </div>
                          <button
                            onClick={() => setScanSuccess(null)}
                            className="p-1 rounded-lg hover:bg-white/15"
                            aria-label="Schließen"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      ) : generating ? (
                        <div className="flex items-center gap-3 text-sm text-[var(--color-on-surface-variant)]">
                          <Loader2 className="w-4 h-4 animate-spin" /> Code wird generiert…
                        </div>
                      ) : qrData ? (
                        <div className="flex flex-col md:flex-row gap-6 items-start">
                          <div className="bg-white rounded-xl p-3 shadow-sm shrink-0">
                            {qrImage ? (
                              <img
                                src={qrImage}
                                alt="Login QR Code"
                                width={200}
                                height={200}
                                className="block"
                              />
                            ) : (
                              <div className="w-[200px] h-[200px] flex items-center justify-center">
                                <Loader2 className="w-5 h-5 animate-spin text-[var(--color-on-surface-variant)]" />
                              </div>
                            )}
                          </div>
                          <div className="space-y-3 text-sm">
                            {reauthDevice ? (
                              <p className="text-[var(--color-on-surface-variant)]">
                                Neuanmeldung für{" "}
                                <span className="font-medium text-[var(--color-on-surface)]">
                                  {reauthDevice.name || "Unbenanntes Gerät"}
                                </span>
                                . Bestehende Berechtigungen bleiben erhalten, aktive
                                Sitzungen werden beim Scan beendet.
                              </p>
                            ) : (
                              <p className="text-[var(--color-on-surface-variant)]">
                                In der Staff App „Mit QR-Code anmelden" wählen und scannen.
                              </p>
                            )}
                            <div
                              className={`font-medium ${
                                timeLeft < 60
                                  ? "text-[var(--color-error)]"
                                  : "text-[var(--color-on-surface-variant)]"
                              }`}
                            >
                              Gültig noch {Math.floor(timeLeft / 60)}:
                              {String(timeLeft % 60).padStart(2, "0")}
                            </div>
                            <div className="flex gap-2">
                              <Button variant="secondary" size="sm" onClick={copyToken}>
                                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                                {copied ? "Kopiert" : "Link kopieren"}
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() =>
                                  reauthDevice
                                    ? reauthenticateDevice(reauthDevice)
                                    : generateQr(selectedMember.userId)
                                }
                              >
                                <RefreshCw className="w-4 h-4" />
                                Neu generieren
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => {
                                  setQrData(null);
                                  setReauthDevice(null);
                                }}
                              >
                                <X className="w-4 h-4" />
                                Abbrechen
                              </Button>
                            </div>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>

                <div className="bg-[var(--color-surface-container-low)] rounded-xl p-6">
                  <h3 className="font-semibold text-[var(--color-on-surface)] mb-4">
                    Geräte ({selectedDevices.length})
                  </h3>

                  {selectedDevices.length === 0 ? (
                    <p className="text-sm text-[var(--color-on-surface-variant)] py-4">
                      Noch keine Geräte angemeldet. Generieren Sie oben einen QR-Code.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {selectedDevices.map((d) => (
                        <div
                          key={d.id}
                          className={`rounded-xl p-4 border ${
                            d.locked
                              ? "border-[var(--color-error)] bg-[var(--color-error-container)]/30"
                              : "border-[var(--color-outline-variant)] bg-[var(--color-surface-container)]"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-4 flex-wrap">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-medium text-[var(--color-on-surface)]">
                                  {d.name || "Unbenanntes Gerät"}
                                </span>
                                {d.locked && (
                                  <span className="text-xs px-2 py-0.5 rounded-full bg-[var(--color-error)] text-[var(--color-on-error)]">
                                    Gesperrt
                                  </span>
                                )}
                                {!d.locked && d.activeSessions > 0 && (
                                  <span className="text-xs px-2 py-0.5 rounded-full bg-[var(--color-primary-container)] text-[var(--color-on-primary-container)]">
                                    Aktiv
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-[var(--color-on-surface-variant)] mt-1 space-y-0.5">
                                <div>
                                  {[d.platform, d.model, d.appVersion && `v${d.appVersion}`]
                                    .filter(Boolean)
                                    .join(" · ") || "Keine Geräteinfo"}
                                </div>
                                <div>
                                  Zuletzt aktiv: {relativeTime(d.lastSeenAt)} ·{" "}
                                  {d.activeSessions} aktive Sitzung
                                  {d.activeSessions === 1 ? "" : "en"}
                                </div>
                                {d.locked && d.lockedReason && (
                                  <div className="text-[var(--color-error)]">
                                    Grund: {d.lockedReason}
                                  </div>
                                )}
                              </div>
                            </div>
                            <div className="flex gap-2 flex-wrap">
                              <Button size="sm" variant="secondary" onClick={() => openSessions(d)}>
                                <History className="w-4 h-4" />
                                Sitzungen
                              </Button>
                              {!d.locked && (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => reauthenticateDevice(d)}
                                  disabled={generating}
                                >
                                  <QrCode className="w-4 h-4" />
                                  Neu anmelden
                                </Button>
                              )}
                              <Button size="sm" variant="secondary" onClick={() => renameDevice(d)}>
                                Umbenennen
                              </Button>
                              {d.activeSessions > 0 && !d.locked && (
                                <Button size="sm" variant="secondary" onClick={() => revokeSessions(d)}>
                                  <LogOut className="w-4 h-4" />
                                  Abmelden
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant={d.locked ? "secondary" : "secondary"}
                                onClick={() => toggleLock(d)}
                              >
                                {d.locked ? (
                                  <>
                                    <Unlock className="w-4 h-4" />
                                    Entsperren
                                  </>
                                ) : (
                                  <>
                                    <Lock className="w-4 h-4" />
                                    Sperren
                                  </>
                                )}
                              </Button>
                              <Button size="sm" variant="secondary" onClick={() => removeDevice(d)}>
                                <Trash2 className="w-4 h-4" />
                              </Button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Sessions modal */}
      {sessionsOpenFor && (
        <div
          className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
          onClick={() => setSessionsOpenFor(null)}
        >
          <div
            className="bg-[var(--color-surface)] rounded-xl max-w-2xl w-full max-h-[80vh] overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-6 flex items-center justify-between border-b border-[var(--color-outline-variant)]">
              <div>
                <h3 className="font-semibold text-[var(--color-on-surface)]">
                  Sitzungen - {sessionsOpenFor.name || "Unbenanntes Gerät"}
                </h3>
                <p className="text-xs text-[var(--color-on-surface-variant)]">
                  Fingerprint: <code>{sessionsOpenFor.fingerprint.slice(0, 16)}…</code>
                </p>
              </div>
              <button
                onClick={() => setSessionsOpenFor(null)}
                className="p-2 rounded-lg hover:bg-[var(--color-surface-container)]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="overflow-y-auto p-6">
              {sessionRows == null ? (
                <div className="flex justify-center py-8">
                  <Loader2 className="w-6 h-6 animate-spin text-[var(--color-on-surface-variant)]" />
                </div>
              ) : sessionRows.length === 0 ? (
                <p className="text-sm text-[var(--color-on-surface-variant)]">
                  Keine Sitzungen.
                </p>
              ) : (
                <div className="space-y-2">
                  {sessionRows.map((s) => (
                    <div
                      key={s.id}
                      className="p-3 rounded-lg bg-[var(--color-surface-container-low)] text-sm"
                    >
                      <div className="flex items-center justify-between gap-3 flex-wrap">
                        <div>
                          <div className="font-medium text-[var(--color-on-surface)]">
                            Angemeldet: {new Date(s.createdAt).toLocaleString("de-DE")}
                          </div>
                          <div className="text-xs text-[var(--color-on-surface-variant)]">
                            Letzte Aktivität: {relativeTime(s.lastSeenAt)} · Läuft ab:{" "}
                            {new Date(s.expiresAt).toLocaleDateString("de-DE")}
                            {s.revokedAt && (
                              <>
                                {" "}
                                · Widerrufen: {new Date(s.revokedAt).toLocaleString("de-DE")}
                              </>
                            )}
                          </div>
                        </div>
                        <span
                          className={`text-xs px-2 py-0.5 rounded-full ${
                            s.active
                              ? "bg-[var(--color-primary-container)] text-[var(--color-on-primary-container)]"
                              : "bg-[var(--color-surface-container-highest)] text-[var(--color-on-surface-variant)]"
                          }`}
                        >
                          {s.active ? "Aktiv" : "Beendet"}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
