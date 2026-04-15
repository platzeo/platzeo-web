"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Plus,
  Webhook as WebhookIcon,
  Trash2,
  Play,
  Loader2,
  Copy,
  Check,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  AlertCircle,
  CheckCircle2,
  X,
  PlusCircle,
  MinusCircle,
  Eye,
} from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

interface Webhook {
  id: string;
  name: string;
  url: string;
  secret: string;
  events: string[];
  active: boolean;
  description: string | null;
  headers: Record<string, string>;
  method: string;
  payloadTemplate: "standard" | "raw";
  retryEnabled: boolean;
  maxRetries: number;
  timeoutMs: number;
  contentType: string;
  lastTriggeredAt: string | null;
  lastStatusCode: number | null;
  lastError: string | null;
  successCount: number;
  failureCount: number;
  createdAt: string;
}

interface EventOption {
  key: string;
  label: string;
}

interface Delivery {
  id: string;
  event: string;
  statusCode: number | null;
  success: boolean;
  attempt: number;
  durationMs: number | null;
  requestBody: string | null;
  responseBody: string | null;
  error: string | null;
  createdAt: string;
}

const SAMPLE_EVENT_DATA: Record<string, Record<string, unknown>> = {
  "reservation.created": {
    reservation: {
      id: "0d7a9b12-6d8b-4f7e-9b2e-7a1d9a8f1b22",
      restaurantId: "9b206577-1a4b-4497-9378-48b66f49c18c",
      guestId: "b4f0a0f3-5e1a-4b9a-9c8d-2d4a7b7e0e11",
      tableId: "f28e0c8a-1a4a-4b2e-9c3a-0f7c2a1d5e88",
      date: "2026-05-12",
      time: "19:30",
      partySize: 4,
      durationMinutes: 90,
      status: "confirmed",
      occasion: "Geburtstag",
      notes: "Fensterplatz bevorzugt",
      source: "online",
      createdAt: "2026-04-15T14:22:11.000Z",
    },
    guest: {
      id: "b4f0a0f3-5e1a-4b9a-9c8d-2d4a7b7e0e11",
      firstName: "Anna",
      lastName: "Müller",
      email: "anna.mueller@example.com",
      phone: "+49 30 12345678",
    },
  },
  "reservation.updated": {
    reservation: {
      id: "0d7a9b12-6d8b-4f7e-9b2e-7a1d9a8f1b22",
      status: "seated",
      partySize: 4,
      date: "2026-05-12",
      time: "19:30",
      updatedAt: "2026-04-15T19:35:02.000Z",
    },
  },
  "reservation.confirmed": {
    reservation: {
      id: "0d7a9b12-6d8b-4f7e-9b2e-7a1d9a8f1b22",
      status: "confirmed",
      date: "2026-05-12",
      time: "19:30",
      partySize: 4,
    },
  },
  "reservation.cancelled": {
    reservation: {
      id: "0d7a9b12-6d8b-4f7e-9b2e-7a1d9a8f1b22",
      status: "cancelled",
      date: "2026-05-12",
      time: "19:30",
    },
    source: "guest_self_service",
  },
  "reservation.seated": {
    reservation: { id: "0d7a9b12-6d8b-4f7e-9b2e-7a1d9a8f1b22", status: "seated" },
  },
  "reservation.completed": {
    reservation: { id: "0d7a9b12-6d8b-4f7e-9b2e-7a1d9a8f1b22", status: "completed" },
  },
  "reservation.no_show": {
    reservation: { id: "0d7a9b12-6d8b-4f7e-9b2e-7a1d9a8f1b22", status: "no_show" },
  },
  "guest.created": {
    guest: {
      id: "b4f0a0f3-5e1a-4b9a-9c8d-2d4a7b7e0e11",
      firstName: "Anna",
      lastName: "Müller",
      email: "anna.mueller@example.com",
      phone: "+49 30 12345678",
      createdAt: "2026-04-15T14:22:11.000Z",
    },
  },
  "guest.updated": {
    guest: {
      id: "b4f0a0f3-5e1a-4b9a-9c8d-2d4a7b7e0e11",
      firstName: "Anna",
      lastName: "Müller-Schmidt",
      phone: "+49 30 87654321",
      updatedAt: "2026-04-15T14:40:00.000Z",
    },
  },
  "loyalty.card.created": {
    card: {
      id: "1a2b3c4d-5e6f-7890-abcd-ef0123456789",
      programId: "c9f8e7d6-5b4a-3210-9876-543210fedcba",
      guestId: "b4f0a0f3-5e1a-4b9a-9c8d-2d4a7b7e0e11",
      stamps: 0,
      points: 0,
      status: "active",
    },
  },
  "loyalty.stamp.added": {
    card: { id: "1a2b3c4d-5e6f-7890-abcd-ef0123456789", stamps: 3, points: 0 },
    delta: 1,
  },
  "loyalty.reward.redeemed": {
    card: { id: "1a2b3c4d-5e6f-7890-abcd-ef0123456789", stamps: 0, points: 120 },
    reward: { id: "r1", title: "Gratis Kaffee", kind: "threshold" },
  },
};

function buildPreviewPayload(
  form: { events: string[]; payloadTemplate: "standard" | "raw" },
  restaurantId = "9b206577-1a4b-4497-9378-48b66f49c18c",
): { event: string; body: string } {
  const event = form.events[0] ?? "reservation.created";
  const data =
    SAMPLE_EVENT_DATA[event] ?? { note: "Keine Beispieldaten für dieses Ereignis." };
  const timestamp = Math.floor(Date.now() / 1000);
  const payload =
    form.payloadTemplate === "raw"
      ? data
      : {
          id: "evt_" + "a1b2c3d4e5f6".slice(0, 12),
          event,
          timestamp,
          restaurantId,
          data,
        };
  return { event, body: JSON.stringify(payload, null, 2) };
}

const EMPTY_FORM = {
  name: "",
  url: "",
  description: "",
  events: [] as string[],
  active: true,
  method: "POST",
  payloadTemplate: "standard" as "standard" | "raw",
  retryEnabled: true,
  maxRetries: 3,
  timeoutMs: 10000,
  contentType: "application/json",
  headers: [] as { key: string; value: string }[],
};

type FormState = typeof EMPTY_FORM;

export default function WebhooksPage() {
  const [hooks, setHooks] = useState<Webhook[]>([]);
  const [events, setEvents] = useState<EventOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalMode, setModalMode] = useState<"create" | "edit" | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [createdSecret, setCreatedSecret] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  async function load() {
    try {
      const [hs, evs] = await Promise.all([
        api.admin.listWebhooks(),
        api.admin.getWebhookEvents(),
      ]);
      setHooks(hs);
      setEvents(evs);
    } catch (err: any) {
      setError(err.message ?? "Fehler beim Laden");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  function openCreate() {
    setEditingId(null);
    setModalMode("create");
  }

  function openEdit(id: string) {
    setEditingId(id);
    setModalMode("edit");
  }

  async function handleDelete(id: string) {
    if (!confirm("Diesen Webhook wirklich löschen?")) return;
    try {
      await api.admin.deleteWebhook(id);
      await load();
    } catch (err: any) {
      alert(err.message);
    }
  }

  async function handleToggleActive(h: Webhook) {
    try {
      await api.admin.updateWebhook(h.id, { active: !h.active });
      await load();
    } catch (err: any) {
      alert(err.message);
    }
  }

  return (
    <div className="flex-1 flex flex-col">
      <AdminHeader
        title="Webhooks"
        subtitle="Ereignisse an Ihre eigenen Endpunkte senden"
        action={
          <Button size="sm" variant="primary" onClick={openCreate}>
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Neuer Webhook</span>
          </Button>
        }
      />

      <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 overflow-y-auto max-w-5xl w-full">
        {loading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
          </div>
        ) : error ? (
          <div className="p-4 bg-[var(--color-error-container)] text-[var(--color-on-error-container)] rounded-md text-sm">
            {error}
          </div>
        ) : hooks.length === 0 ? (
          <EmptyState onCreate={openCreate} />
        ) : (
          <div className="space-y-3">
            {hooks.map((h) => (
              <WebhookCard
                key={h.id}
                hook={h}
                events={events}
                expanded={expandedId === h.id}
                onToggleExpand={() =>
                  setExpandedId(expandedId === h.id ? null : h.id)
                }
                onEdit={() => openEdit(h.id)}
                onDelete={() => handleDelete(h.id)}
                onToggleActive={() => handleToggleActive(h)}
                onReload={load}
              />
            ))}
          </div>
        )}

        <div className="mt-10 p-4 rounded-md bg-[var(--color-surface-container-low)] border border-[var(--color-surface-container)]">
          <h3 className="font-display text-sm font-semibold mb-2 flex items-center gap-2">
            <WebhookIcon className="w-4 h-4" />
            So funktionieren Webhooks
          </h3>
          <ul className="text-xs text-[var(--color-on-surface-variant)] space-y-1.5 leading-relaxed">
            <li>• Jedes Ereignis sendet eine HTTP-Anfrage an Ihre URL.</li>
            <li>
              • Jede Anfrage enthält einen <code>X-platzeo-Signature</code>{" "}
              Header (HMAC-SHA256) zur Verifizierung.
            </li>
            <li>
              • Antworten mit Status 2xx gelten als Erfolg. Bei Fehlschlägen
              wird mit exponentiellem Backoff erneut versucht.
            </li>
            <li>
              • Sie können eigene Header konfigurieren (z. B. für API-Auth).
            </li>
          </ul>
        </div>
      </main>

      {modalMode && (
        <WebhookModal
          mode={modalMode}
          editingHook={hooks.find((h) => h.id === editingId) ?? null}
          events={events}
          onClose={() => {
            setModalMode(null);
            setEditingId(null);
          }}
          onSaved={async (createdFullSecret) => {
            if (createdFullSecret) setCreatedSecret(createdFullSecret);
            setModalMode(null);
            setEditingId(null);
            await load();
          }}
        />
      )}

      {createdSecret && (
        <SecretRevealModal
          secret={createdSecret}
          onClose={() => setCreatedSecret(null)}
        />
      )}
    </div>
  );
}

function EmptyState({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="py-16 flex flex-col items-center justify-center text-center">
      <div className="w-14 h-14 rounded-full bg-[var(--color-surface-container-low)] flex items-center justify-center mb-4">
        <WebhookIcon className="w-6 h-6 text-[var(--color-on-surface-variant)]" />
      </div>
      <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-1">
        Noch keine Webhooks
      </h3>
      <p className="text-sm text-[var(--color-on-surface-variant)] max-w-sm mb-5">
        Verbinden Sie platzeo mit Ihren Systemen. Lassen Sie sich Reservierungen
        und Ereignisse automatisch an Ihre URL senden.
      </p>
      <Button onClick={onCreate} size="md">
        <Plus className="w-4 h-4" />
        Ersten Webhook anlegen
      </Button>
    </div>
  );
}

function WebhookCard({
  hook,
  events,
  expanded,
  onToggleExpand,
  onEdit,
  onDelete,
  onToggleActive,
  onReload,
}: {
  hook: Webhook;
  events: EventOption[];
  expanded: boolean;
  onToggleExpand: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onToggleActive: () => void;
  onReload: () => Promise<void>;
}) {
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    statusCode: number | null;
    responseBody: string | null;
    error: string | null;
    durationMs: number;
  } | null>(null);
  const [deliveries, setDeliveries] = useState<Delivery[] | null>(null);
  const [loadingDeliveries, setLoadingDeliveries] = useState(false);

  const eventLabels = useMemo(() => {
    const map = new Map(events.map((e) => [e.key, e.label]));
    return hook.events.map((e) => map.get(e) ?? e);
  }, [events, hook.events]);

  async function handleTest() {
    setTesting(true);
    setTestResult(null);
    try {
      const r = await api.admin.testWebhook(hook.id);
      setTestResult(r);
      await onReload();
    } catch (err: any) {
      setTestResult({
        success: false,
        statusCode: null,
        responseBody: null,
        error: err.message,
        durationMs: 0,
      });
    } finally {
      setTesting(false);
    }
  }

  async function loadDeliveries() {
    setLoadingDeliveries(true);
    try {
      const d = await api.admin.getWebhookDeliveries(hook.id, 25);
      setDeliveries(d);
    } catch (err: any) {
      setDeliveries([]);
    } finally {
      setLoadingDeliveries(false);
    }
  }

  function handleToggleExpand() {
    onToggleExpand();
    if (!expanded && deliveries === null) loadDeliveries();
  }

  const total = hook.successCount + hook.failureCount;
  const successRate = total > 0 ? Math.round((hook.successCount / total) * 100) : null;

  return (
    <div className="rounded-md bg-[var(--color-surface-container-lowest)] border border-[var(--color-surface-container)] overflow-hidden">
      <div className="p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="font-display text-sm font-semibold text-[var(--color-on-surface)] truncate">
                {hook.name}
              </h3>
              <span
                className={cn(
                  "text-[10px] px-1.5 py-0.5 rounded-full uppercase tracking-wider font-semibold",
                  hook.active
                    ? "bg-[var(--color-status-confirmed)]/15 text-[var(--color-status-confirmed)]"
                    : "bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)]",
                )}
              >
                {hook.active ? "Aktiv" : "Pausiert"}
              </span>
              {hook.lastStatusCode !== null && (
                <span
                  className={cn(
                    "text-[10px] px-1.5 py-0.5 rounded-full font-mono",
                    hook.lastStatusCode >= 200 && hook.lastStatusCode < 300
                      ? "bg-[var(--color-status-confirmed)]/15 text-[var(--color-status-confirmed)]"
                      : "bg-[var(--color-error-container)] text-[var(--color-on-error-container)]",
                  )}
                >
                  {hook.lastStatusCode}
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--color-on-surface-variant)] mt-1 font-mono truncate">
              {hook.method} {hook.url}
            </p>
            {hook.description && (
              <p className="text-xs text-[var(--color-on-surface-variant)] mt-1.5 line-clamp-2">
                {hook.description}
              </p>
            )}
            <div className="flex flex-wrap gap-1 mt-2.5">
              {eventLabels.slice(0, 5).map((label, i) => (
                <span
                  key={i}
                  className="text-[10px] px-1.5 py-0.5 rounded-sm bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)]"
                >
                  {label}
                </span>
              ))}
              {eventLabels.length > 5 && (
                <span className="text-[10px] px-1.5 py-0.5 rounded-sm bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)]">
                  +{eventLabels.length - 5}
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1 flex-shrink-0">
            <button
              onClick={handleTest}
              disabled={testing}
              title="Testen"
              className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors disabled:opacity-50"
            >
              {testing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Play className="w-4 h-4" />
              )}
            </button>
            <button
              onClick={onToggleActive}
              title={hook.active ? "Pausieren" : "Aktivieren"}
              className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors"
            >
              {hook.active ? (
                <MinusCircle className="w-4 h-4" />
              ) : (
                <PlusCircle className="w-4 h-4" />
              )}
            </button>
            <button
              onClick={onEdit}
              title="Bearbeiten"
              className="h-8 px-3 rounded-md text-xs font-medium text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors"
            >
              Bearbeiten
            </button>
            <button
              onClick={onDelete}
              title="Löschen"
              className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--color-error)] hover:bg-[var(--color-error-container)]/40 transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {testResult && (
          <div
            className={cn(
              "mt-3 p-2.5 rounded-md flex items-start gap-2 text-xs",
              testResult.success
                ? "bg-[var(--color-status-confirmed)]/10 text-[var(--color-status-confirmed)]"
                : "bg-[var(--color-error-container)] text-[var(--color-on-error-container)]",
            )}
          >
            {testResult.success ? (
              <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
            )}
            <div className="flex-1 min-w-0">
              <p className="font-medium">
                {testResult.success ? "Test erfolgreich" : "Test fehlgeschlagen"}
                {testResult.statusCode != null && ` · HTTP ${testResult.statusCode}`}
                {` · ${testResult.durationMs}ms`}
              </p>
              {testResult.error && <p className="mt-0.5">{testResult.error}</p>}
              {testResult.responseBody && (
                <pre className="mt-1 p-1.5 bg-black/10 rounded overflow-x-auto whitespace-pre-wrap break-all font-mono text-[10px]">
                  {testResult.responseBody.slice(0, 400)}
                </pre>
              )}
            </div>
            <button onClick={() => setTestResult(null)}>
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="mt-3 flex items-center justify-between text-[11px] text-[var(--color-on-surface-variant)]">
          <div className="flex items-center gap-3">
            <span>Erfolg: {hook.successCount}</span>
            <span>Fehler: {hook.failureCount}</span>
            {successRate !== null && <span>Rate: {successRate}%</span>}
            {hook.lastTriggeredAt && (
              <span className="hidden sm:inline">
                Zuletzt: {new Date(hook.lastTriggeredAt).toLocaleString("de-DE")}
              </span>
            )}
          </div>
          <button
            onClick={handleToggleExpand}
            className="flex items-center gap-1 hover:text-[var(--color-on-surface)]"
          >
            {expanded ? (
              <ChevronDown className="w-3 h-3" />
            ) : (
              <ChevronRight className="w-3 h-3" />
            )}
            Details & Verlauf
          </button>
        </div>
      </div>

      {expanded && (
        <div className="border-t border-[var(--color-surface-container)] bg-[var(--color-surface-container-low)]/50 p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <MetaField label="Methode" value={hook.method} />
            <MetaField label="Content-Type" value={hook.contentType} />
            <MetaField label="Timeout" value={`${hook.timeoutMs} ms`} />
            <MetaField
              label="Retries"
              value={hook.retryEnabled ? `${hook.maxRetries}` : "Aus"}
            />
            <MetaField label="Payload" value={hook.payloadTemplate} />
            <MetaField label="Secret" value={hook.secret} />
          </div>

          {Object.keys(hook.headers ?? {}).length > 0 && (
            <div>
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-[var(--color-on-surface-variant)] mb-1.5">
                Custom Headers
              </h4>
              <div className="space-y-1 font-mono text-[11px]">
                {Object.entries(hook.headers).map(([k, v]) => (
                  <div key={k} className="flex gap-2">
                    <span className="text-[var(--color-primary)]">{k}:</span>
                    <span className="text-[var(--color-on-surface-variant)] break-all">
                      {v}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-[var(--color-on-surface-variant)]">
                Letzte Zustellungen
              </h4>
              <button
                onClick={loadDeliveries}
                className="text-[11px] text-[var(--color-primary)] hover:underline flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" />
                Aktualisieren
              </button>
            </div>
            {loadingDeliveries ? (
              <div className="flex justify-center py-4">
                <Loader2 className="w-4 h-4 animate-spin text-[var(--color-outline)]" />
              </div>
            ) : !deliveries || deliveries.length === 0 ? (
              <p className="text-xs text-[var(--color-on-surface-variant)] italic py-2">
                Noch keine Zustellungen.
              </p>
            ) : (
              <div className="space-y-1">
                {deliveries.map((d) => (
                  <DeliveryRow key={d.id} delivery={d} />
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function DeliveryRow({ delivery }: { delivery: Delivery }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded border border-[var(--color-surface-container)] bg-[var(--color-surface-container-lowest)]">
      <button
        onClick={() => setOpen(!open)}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-xs"
      >
        {delivery.success ? (
          <CheckCircle2 className="w-3.5 h-3.5 text-[var(--color-status-confirmed)] flex-shrink-0" />
        ) : (
          <AlertCircle className="w-3.5 h-3.5 text-[var(--color-error)] flex-shrink-0" />
        )}
        <span className="font-mono">{delivery.event}</span>
        <span className="text-[var(--color-on-surface-variant)]">
          {delivery.statusCode ?? "—"}
        </span>
        <span className="text-[var(--color-on-surface-variant)] ml-auto">
          {new Date(delivery.createdAt).toLocaleString("de-DE")}
        </span>
        {delivery.durationMs != null && (
          <span className="text-[var(--color-on-surface-variant)] font-mono">
            {delivery.durationMs}ms
          </span>
        )}
      </button>
      {open && (
        <div className="px-3 py-2 border-t border-[var(--color-surface-container)] space-y-2 text-[11px]">
          {delivery.error && (
            <div className="text-[var(--color-error)]">Error: {delivery.error}</div>
          )}
          {delivery.requestBody && (
            <details>
              <summary className="cursor-pointer text-[var(--color-on-surface-variant)]">
                Request
              </summary>
              <pre className="mt-1 p-2 bg-[var(--color-surface-container)] rounded overflow-x-auto font-mono text-[10px]">
                {delivery.requestBody}
              </pre>
            </details>
          )}
          {delivery.responseBody && (
            <details>
              <summary className="cursor-pointer text-[var(--color-on-surface-variant)]">
                Response
              </summary>
              <pre className="mt-1 p-2 bg-[var(--color-surface-container)] rounded overflow-x-auto font-mono text-[10px]">
                {delivery.responseBody}
              </pre>
            </details>
          )}
        </div>
      )}
    </div>
  );
}

function MetaField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wider font-bold text-[var(--color-on-surface-variant)] mb-0.5">
        {label}
      </div>
      <div className="font-mono text-[11px] text-[var(--color-on-surface)] break-all">
        {value}
      </div>
    </div>
  );
}

function WebhookModal({
  mode,
  editingHook,
  events,
  onClose,
  onSaved,
}: {
  mode: "create" | "edit";
  editingHook: Webhook | null;
  events: EventOption[];
  onClose: () => void;
  onSaved: (createdFullSecret?: string) => Promise<void>;
}) {
  const [form, setForm] = useState<FormState>(() => {
    if (editingHook) {
      return {
        name: editingHook.name,
        url: editingHook.url,
        description: editingHook.description ?? "",
        events: [...editingHook.events],
        active: editingHook.active,
        method: editingHook.method,
        payloadTemplate: editingHook.payloadTemplate,
        retryEnabled: editingHook.retryEnabled,
        maxRetries: editingHook.maxRetries,
        timeoutMs: editingHook.timeoutMs,
        contentType: editingHook.contentType,
        headers: Object.entries(editingHook.headers ?? {}).map(([key, value]) => ({
          key,
          value,
        })),
      };
    }
    return { ...EMPTY_FORM };
  });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  function toggleEvent(key: string) {
    setForm((f) => ({
      ...f,
      events: f.events.includes(key)
        ? f.events.filter((e) => e !== key)
        : [...f.events, key],
    }));
  }

  function updateHeader(i: number, field: "key" | "value", v: string) {
    setForm((f) => ({
      ...f,
      headers: f.headers.map((h, idx) => (idx === i ? { ...h, [field]: v } : h)),
    }));
  }

  function addHeader() {
    setForm((f) => ({ ...f, headers: [...f.headers, { key: "", value: "" }] }));
  }

  function removeHeader(i: number) {
    setForm((f) => ({ ...f, headers: f.headers.filter((_, idx) => idx !== i) }));
  }

  async function handleSubmit() {
    setErr(null);
    if (!form.name.trim()) return setErr("Name ist erforderlich");
    if (!form.url.trim()) return setErr("URL ist erforderlich");
    try {
      new URL(form.url);
    } catch {
      return setErr("Ungültige URL");
    }
    if (form.events.length === 0) return setErr("Mindestens ein Ereignis wählen");

    const headersObj: Record<string, string> = {};
    for (const h of form.headers) {
      if (h.key.trim()) headersObj[h.key.trim()] = h.value;
    }

    const payload = {
      name: form.name.trim(),
      url: form.url.trim(),
      description: form.description.trim() || null,
      events: form.events,
      active: form.active,
      method: form.method,
      payloadTemplate: form.payloadTemplate,
      retryEnabled: form.retryEnabled,
      maxRetries: form.maxRetries,
      timeoutMs: form.timeoutMs,
      contentType: form.contentType,
      headers: headersObj,
    };

    setSaving(true);
    try {
      if (mode === "create") {
        const created = await api.admin.createWebhook(payload);
        await onSaved(created.secret);
      } else if (editingHook) {
        await api.admin.updateWebhook(editingHook.id, payload);
        await onSaved();
      }
    } catch (e: any) {
      setErr(e.message ?? "Speichern fehlgeschlagen");
    } finally {
      setSaving(false);
    }
  }

  async function handleRotateSecret() {
    if (!editingHook) return;
    if (!confirm("Secret neu generieren? Alte Signaturen werden ungültig.")) return;
    try {
      const r = await api.admin.rotateWebhookSecret(editingHook.id);
      alert(`Neues Secret:\n\n${r.secret}\n\nBitte jetzt sicher speichern.`);
    } catch (e: any) {
      alert(e.message);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-[var(--color-surface-container-lowest)] rounded-lg shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--color-surface-container)]">
          <h2 className="font-display text-base font-semibold">
            {mode === "create" ? "Neuer Webhook" : "Webhook bearbeiten"}
          </h2>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 py-5 space-y-5">
          {err && (
            <div className="p-2.5 bg-[var(--color-error-container)] text-[var(--color-on-error-container)] text-xs rounded-md">
              {err}
            </div>
          )}

          <Input
            label="Name"
            placeholder="z. B. Slack Benachrichtigungen"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />

          <Input
            label="URL"
            placeholder="https://example.com/webhooks/platzeo"
            value={form.url}
            onChange={(e) => setForm({ ...form, url: e.target.value })}
          />

          <div>
            <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
              Beschreibung (optional)
            </label>
            <textarea
              className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent mt-1 resize-none"
              rows={2}
              placeholder="Wofür wird dieser Webhook verwendet?"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </div>

          <div>
            <div className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-2">
              Ereignisse
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {events.map((ev) => {
                const active = form.events.includes(ev.key);
                return (
                  <button
                    key={ev.key}
                    type="button"
                    onClick={() => toggleEvent(ev.key)}
                    className={cn(
                      "flex items-center justify-between gap-2 px-3 py-2 rounded-md text-xs text-left transition-colors border",
                      active
                        ? "bg-[var(--color-primary)]/10 border-[var(--color-primary)] text-[var(--color-primary)]"
                        : "border-[var(--color-surface-container)] text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)]",
                    )}
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate">{ev.label}</div>
                      <div className="font-mono text-[10px] opacity-70 truncate">
                        {ev.key}
                      </div>
                    </div>
                    {active && <Check className="w-3.5 h-3.5 flex-shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <Select
              label="HTTP-Methode"
              value={form.method}
              onChange={(e) => setForm({ ...form, method: e.target.value })}
              options={[
                { value: "POST", label: "POST" },
                { value: "PUT", label: "PUT" },
                { value: "PATCH", label: "PATCH" },
              ]}
            />
            <Select
              label="Payload-Format"
              value={form.payloadTemplate}
              onChange={(e) =>
                setForm({
                  ...form,
                  payloadTemplate: e.target.value as "standard" | "raw",
                })
              }
              options={[
                { value: "standard", label: "Standard (mit Metadaten)" },
                { value: "raw", label: "Raw (nur Daten)" },
              ]}
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <Input
              label="Content-Type"
              value={form.contentType}
              onChange={(e) => setForm({ ...form, contentType: e.target.value })}
            />
            <Input
              label="Timeout (ms)"
              type="number"
              value={form.timeoutMs}
              onChange={(e) =>
                setForm({ ...form, timeoutMs: Number(e.target.value) || 10000 })
              }
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <div className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
                Custom Headers
              </div>
              <button
                type="button"
                onClick={addHeader}
                className="text-xs text-[var(--color-primary)] flex items-center gap-1 hover:underline"
              >
                <Plus className="w-3 h-3" />
                Header hinzufügen
              </button>
            </div>
            {form.headers.length === 0 ? (
              <p className="text-xs text-[var(--color-on-surface-variant)] italic">
                Keine zusätzlichen Header.
              </p>
            ) : (
              <div className="space-y-2">
                {form.headers.map((h, i) => (
                  <div key={i} className="flex gap-2 items-center">
                    <input
                      className="input-underline flex-1 py-1.5 text-xs font-mono bg-transparent"
                      placeholder="Authorization"
                      value={h.key}
                      onChange={(e) => updateHeader(i, "key", e.target.value)}
                    />
                    <input
                      className="input-underline flex-1 py-1.5 text-xs font-mono bg-transparent"
                      placeholder="Bearer …"
                      value={h.value}
                      onChange={(e) => updateHeader(i, "value", e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() => removeHeader(i)}
                      className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--color-error)] hover:bg-[var(--color-error-container)]/40"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-md bg-[var(--color-surface-container-low)] p-4 space-y-3">
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={form.retryEnabled}
                onChange={(e) => setForm({ ...form, retryEnabled: e.target.checked })}
              />
              <span>Automatisch wiederholen bei Fehlschlägen</span>
            </label>
            {form.retryEnabled && (
              <Input
                label="Max. Versuche"
                type="number"
                value={form.maxRetries}
                onChange={(e) =>
                  setForm({ ...form, maxRetries: Number(e.target.value) || 0 })
                }
              />
            )}
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(e) => setForm({ ...form, active: e.target.checked })}
              />
              <span>Webhook aktiv</span>
            </label>
          </div>

          <PayloadPreview form={form} />

          {mode === "edit" && editingHook && (
            <div className="pt-4 border-t border-[var(--color-surface-container)]">
              <button
                type="button"
                onClick={handleRotateSecret}
                className="text-xs text-[var(--color-error)] hover:underline flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" />
                Secret neu generieren
              </button>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-[var(--color-surface-container)] flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Abbrechen
          </Button>
          <Button onClick={handleSubmit} disabled={saving}>
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            {mode === "create" ? "Erstellen" : "Speichern"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function PayloadPreview({ form }: { form: FormState }) {
  const [selectedEvent, setSelectedEvent] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const activeEvent =
    selectedEvent && form.events.includes(selectedEvent)
      ? selectedEvent
      : form.events[0] ?? null;

  const preview = useMemo(() => {
    if (!activeEvent) return null;
    return buildPreviewPayload(
      { events: [activeEvent], payloadTemplate: form.payloadTemplate },
    );
  }, [activeEvent, form.payloadTemplate]);

  const previewHeaders: { key: string; value: string }[] = [
    { key: "Content-Type", value: form.contentType || "application/json" },
    { key: "User-Agent", value: "platzeo-Webhooks/1.0" },
    { key: "X-platzeo-Event", value: activeEvent ?? "—" },
    { key: "X-platzeo-Delivery", value: "evt_a1b2c3d4e5f6" },
    {
      key: "X-platzeo-Signature",
      value: "t=1744728600,v1=7f2e…<HMAC-SHA256>",
    },
    ...form.headers.filter((h) => h.key.trim()),
  ];

  async function copyBody() {
    if (!preview) return;
    try {
      await navigator.clipboard.writeText(preview.body);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* ignore */
    }
  }

  return (
    <div className="pt-4 border-t border-[var(--color-surface-container)]">
      <div className="flex items-center justify-between mb-2">
        <div className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
          Payload-Vorschau
        </div>
        {preview && (
          <button
            type="button"
            onClick={copyBody}
            className="text-[11px] text-[var(--color-primary)] hover:underline flex items-center gap-1"
          >
            {copied ? (
              <>
                <Check className="w-3 h-3" />
                Kopiert
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" />
                Body kopieren
              </>
            )}
          </button>
        )}
      </div>

      {form.events.length === 0 ? (
        <p className="text-xs text-[var(--color-on-surface-variant)] italic">
          Wählen Sie ein Ereignis oben, um die Vorschau zu sehen.
        </p>
      ) : (
        <>
          {form.events.length > 1 && (
            <div className="flex flex-wrap gap-1 mb-2">
              {form.events.map((ev) => (
                <button
                  key={ev}
                  type="button"
                  onClick={() => setSelectedEvent(ev)}
                  className={cn(
                    "text-[10px] px-2 py-0.5 rounded-full font-mono transition-colors",
                    ev === activeEvent
                      ? "bg-[var(--color-primary)] text-[var(--color-on-primary)]"
                      : "bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]",
                  )}
                >
                  {ev}
                </button>
              ))}
            </div>
          )}

          <div className="rounded-md border border-[var(--color-surface-container)] overflow-hidden">
            <div className="px-3 py-2 bg-[var(--color-surface-container-low)] text-[11px] font-mono text-[var(--color-on-surface-variant)] flex items-center gap-2">
              <span className="px-1.5 py-0.5 rounded bg-[var(--color-primary)]/15 text-[var(--color-primary)] font-semibold">
                {form.method}
              </span>
              <span className="truncate">{form.url || "https://example.com/…"}</span>
            </div>
            <div className="px-3 py-2 border-t border-[var(--color-surface-container)] bg-[var(--color-surface-container-lowest)]">
              <div className="text-[10px] uppercase tracking-wider font-bold text-[var(--color-on-surface-variant)] mb-1">
                Headers
              </div>
              <div className="font-mono text-[10px] leading-relaxed space-y-0.5">
                {previewHeaders.map((h, i) => (
                  <div key={i} className="flex gap-2">
                    <span className="text-[var(--color-primary)] flex-shrink-0">
                      {h.key}:
                    </span>
                    <span className="text-[var(--color-on-surface-variant)] break-all">
                      {h.value}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <div className="px-3 py-2 border-t border-[var(--color-surface-container)] bg-[var(--color-surface-container-lowest)]">
              <div className="text-[10px] uppercase tracking-wider font-bold text-[var(--color-on-surface-variant)] mb-1">
                Body
              </div>
              <pre className="font-mono text-[10px] leading-relaxed text-[var(--color-on-surface)] overflow-x-auto whitespace-pre">
                {preview?.body}
              </pre>
            </div>
          </div>
          <p className="mt-2 text-[10px] text-[var(--color-on-surface-variant)]">
            Beispieldaten · tatsächliche Payloads enthalten echte IDs und
            Zeitstempel.
          </p>
        </>
      )}
    </div>
  );
}

function SecretRevealModal({
  secret,
  onClose,
}: {
  secret: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    await navigator.clipboard.writeText(secret);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }
  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-[var(--color-surface-container-lowest)] rounded-lg shadow-xl w-full max-w-md"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 rounded-full bg-[var(--color-status-confirmed)]/15 flex items-center justify-center">
              <Eye className="w-5 h-5 text-[var(--color-status-confirmed)]" />
            </div>
            <div>
              <h2 className="font-display text-base font-semibold">
                Webhook erstellt
              </h2>
              <p className="text-xs text-[var(--color-on-surface-variant)]">
                Dieses Secret wird nur einmal angezeigt.
              </p>
            </div>
          </div>

          <div className="mt-4 p-3 bg-[var(--color-surface-container-low)] rounded-md font-mono text-xs break-all">
            {secret}
          </div>

          <div className="mt-4 p-3 bg-[var(--color-tertiary-container)]/30 rounded-md text-xs text-[var(--color-on-surface-variant)]">
            Verwenden Sie dieses Secret, um die <code>X-platzeo-Signature</code>{" "}
            zu verifizieren (HMAC-SHA256 über{" "}
            <code>&#123;timestamp&#125;.&#123;body&#125;</code>).
          </div>
        </div>
        <div className="px-6 py-4 border-t border-[var(--color-surface-container)] flex justify-end gap-2">
          <Button variant="secondary" onClick={copy}>
            {copied ? (
              <>
                <Check className="w-4 h-4" />
                Kopiert
              </>
            ) : (
              <>
                <Copy className="w-4 h-4" />
                Kopieren
              </>
            )}
          </Button>
          <Button onClick={onClose}>Schließen</Button>
        </div>
      </div>
    </div>
  );
}
