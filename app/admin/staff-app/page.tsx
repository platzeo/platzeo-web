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
  SlidersHorizontal,
  X,
} from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/components/access-provider";
import { DeviceAccessChooser, deviceScopeLabel } from "@/components/admin/access/device-access";
import { PermissionSummary } from "@/components/admin/access/permission-picker";
import { accessRequest } from "@/components/admin/access/request";
import type { TeamData } from "@/components/admin/access/team-page";
import { sanitizePermissions, type Permission } from "@/lib/permissions/catalogue";
import {
  DEVICE_NEVER,
  DEVICE_PERMISSION_LIST,
  effectiveDevicePermissions,
} from "@/lib/permissions/describe";

/** A team member as this page needs it; from GET /api/admin/team. */
interface TeamMember {
  userId: string;
  role: string;
  roleLabel: string;
  customRole: { id: string; name: string } | null;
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
  /** The set the device is limited to; null: everything its person's role allows on a device. */
  permissions: unknown;
  roleLabel: string;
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

type DeviceAction = "rename" | "lock" | "unlock" | "signout" | "remove";

/** What a question asks, and the label of the button that confirms it. */
const DEVICE_QUESTIONS: Record<Exclude<DeviceAction, "rename">, { text: string; confirm: string; destructive: boolean }> = {
  lock: {
    text: "Das Gerät wird sofort abgemeldet und kann nicht neu angemeldet werden, bis Sie es entsperren.",
    confirm: "Gerät sperren",
    destructive: true,
  },
  unlock: {
    text: "Das Gerät kann danach wieder per QR-Code angemeldet werden. Frühere Sitzungen bleiben beendet.",
    confirm: "Gerät entsperren",
    destructive: false,
  },
  signout: {
    text: "Alle aktiven Sitzungen dieses Geräts werden beendet. Das Gerät bleibt in der Liste und kann per QR-Code neu angemeldet werden.",
    confirm: "Gerät abmelden",
    destructive: true,
  },
  remove: {
    text: "Das Gerät wird abgemeldet und aus der Liste entfernt. Das lässt sich nicht rückgängig machen; für eine neue Anmeldung koppeln Sie es wie ein neues Gerät.",
    confirm: "Gerät entfernen",
    destructive: true,
  },
};

const DEVICE_QUESTION_TITLES: Record<Exclude<DeviceAction, "rename">, (name: string) => string> = {
  lock: (name) => `${name} sperren?`,
  unlock: (name) => `${name} entsperren?`,
  signout: (name) => `${name} abmelden?`,
  remove: (name) => `${name} entfernen?`,
};

/** The stored set of a device as the pickers need it. */
function storedSet(device: Device): Permission[] | null {
  return device.permissions === null || device.permissions === undefined
    ? null
    : sanitizePermissions(device.permissions);
}

/** Visible keyboard focus on the page's own controls. */
const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-surface-container-low)]";

const ERROR_FALLBACK = "Das hat nicht funktioniert. Bitte versuchen Sie es erneut.";

function messageOf(err: unknown): string {
  return err instanceof Error && err.message ? err.message : ERROR_FALLBACK;
}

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
  const { can, overview } = useAccess();
  const mayPair = can("devices.pair");
  const mayManage = can("devices.manage");
  // Roles with their permissions, to show what a device ends up with.
  const [team, setTeam] = useState<TeamData | null>(null);
  const [members, setMembers] = useState<TeamMember[]>([]);
  // The member a new device is being set up for, and the device whose set is edited.
  const [pairingFor, setPairingFor] = useState<string | null>(null);
  const [editingAccess, setEditingAccess] = useState<string | null>(null);
  const [accessSaving, setAccessSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The question that is open for one device (rename, lock, sign out, remove).
  const [deviceAction, setDeviceAction] = useState<{ id: string; what: DeviceAction } | null>(null);
  const [deviceBusy, setDeviceBusy] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const detailRef = useRef<HTMLDivElement>(null);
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
    // Once, when the page opens; `load` is a new function on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    // `devicesByUser` is left out on purpose: the baseline is the list at the
    // moment the code is shown, and every poll below changes that list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
      const [teamData, devicesRes] = await Promise.all([
        // The full team list: it carries each role's permissions, which the
        // device summaries and the guard rails below need.
        can("staff.read") ? accessRequest<TeamData>("/api/admin/team").catch(() => null) : null,
        fetch("/api/admin/staff-app/devices", { credentials: "include" }),
      ]);
      const deviceRows: Device[] = devicesRes.ok ? (await devicesRes.json()).devices : [];
      if (devicesRes.ok) setDevices(deviceRows);
      if (teamData) {
        setTeam(teamData);
        setMembers(teamData.members);
      } else if (devicesRes.ok) {
        // Without access to the team list: the people who have a device.
        const seen = new Map<string, TeamMember>();
        for (const d of deviceRows) {
          if (seen.has(d.userId)) continue;
          seen.set(d.userId, {
            userId: d.userId,
            role: d.userRole,
            roleLabel: d.roleLabel,
            customRole: null,
            firstName: d.firstName,
            lastName: d.lastName,
            email: d.email,
          });
        }
        setMembers([...seen.values()]);
      }
      loadedRef.current = true;
    } finally {
      if (initial) setLoading(false);
      setRefreshing(false);
    }
  }

  // What the new device was set up with, for "Neu generieren".
  const lastPairing = useRef<Permission[] | null>(null);

  async function generateQr(userId: string, permissions: Permission[] | null) {
    lastPairing.current = permissions;
    setGenerating(true);
    setSelectedUser(userId);
    setReauthDevice(null);
    setQrData(null);
    setScanSuccess(null);
    setActionError(null);
    setNotice(null);
    try {
      const data = await accessRequest<QrData>("/api/admin/staff-app/generate", {
        json: { userId, permissions },
      });
      setPairingFor(null);
      setQrData(data);
      setQrIssuedAt(Date.now());
      setTimeLeft(Math.floor((new Date(data.expiresAt).getTime() - Date.now()) / 1000));
    } catch (err) {
      setActionError(messageOf(err));
    } finally {
      setGenerating(false);
    }
  }

  /** Change what a paired device may do (decision R8). */
  async function saveDeviceAccess(device: Device, permissions: Permission[] | null) {
    setAccessSaving(true);
    setActionError(null);
    try {
      await accessRequest(`/api/admin/staff-app/devices/${device.id}`, {
        method: "PATCH",
        json: { permissions },
      });
      setEditingAccess(null);
      setNotice(
        `${device.name || "Das Gerät"} arbeitet ab der nächsten Anfrage mit dem Umfang „${deviceScopeLabel(permissions)}“.`,
      );
      await load();
    } catch (err) {
      setActionError(messageOf(err));
    } finally {
      setAccessSaving(false);
    }
  }

  function selectMember(userId: string) {
    setSelectedUser(userId);
    setPairingFor(null);
    setEditingAccess(null);
    setActionError(null);
    setNotice(null);
    // On a phone the details are below the list.
    window.setTimeout(() => {
      if (window.innerWidth < 1024) detailRef.current?.scrollIntoView({ block: "start" });
    }, 0);
  }

  async function reauthenticateDevice(device: Device) {
    // The button is not offered for a locked device.
    if (device.locked) return;
    setDeviceAction(null);
    setGenerating(true);
    setSelectedUser(device.userId);
    setReauthDevice(device);
    setQrData(null);
    setScanSuccess(null);
    setPairingFor(null);
    setEditingAccess(null);
    setActionError(null);
    setNotice(null);
    try {
      const data = await accessRequest<QrData>("/api/admin/staff-app/generate", {
        json: { deviceId: device.id },
      });
      setQrData(data);
      setQrIssuedAt(Date.now());
      setTimeLeft(Math.floor((new Date(data.expiresAt).getTime() - Date.now()) / 1000));
    } catch (err) {
      setReauthDevice(null);
      setActionError(messageOf(err));
    } finally {
      setGenerating(false);
    }
  }

  /** Lock, unlock, sign out, remove or rename a device; errors stay in the page. */
  async function runDeviceAction(device: Device, what: DeviceAction, name?: string) {
    setDeviceBusy(true);
    setActionError(null);
    const label = device.name || "Das Gerät";
    try {
      if (what === "remove") {
        await accessRequest(`/api/admin/staff-app/devices/${device.id}`, { method: "DELETE" });
        setNotice(`${label} wurde entfernt und abgemeldet.`);
      } else if (what === "signout") {
        await accessRequest(`/api/admin/staff-app/devices/${device.id}/sessions`, { method: "DELETE" });
        setNotice(`${label} wurde abgemeldet. Es kann per QR-Code neu angemeldet werden.`);
      } else if (what === "rename") {
        const next = (name ?? "").trim();
        await accessRequest(`/api/admin/staff-app/devices/${device.id}`, {
          method: "PATCH",
          json: { name: next },
        });
        setNotice(`Das Gerät heißt jetzt „${next || "Unbenanntes Gerät"}“.`);
      } else {
        await accessRequest(`/api/admin/staff-app/devices/${device.id}`, {
          method: "PATCH",
          json: { locked: what === "lock" },
        });
        setNotice(
          what === "lock"
            ? `${label} ist gesperrt und wurde abgemeldet.`
            : `${label} ist entsperrt. Es muss per QR-Code neu angemeldet werden.`,
        );
      }
      setDeviceAction(null);
      await load();
    } catch (err) {
      setActionError(messageOf(err));
    } finally {
      setDeviceBusy(false);
    }
  }

  function askDevice(device: Device, what: DeviceAction) {
    setPairingFor(null);
    setEditingAccess(null);
    setActionError(null);
    setNotice(null);
    setRenameValue(device.name ?? "");
    setDeviceAction({ id: device.id, what });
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

  // What the selected person's role holds here; null when the team list
  // (and with it the roles) is not open to the signed-in person.
  const selectedRolePermissions: Permission[] | null = useMemo(() => {
    if (!team || !selectedMember) return null;
    if (selectedMember.customRole) {
      return team.customRoles.find((r) => r.id === selectedMember.customRole!.id)?.permissions ?? [];
    }
    return team.roles.find((r) => r.key === selectedMember.role)?.permissions ?? [];
  }, [team, selectedMember]);

  // Nobody pairs a device for somebody who holds more than they do: the
  // device would lend them those rights. The server refuses it too.
  const aboveMe =
    selectedRolePermissions !== null &&
    selectedRolePermissions.some((p) => !overview.permissions.includes(p));
  const selectedName = selectedMember
    ? `${selectedMember.firstName} ${selectedMember.lastName}`.trim()
    : "";

  return (
    <>
      <AdminHeader title="Staff App" subtitle="Geräte des Teams und was sie dürfen" />

      <div className="p-4 sm:p-6 space-y-6 max-w-6xl">
        <div className="bg-[var(--color-surface-container-low)] rounded-xl p-5 sm:p-6 flex gap-4 items-start">
          <div className="w-10 h-10 rounded-lg bg-[var(--color-primary)] hidden sm:flex items-center justify-center shrink-0">
            <Smartphone className="w-5 h-5 text-[var(--color-on-primary)]" />
          </div>
          <div className="min-w-0">
            <h3 className="font-semibold text-[var(--color-on-surface)] mb-1">
              Staff App verwalten
            </h3>
            <p className="text-sm leading-relaxed text-[var(--color-on-surface-variant)] max-w-3xl">
              Wählen Sie eine Person, um ihre Geräte zu sehen, ein Tablet oder Handy per QR-Code
              anzumelden und festzulegen, was es darf. Ein Gerät arbeitet immer mit der Rolle der
              Person, für die es gekoppelt ist, und kann nie mehr als sie.
            </p>
            <p className="mt-2 text-sm leading-relaxed text-[var(--color-on-surface-variant)] max-w-3xl">
              {DEVICE_NEVER}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-6">
          {/* Team list */}
          <div className="bg-[var(--color-surface-container-low)] rounded-xl p-4 self-start">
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
                Noch niemand im Team. Laden Sie zuerst unter Einstellungen, Team jemanden ein.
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
                      onClick={() => selectMember(m.userId)}
                      aria-pressed={active}
                      className={`w-full flex items-center gap-3 p-2.5 rounded-lg text-left cursor-pointer transition-colors ${FOCUS_RING} ${
                        active
                          ? "bg-[var(--color-primary-container)] text-[var(--color-on-primary-container)]"
                          : "hover:bg-[var(--color-surface-container)] text-[var(--color-on-surface)]"
                      }`}
                    >
                      <div className="w-9 h-9 rounded-full bg-[var(--color-surface-container-highest)] text-[var(--color-on-surface)] flex items-center justify-center shrink-0">
                        <span className="text-sm font-medium">
                          {m.firstName[0]}
                          {m.lastName[0]}
                        </span>
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-sm truncate">
                          {m.firstName} {m.lastName}
                        </div>
                        <div className="text-xs opacity-75 truncate">
                          {m.roleLabel}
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
          <div className="space-y-6 min-w-0 scroll-mt-4" ref={detailRef}>
            {!selectedMember ? (
              <div className="bg-[var(--color-surface-container-low)] rounded-xl p-12 flex flex-col items-center text-center gap-3 text-[var(--color-on-surface-variant)]">
                <Smartphone className="w-10 h-10 opacity-30" />
                <p className="text-sm">Wählen Sie eine Person aus dem Team.</p>
              </div>
            ) : (
              <>
                <div className="bg-[var(--color-surface-container-low)] rounded-xl p-5 sm:p-6">
                  <div className="flex items-start justify-between gap-4 flex-wrap">
                    <div className="min-w-0">
                      <h3 className="font-semibold text-[var(--color-on-surface)] break-words">
                        {selectedName}
                      </h3>
                      <p className="text-sm text-[var(--color-on-surface-variant)] break-all">
                        {selectedMember.email}
                      </p>
                      <p className="text-sm text-[var(--color-on-surface-variant)] break-words">
                        Rolle in diesem Restaurant: {selectedMember.roleLabel}
                      </p>
                    </div>
                    {mayPair && !aboveMe && selectedRolePermissions !== null && pairingFor !== selectedMember.userId && (
                      <Button
                        className={FOCUS_RING}
                        onClick={() => {
                          setQrData(null);
                          setReauthDevice(null);
                          setScanSuccess(null);
                          setActionError(null);
                          setNotice(null);
                          setEditingAccess(null);
                          setPairingFor(selectedMember.userId);
                        }}
                        disabled={generating}
                      >
                        <QrCode className="w-4 h-4" />
                        Neues Gerät anmelden
                      </Button>
                    )}
                  </div>

                  {mayPair && aboveMe && (
                    <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
                      {selectedName} hat in diesem Restaurant mehr Rechte als Sie. Ein Gerät für
                      diese Person kann nur koppeln, wer mindestens dieselben Rechte hat.
                    </p>
                  )}
                  {!mayPair && (
                    <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
                      Sie können die Geräte ansehen. Neue Geräte koppelt, wer in diesem Restaurant
                      Geräte koppeln darf.
                    </p>
                  )}

                  {notice && (
                    <p
                      role="status"
                      className="mt-4 pl-4 text-sm leading-relaxed text-[var(--color-on-surface)]"
                      style={{ borderLeft: "4px solid var(--color-primary)" }}
                    >
                      {notice}
                    </p>
                  )}
                  {actionError && !pairingFor && !editingAccess && !deviceAction && (
                    <p role="alert" className="mt-4 text-sm leading-relaxed text-[var(--color-error)]">
                      {actionError}
                    </p>
                  )}

                  {pairingFor === selectedMember.userId && selectedRolePermissions !== null && (
                    <div className="mt-6 pt-6 border-t border-[var(--color-outline-variant)]">
                      <h4 className="text-sm font-semibold text-[var(--color-on-surface)]">
                        Neues Gerät für {selectedName}
                      </h4>
                      <div className="mt-3">
                        <DeviceAccessChooser
                          personName={selectedName}
                          roleLabel={selectedMember.roleLabel}
                          rolePermissions={selectedRolePermissions}
                          heldPermissions={overview.permissions}
                          submitLabel="QR-Code erzeugen"
                          pendingLabel="Code wird erzeugt …"
                          pending={generating}
                          error={actionError}
                          onSubmit={(permissions) => generateQr(selectedMember.userId, permissions)}
                          onCancel={() => {
                            setPairingFor(null);
                            setActionError(null);
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {!pairingFor && (generating || qrData || scanSuccess) && (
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
                              // A data URL drawn in the browser: nothing for next/image to optimise.
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={qrImage}
                                alt="QR-Code für die Anmeldung in der Staff App"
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
                          <div className="space-y-3 text-sm min-w-0">
                            {reauthDevice ? (
                              <p className="text-[var(--color-on-surface-variant)]">
                                Neuanmeldung für{" "}
                                <span className="font-medium text-[var(--color-on-surface)]">
                                  {reauthDevice.name || "Unbenanntes Gerät"}
                                </span>
                                . Was das Gerät darf ({deviceScopeLabel(storedSet(reauthDevice))}),
                                bleibt erhalten; aktive Sitzungen werden beim Scan beendet.
                              </p>
                            ) : (
                              <p className="text-[var(--color-on-surface-variant)]">
                                In der Staff App „Mit QR-Code anmelden“ wählen und scannen. Das
                                Gerät bekommt den Umfang „{deviceScopeLabel(lastPairing.current)}“.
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
                            <div className="flex gap-2 flex-wrap">
                              <Button variant="secondary" size="sm" onClick={copyToken} className={FOCUS_RING}>
                                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                                {copied ? "Kopiert" : "Link kopieren"}
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                className={FOCUS_RING}
                                onClick={() =>
                                  reauthDevice
                                    ? reauthenticateDevice(reauthDevice)
                                    : generateQr(selectedMember.userId, lastPairing.current)
                                }
                              >
                                <RefreshCw className="w-4 h-4" />
                                Neu generieren
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                className={FOCUS_RING}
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

                <div className="bg-[var(--color-surface-container-low)] rounded-xl p-5 sm:p-6">
                  <h3 className="font-semibold text-[var(--color-on-surface)]">
                    Geräte ({selectedDevices.length})
                  </h3>

                  {selectedDevices.length === 0 ? (
                    <p className="text-sm text-[var(--color-on-surface-variant)] py-4">
                      Für {selectedName} ist noch kein Gerät angemeldet.
                    </p>
                  ) : (
                    <ul className="mt-2">
                      {selectedDevices.map((d) => {
                        const stored = storedSet(d);
                        const effective =
                          selectedRolePermissions !== null
                            ? effectiveDevicePermissions(selectedRolePermissions, stored)
                            : null;
                        const deviceName = d.name || "Unbenanntes Gerät";
                        return (
                          <li
                            key={d.id}
                            className="border-t border-[var(--color-outline-variant)]/40 py-4 first:border-t-0"
                          >
                            <div
                              className={d.locked ? "pl-4" : undefined}
                              style={d.locked ? { borderLeft: "4px solid var(--color-error)" } : undefined}
                            >
                              <p className="font-medium text-[var(--color-on-surface)] break-words">
                                {deviceName}
                              </p>
                              <div className="text-xs text-[var(--color-on-surface-variant)] mt-1 space-y-0.5">
                                <div>
                                  {[d.platform, d.model, d.appVersion && `v${d.appVersion}`]
                                    .filter(Boolean)
                                    .join(" · ") || "Keine Geräteinfo"}
                                </div>
                                <div>
                                  {d.locked
                                    ? "Gesperrt"
                                    : d.activeSessions > 0
                                      ? "Angemeldet"
                                      : "Nicht angemeldet"}
                                  {" · "}zuletzt aktiv: {relativeTime(d.lastSeenAt)} · {d.activeSessions} aktive
                                  Sitzung{d.activeSessions === 1 ? "" : "en"}
                                </div>
                                {d.locked && d.lockedReason && (
                                  <div className="text-[var(--color-error)]">
                                    Grund: {d.lockedReason}
                                  </div>
                                )}
                              </div>

                              <p className="mt-3 text-sm leading-relaxed text-[var(--color-on-surface)] break-words">
                                Umfang: <span className="font-medium">{deviceScopeLabel(stored)}</span>. Das
                                Gerät arbeitet mit der Rolle {d.roleLabel || selectedMember.roleLabel} von{" "}
                                {selectedName}.
                              </p>
                              {effective !== null && effective.length === 0 && (
                                <p className="mt-1 text-sm leading-relaxed text-[var(--color-status-pending)]">
                                  Zurzeit kann dieses Gerät nichts: Die Rolle erlaubt nichts von dem,
                                  was für das Gerät ausgewählt ist.
                                </p>
                              )}
                              {effective !== null && effective.length > 0 && (
                                <details className="group mt-1">
                                  <summary
                                    className={`inline-flex cursor-pointer list-none items-center gap-1.5 rounded-[4px] px-1.5 py-1 -mx-1.5 text-sm font-medium text-[var(--color-primary)] hover:bg-[var(--color-surface-container)] [&::-webkit-details-marker]:hidden ${FOCUS_RING}`}
                                  >
                                    <span aria-hidden className="inline-block transition-transform group-open:rotate-90">
                                      ›
                                    </span>
                                    Was dieses Gerät kann
                                  </summary>
                                  <PermissionSummary
                                    permissions={effective}
                                    universe={DEVICE_PERMISSION_LIST}
                                    className="mt-3 pl-1 sm:pl-4"
                                  />
                                </details>
                              )}

                              {editingAccess === d.id && selectedRolePermissions !== null ? (
                                <div className="mt-4 rounded-lg bg-[var(--color-surface-container-lowest)] px-4 py-5 sm:px-6">
                                  <h4 className="text-sm font-semibold text-[var(--color-on-surface)] break-words">
                                    Rechte von {deviceName} ändern
                                  </h4>
                                  <div className="mt-3">
                                    <DeviceAccessChooser
                                      personName={selectedName}
                                      roleLabel={selectedMember.roleLabel}
                                      rolePermissions={selectedRolePermissions}
                                      heldPermissions={overview.permissions}
                                      initial={stored}
                                      submitLabel="Rechte speichern"
                                      pendingLabel="Wird gespeichert …"
                                      pending={accessSaving}
                                      error={actionError}
                                      onSubmit={(permissions) => saveDeviceAccess(d, permissions)}
                                      onCancel={() => {
                                        setEditingAccess(null);
                                        setActionError(null);
                                      }}
                                    />
                                  </div>
                                </div>
                              ) : deviceAction?.id === d.id ? (
                                <DeviceQuestion
                                  key={`${d.id}-${deviceAction.what}`}
                                  what={deviceAction.what}
                                  deviceName={deviceName}
                                  renameValue={renameValue}
                                  onRename={setRenameValue}
                                  busy={deviceBusy}
                                  error={actionError}
                                  onConfirm={() => runDeviceAction(d, deviceAction.what, renameValue)}
                                  onCancel={() => {
                                    setDeviceAction(null);
                                    setActionError(null);
                                  }}
                                />
                              ) : (
                                <div className="mt-3 flex gap-2 flex-wrap">
                                  {mayManage && !aboveMe && selectedRolePermissions !== null && (
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      className={FOCUS_RING}
                                      onClick={() => {
                                        setPairingFor(null);
                                        setActionError(null);
                                        setNotice(null);
                                        setDeviceAction(null);
                                        setEditingAccess(d.id);
                                      }}
                                    >
                                      <SlidersHorizontal className="w-4 h-4" />
                                      Rechte ändern
                                    </Button>
                                  )}
                                  <Button size="sm" variant="secondary" className={FOCUS_RING} onClick={() => openSessions(d)}>
                                    <History className="w-4 h-4" />
                                    Sitzungen
                                  </Button>
                                  {mayPair && !aboveMe && !d.locked && (
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      className={FOCUS_RING}
                                      onClick={() => reauthenticateDevice(d)}
                                      disabled={generating}
                                    >
                                      <QrCode className="w-4 h-4" />
                                      Neu anmelden
                                    </Button>
                                  )}
                                  {/* Not for the device of somebody who holds more than
                                      the viewer: the server refuses each of these (V2M-D4). */}
                                  {mayManage && !aboveMe && (
                                    <>
                                      <Button size="sm" variant="secondary" className={FOCUS_RING} onClick={() => askDevice(d, "rename")}>
                                        Umbenennen
                                      </Button>
                                      {d.activeSessions > 0 && !d.locked && (
                                        <Button size="sm" variant="secondary" className={FOCUS_RING} onClick={() => askDevice(d, "signout")}>
                                          <LogOut className="w-4 h-4" />
                                          Abmelden
                                        </Button>
                                      )}
                                      <Button size="sm" variant="secondary" className={FOCUS_RING} onClick={() => askDevice(d, d.locked ? "unlock" : "lock")}>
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
                                      <Button
                                        size="sm"
                                        variant="secondary"
                                        className={FOCUS_RING}
                                        onClick={() => askDevice(d, "remove")}
                                        aria-label={`${deviceName} entfernen`}
                                      >
                                        <Trash2 className="w-4 h-4" />
                                      </Button>
                                    </>
                                  )}
                                </div>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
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

/**
 * The question for one device, in place of its buttons: a new name, or a
 * confirmation for locking, signing out and removing. Takes the focus when
 * it opens.
 */
function DeviceQuestion({
  what,
  deviceName,
  renameValue,
  onRename,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  what: DeviceAction;
  deviceName: string;
  renameValue: string;
  onRename: (value: string) => void;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const first = useRef<HTMLInputElement & HTMLButtonElement>(null);
  useEffect(() => {
    first.current?.focus();
  }, []);
  const question = what === "rename" ? null : DEVICE_QUESTIONS[what];
  const title = what === "rename" ? `${deviceName} umbenennen` : DEVICE_QUESTION_TITLES[what](deviceName);
  return (
    <form
      role="group"
      aria-label={title}
      className="mt-4 rounded-lg bg-[var(--color-surface-container-lowest)] px-4 py-5 sm:px-6"
      onSubmit={(e) => {
        e.preventDefault();
        onConfirm();
      }}
    >
      <h4 className="text-sm font-semibold text-[var(--color-on-surface)] break-words">{title}</h4>
      {question ? (
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[var(--color-on-surface)]">{question.text}</p>
      ) : (
        <div className="mt-3 flex max-w-md flex-col gap-1">
          <label htmlFor="device-name" className="text-sm font-medium text-[var(--color-on-surface)]">
            Name des Geräts
          </label>
          <input
            id="device-name"
            ref={first}
            value={renameValue}
            maxLength={100}
            onChange={(e) => onRename(e.target.value)}
            className="input-underline pointer-coarse:min-h-11 w-full py-2 text-sm pointer-coarse:text-base text-[var(--color-on-surface)] bg-transparent"
          />
          <p className="text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
            Zum Beispiel „Tablet Empfang“. So erkennen Sie das Gerät in dieser Liste wieder.
          </p>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm leading-relaxed text-[var(--color-error)]">
          {error}
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          ref={question ? first : undefined}
          type="submit"
          variant={question?.destructive ? "destructive" : "primary"}
          disabled={busy}
          className={FOCUS_RING}
        >
          {busy ? "Einen Moment …" : question ? question.confirm : "Name speichern"}
        </Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={onCancel} className={FOCUS_RING}>
          Abbrechen
        </Button>
      </div>
    </form>
  );
}
