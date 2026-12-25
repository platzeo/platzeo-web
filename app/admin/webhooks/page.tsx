"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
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
} from "lucide-react";
import { BackToConnections } from "@/components/admin/access/ui";
import { AdminHeader } from "@/components/admin/header";
import { useAccess } from "@/components/access-provider";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { NumberInput } from "@/components/ui/number-input";
import { numberValue, parseNumberInput } from "@/lib/number-input";
import { api, ApiError } from "@/lib/api";
import {
  WEBHOOK_FIELDS,
  WEBHOOK_PAYLOAD_VERSION,
  sampleWebhookData,
  testEventFor,
  webhookEnvelope,
} from "@/lib/webhook-payloads";
import { adminErrorMessage } from "@/lib/admin-errors";
import { useAdminStore } from "@/lib/store";
import { StaleLine } from "@/components/admin/stale-line";
import { cn } from "@/lib/utils";
import {
  DELIVERY_LOG_REQUEST_CHARS,
  DELIVERY_LOG_RESPONSE_CHARS,
  DELIVERY_LOG_RETENTION_DAYS,
  deliveryTime,
  describeDelivery,
  responseText,
} from "@/lib/webhook-delivery-text";

interface Webhook {
  id: string;
  name: string;
  url: string;
  /** A masked hint. The whole secret is only in the answers to create and rotate. */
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
  /** The last send was the test button: it set the status but is not counted. */
  lastDeliveryTest?: boolean;
  /** The last attempt failed and the event will be sent again: not counted as failed yet. */
  lastDeliveryRetrying?: boolean;
  /** The last attempt failed and the next one is not made because the webhook is paused. */
  lastDeliveryStoppedByPause?: boolean;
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
  /** When the next attempt is due, for a delivery that is retried. */
  nextAttemptAt?: string | null;
  /** Sent by the test button. */
  test?: boolean;
  /** It can be sent again. */
  sendable?: boolean;
  /** Without the right to see guests the content is not shown. */
  bodiesHidden?: boolean;
}

interface TestResult {
  success: boolean;
  statusCode: number | null;
  error: string | null;
  durationMs: number | null;
  /** The event the sample was of. */
  event?: string;
  /** The request to the server itself failed: a sentence for the person. */
  requestError?: string;
}

/** How many entries of the delivery log the page loads at a time. */
const LOG_ENTRIES = 50;

/**
 * The body of an example delivery. The data comes from
 * lib/webhook-payloads.ts, through the same functions that build real
 * deliveries, so the preview cannot show a field that is never sent.
 */
function buildPreviewPayload(
  form: { events: string[]; payloadTemplate: "standard" | "raw" },
  restaurantId = "9b206577-1a4b-4497-9378-48b66f49c18c",
): { event: string; body: string } {
  const event = testEventFor(form.events);
  const data = sampleWebhookData(event);
  const payload =
    form.payloadTemplate === "raw"
      ? data
      : webhookEnvelope({
          id: PREVIEW_DELIVERY_ID,
          event,
          timestamp: Math.floor(Date.now() / 1000),
          restaurantId,
          data,
        });
  return { event, body: JSON.stringify(payload, null, 2) };
}

const PREVIEW_DELIVERY_ID = "4f1c2d3e-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

const EMPTY_FORM = {
  name: "",
  url: "",
  description: "",
  events: [] as string[],
  active: true,
  method: "POST",
  payloadTemplate: "standard" as "standard" | "raw",
  retryEnabled: true,
  // Numbers are edited as text, so a field can be emptied while typing.
  maxRetries: "3",
  timeoutMs: "10000",
  contentType: "application/json",
  headers: [] as { key: string; value: string }[],
};

type FormState = typeof EMPTY_FORM;

// The two number fields of the form, as the server takes them.
const TIMEOUT_RULE = { min: 1000, max: 30000, required: true } as const;
const RETRIES_RULE = { min: 0, max: 10, required: true } as const;
type FieldErrors = Record<string, string>;

/** The fields of the form from top to bottom: the first one with an error is scrolled into view. */
const FIELD_ORDER = [
  "name",
  "url",
  "description",
  "events",
  "method",
  "payloadTemplate",
  "contentType",
  "timeoutMs",
  "headers",
  "retryEnabled",
  "maxRetries",
  "active",
];

/** Small headings and labels the page writes itself: sentence case. */
const groupLabel = "text-sm font-medium text-[var(--color-on-surface)]";
/** Icon buttons: 44 px to tap. */
const iconButton =
  "w-11 h-11 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors disabled:opacity-50";
const textButton =
  "min-h-11 inline-flex items-center gap-1.5 text-xs font-medium text-[var(--color-primary)] hover:underline disabled:opacity-50";

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export default function WebhooksPage() {
  const { can } = useAccess();
  const canManage = can("webhooks.manage");
  const { showNotice } = useAdminStore();

  const [hooks, setHooks] = useState<Webhook[]>([]);
  const [events, setEvents] = useState<EventOption[]>([]);
  const [loading, setLoading] = useState(true);
  // `error`: the list never arrived. `staleError`: a refresh failed and the
  // list on screen stays.
  const [error, setError] = useState<string | null>(null);
  const [staleError, setStaleError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const loadedRef = useRef(false);
  const [modalMode, setModalMode] = useState<"create" | "edit" | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  /** A secret that was just made, shown once. */
  const [revealed, setRevealed] = useState<{ secret: string; rotated: boolean; name: string } | null>(null);
  const [deleting, setDeleting] = useState<Webhook | null>(null);
  const [rotating, setRotating] = useState<Webhook | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  // Webhooks whose address gave no answer when they were saved (V2M-1), by id.
  const [hostWarnings, setHostWarnings] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const [hs, evs] = await Promise.all([
        api.admin.listWebhooks(),
        api.admin.getWebhookEvents(),
      ]);
      setHooks(hs);
      setEvents(evs);
      loadedRef.current = true;
      setError(null);
      setStaleError(null);
    } catch (err) {
      if (loadedRef.current) {
        setStaleError(adminErrorMessage(err, "Die Webhooks konnten nicht aktualisiert werden."));
      } else {
        setError(adminErrorMessage(err, "Die Webhooks konnten nicht geladen werden."));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  async function retryLoad() {
    if (retrying) return;
    setRetrying(true);
    try {
      await load();
    } finally {
      setRetrying(false);
    }
  }

  useEffect(() => {
    void load();
  }, [load]);

  function openCreate() {
    setEditingId(null);
    setModalMode("create");
  }

  function openEdit(id: string) {
    setEditingId(id);
    setModalMode("edit");
  }

  function askDelete(h: Webhook) {
    setDialogError(null);
    setDeleting(h);
  }

  function askRotate(h: Webhook) {
    setDialogError(null);
    setRotating(h);
  }

  async function confirmDelete() {
    if (!deleting) return;
    setBusy(true);
    setDialogError(null);
    try {
      await api.admin.deleteWebhook(deleting.id);
      showNotice({ text: `Webhook „${deleting.name}“ gelöscht.` });
      setDeleting(null);
      await load();
    } catch (err) {
      // Somebody else deleted it in the meantime: the list is simply out of date.
      if (err instanceof ApiError && err.status === 404) {
        setDeleting(null);
        await load();
      } else {
        setDialogError(adminErrorMessage(err, "Der Webhook konnte nicht gelöscht werden. Bitte versuchen Sie es erneut."));
      }
    } finally {
      setBusy(false);
    }
  }

  async function confirmRotate() {
    if (!rotating) return;
    setBusy(true);
    setDialogError(null);
    try {
      const r = await api.admin.rotateWebhookSecret(rotating.id);
      setRevealed({ secret: r.secret, rotated: true, name: rotating.name });
      setRotating(null);
      // An open edit form stays as it is: it reads the new hint from the list.
      await load();
    } catch (err) {
      setDialogError(adminErrorMessage(err, "Das Secret konnte nicht neu erzeugt werden. Bitte versuchen Sie es erneut."));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleActive(h: Webhook) {
    try {
      await api.admin.updateWebhook(h.id, { active: !h.active });
      showNotice({ text: h.active ? `Webhook „${h.name}“ pausiert.` : `Webhook „${h.name}“ aktiviert.` });
      await load();
    } catch (err) {
      showNotice({ tone: "error", text: adminErrorMessage(err, "Der Webhook konnte nicht geändert werden.") });
    }
  }

  return (
    <div className="flex-1 flex flex-col">
      <AdminHeader
        title="Webhooks"
        subtitle="Ereignisse an Ihre eigenen Endpunkte senden"
        action={
          canManage ? (
            <Button
              size="sm"
              variant="primary"
              onClick={openCreate}
              aria-label="Neuer Webhook"
              className="h-11 min-w-11 lg:h-8"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Neuer Webhook</span>
            </Button>
          ) : undefined
        }
      />

      <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 overflow-y-auto max-w-5xl w-full">
        <BackToConnections />
        {loading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
          </div>
        ) : error ? (
          <div
            role="alert"
            className="p-4 bg-[var(--color-error-container)] text-[var(--color-on-error-container)] rounded-md text-sm flex flex-wrap items-center justify-between gap-3"
          >
            <span>{error}</span>
            <Button size="sm" variant="secondary" className="pointer-coarse:h-11" disabled={retrying} onClick={() => void retryLoad()}>
              Erneut versuchen
            </Button>
          </div>
        ) : hooks.length === 0 && !staleError ? (
          <EmptyState onCreate={canManage ? openCreate : null} />
        ) : (
          <>
            {staleError && (
              <StaleLine message={staleError} busy={retrying} onRetry={() => void retryLoad()} className="mb-4" />
            )}
            {!canManage && (
              <p className="text-sm text-[var(--color-on-surface-variant)] mb-4">
                Sie können die Webhooks und ihr Zustellprotokoll ansehen. Zum Ändern fehlt Ihrer Rolle die Berechtigung.
              </p>
            )}
            <div className="space-y-3">
              {hooks.map((h) => (
                <WebhookCard
                  key={h.id}
                  hook={h}
                  hostWarning={hostWarnings[h.id]}
                  events={events}
                  canManage={canManage}
                  expanded={expandedId === h.id}
                  onToggleExpand={() =>
                    setExpandedId(expandedId === h.id ? null : h.id)
                  }
                  onEdit={() => openEdit(h.id)}
                  onDelete={() => askDelete(h)}
                  onRotate={() => askRotate(h)}
                  onToggleActive={() => handleToggleActive(h)}
                  onReload={load}
                />
              ))}
            </div>
          </>
        )}

        <div className="mt-10 p-4 rounded-md bg-[var(--color-surface-container-low)]">
          <h3 className="font-display text-sm font-semibold mb-2 flex items-center gap-2">
            <WebhookIcon className="w-4 h-4" />
            So funktionieren Webhooks
          </h3>
          <ul className="text-xs text-[var(--color-on-surface-variant)] space-y-1.5 leading-relaxed list-disc pl-4">
            <li>Jedes Ereignis sendet eine HTTP-Anfrage an Ihre Adresse.</li>
            <li>
              Jede Anfrage trägt den Header <code>X-platzeo-Signature</code>{" "}
              (HMAC-SHA256 mit dem Secret des Webhooks). Damit prüfen Sie, dass sie von Platzeo kommt.
            </li>
            <li>
              Eine Antwort mit Status 200 bis 299 gilt als zugestellt. Schlägt eine Zustellung fehl,
              wird sie in wachsenden Abständen wiederholt, so oft wie beim Webhook eingestellt.
            </li>
            <li>
              Die Adresse muss öffentlich erreichbar sein und mit https:// beginnen.
            </li>
            <li>
              Eigene Header sind möglich, zum Beispiel für die Anmeldung beim Empfänger.
            </li>
            <li>
              Ändert eine Reservierung ihren Status, kommt genau ein Ereignis, das des neuen Status.{" "}
              <code>reservation.updated</code> steht für alle anderen Änderungen (Tag, Uhrzeit, Personen,
              Tisch, Wünsche).
            </li>
            <li>
              „Testereignis senden“ schickt ein Beispiel eines Ereignisses, das der Webhook abonniert hat, mit
              erfundenen Daten. Es trägt <code>&quot;test&quot;: true</code> im Body (auch im Format „raw“) und
              den Header <code>X-platzeo-Test: true</code>. In den Zahlen „zugestellt“ und „fehlgeschlagen“
              zählt jedes Ereignis einmal, mit seinem Ergebnis nach allen Wiederholungen; Tests zählen nicht mit.
            </li>
          </ul>
          <PayloadReference />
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
          onRotate={askRotate}
          hostWarning={editingId ? hostWarnings[editingId] : undefined}
          onSaved={async (saved, created) => {
            setHostWarnings((known) => {
              const next = { ...known };
              if (saved.warning) next[saved.id] = saved.warning;
              else delete next[saved.id];
              return next;
            });
            if (created) setRevealed({ secret: created.secret, rotated: false, name: created.name });
            else showNotice({ text: "Webhook gespeichert." });
            setModalMode(null);
            setEditingId(null);
            await load();
          }}
        />
      )}

      <Modal
        open={deleting !== null}
        onClose={() => !busy && setDeleting(null)}
        title="Webhook löschen?"
        className="max-w-md"
        footer={
          <DialogFooter error={dialogError}>
            <Button variant="ghost" className="h-11" onClick={() => setDeleting(null)} disabled={busy}>
              Abbrechen
            </Button>
            <Button variant="destructive" className="h-11" onClick={confirmDelete} disabled={busy}>
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}
              Löschen
            </Button>
          </DialogFooter>
        }
      >
        {deleting && (
          <p className="text-sm text-[var(--color-on-surface)] leading-relaxed">
            „{deleting.name}“ wird gelöscht. An <span className="break-all">{hostOf(deleting.url)}</span> werden
            keine Ereignisse mehr gesendet, und das Zustellprotokoll dieses Webhooks wird mit gelöscht. Das lässt
            sich nicht rückgängig machen.
          </p>
        )}
      </Modal>

      <Modal
        open={rotating !== null}
        onClose={() => !busy && setRotating(null)}
        title="Secret neu erzeugen?"
        className="max-w-md"
        footer={
          <DialogFooter error={dialogError}>
            <Button variant="ghost" className="h-11" onClick={() => setRotating(null)} disabled={busy}>
              Abbrechen
            </Button>
            <Button className="h-11" onClick={confirmRotate} disabled={busy}>
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}
              Neu erzeugen
            </Button>
          </DialogFooter>
        }
      >
        {rotating && (
          <p className="text-sm text-[var(--color-on-surface)] leading-relaxed">
            „{rotating.name}“ bekommt ein neues Secret. Das bisherige gilt ab sofort nicht mehr: Ein Empfänger,
            der die Signatur prüft, lehnt Zustellungen ab, bis dort das neue Secret eingetragen ist.
          </p>
        )}
      </Modal>

      {revealed && (
        <SecretRevealModal
          secret={revealed.secret}
          rotated={revealed.rotated}
          name={revealed.name}
          onClose={() => setRevealed(null)}
        />
      )}
    </div>
  );
}

const REFERENCE_GROUPS: { title: string; note: string; fields: Record<string, string>[] }[] = [
  {
    title: "Reservierungen",
    note: "reservation.created, .updated, .confirmed, .seated, .completed, .no_show und .cancelled senden data.reservation und data.guest. Der Gast ist null bei Laufkundschaft ohne Namen. reservation.cancelled nennt zusätzlich cancelledBy: guest, restaurant oder expired (E-Mail-Adresse nicht bestätigt).",
    fields: [WEBHOOK_FIELDS.reservation, WEBHOOK_FIELDS.guest],
  },
  {
    title: "Gäste",
    note: "guest.created und guest.updated senden data.guest mit den Feldern des Gastes und zusätzlich:",
    fields: [WEBHOOK_FIELDS.guestProfile],
  },
  {
    title: "Veranstaltungen",
    note: "event_signup.created, .updated und .cancelled senden data.signup, data.event und data.guest (ohne id: eine Anmeldung hat eigene Kontaktdaten). event_signup.cancelled nennt zusätzlich cancelledBy.",
    fields: [WEBHOOK_FIELDS.signup, WEBHOOK_FIELDS.event],
  },
  {
    title: "Aktivitäten",
    note: "resource_booking.created, .updated und .cancelled senden data.booking, data.resource und data.guest. resource_booking.cancelled nennt zusätzlich cancelledBy.",
    fields: [WEBHOOK_FIELDS.booking, WEBHOOK_FIELDS.resource],
  },
  {
    title: "Warteliste",
    note: "waitlist.created, .offered, .booked und .removed senden data.entry und data.guest (ohne id, der Gast steht noch nicht in der Gästeliste). waitlist.offered und .booked senden dazu data.reservation, waitlist.removed nennt removedBy: guest oder restaurant.",
    fields: [WEBHOOK_FIELDS.entry],
  },
  {
    title: "Zahlungen",
    note: "payment.card_saved, .paid, .collected, .refunded und .disputed senden data.payment, data.guest und amount: den Betrag, um den es geht, in Cent.",
    fields: [WEBHOOK_FIELDS.payment],
  },
  {
    title: "Treueprogramm",
    note: "loyalty.card.created sendet data.card. loyalty.stamp.added sendet dazu delta (gutgeschriebene Stempel oder Punkte), loyalty.reward.redeemed delta (abgezogen, negativ) und reward mit id und title (id ist null bei einem Stempelprogramm).",
    fields: [WEBHOOK_FIELDS.card],
  },
];

/**
 * Every field of every payload (version 2), from lib/webhook-payloads.ts.
 * Closed by default: it is a reference for whoever builds the receiver.
 */
function PayloadReference() {
  return (
    <details className="mt-4 text-xs text-[var(--color-on-surface-variant)]">
      <summary className="cursor-pointer text-sm pointer-coarse:py-3 font-medium text-[var(--color-primary)] rounded-[4px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]">
        Was ein Ereignis enthält (Version {WEBHOOK_PAYLOAD_VERSION})
      </summary>
      <p className="mt-3 leading-relaxed max-w-3xl">
        Im Standard-Format liegt um die Daten ein Umschlag mit <code>id</code> (Kennung der Zustellung, bei
        jedem Versuch dieselbe), <code>event</code>, <code>version</code>, <code>timestamp</code> (Sekunden seit
        1970, Zeitpunkt des Ereignisses), <code>restaurantId</code> und <code>data</code>. Das Raw-Format sendet
        nur <code>data</code>; die Version steht dann im Header <code>X-platzeo-Payload-Version</code>. Gesendet
        werden nur die hier genannten Felder. Neue Felder können dazukommen; fällt eines weg oder ändert es
        seine Bedeutung, steigt die Version. Ausführlich mit Beispielen:{" "}
        <Link href="/dokumentation/webhook-events" className="text-[var(--color-primary)] underline underline-offset-2">
          Webhook-Events
        </Link>
        .
      </p>
      {REFERENCE_GROUPS.map((group) => (
        <section key={group.title} className="mt-4 max-w-3xl">
          <h4 className="text-sm font-medium text-[var(--color-on-surface)]">{group.title}</h4>
          <p className="mt-1 leading-relaxed">{group.note}</p>
          <dl className="mt-2 grid grid-cols-1 sm:grid-cols-[11rem_1fr] gap-x-4 gap-y-1">
            {group.fields.flatMap((fields) =>
              Object.entries(fields).map(([name, meaning]) => (
                <div key={`${group.title}-${name}`} className="contents">
                  <dt className="font-mono text-[var(--color-on-surface)] break-all">{name}</dt>
                  <dd className="mb-1 sm:mb-0 leading-relaxed">{meaning}</dd>
                </div>
              )),
            )}
          </dl>
        </section>
      ))}
    </details>
  );
}

/** Buttons of a dialog with the error next to them, where the person is looking. */
function DialogFooter({ error, children }: { error?: string | null; children: React.ReactNode }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
      {error && (
        <p role="alert" className="text-xs text-[var(--color-error)] sm:flex-1">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2 sm:ml-auto flex-shrink-0">{children}</div>
    </div>
  );
}

function EmptyState({ onCreate }: { onCreate: (() => void) | null }) {
  return (
    <div className="py-16 flex flex-col items-center justify-center text-center">
      <div className="w-14 h-14 rounded-full bg-[var(--color-surface-container-low)] flex items-center justify-center mb-4">
        <WebhookIcon className="w-6 h-6 text-[var(--color-on-surface-variant)]" />
      </div>
      <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-1">
        Noch keine Webhooks
      </h3>
      {onCreate ? (
        <>
          <p className="text-sm text-[var(--color-on-surface-variant)] max-w-sm mb-5">
            Verbinden Sie Platzeo mit Ihren Systemen. Lassen Sie sich Reservierungen
            und Ereignisse automatisch an Ihre Adresse senden.
          </p>
          <Button onClick={onCreate} size="md" className="h-11">
            <Plus className="w-4 h-4" />
            Ersten Webhook anlegen
          </Button>
        </>
      ) : (
        <p className="text-sm text-[var(--color-on-surface-variant)] max-w-sm">
          Für dieses Restaurant ist kein Webhook eingerichtet. Zum Anlegen fehlt Ihrer Rolle die Berechtigung.
        </p>
      )}
    </div>
  );
}

function WebhookCard({
  hook,
  hostWarning,
  events,
  canManage,
  expanded,
  onToggleExpand,
  onEdit,
  onDelete,
  onRotate,
  onToggleActive,
  onReload,
}: {
  hook: Webhook;
  /** Set when the address gave no answer at the last save. */
  hostWarning?: string;
  events: EventOption[];
  canManage: boolean;
  expanded: boolean;
  onToggleExpand: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onRotate: () => void;
  onToggleActive: () => void;
  onReload: () => Promise<void>;
}) {
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [deliveries, setDeliveries] = useState<Delivery[] | null>(null);
  // Every entry the filter matches, and where the next page starts.
  const [deliveryTotal, setDeliveryTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [failedOnly, setFailedOnly] = useState(false);
  const [loadingDeliveries, setLoadingDeliveries] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [deliveriesError, setDeliveriesError] = useState<string | null>(null);
  // Only the answer to the newest request is shown: a slow first page must
  // not replace the list of a filter chosen after it.
  const logRequest = useRef(0);

  const eventLabel = useMemo(() => {
    const map = new Map(events.map((e) => [e.key, e.label]));
    return (key: string) => map.get(key) ?? key;
  }, [events]);

  /** The newest entries, with the filter given (or the one that is set). */
  const loadDeliveries = useCallback(
    async (onlyFailed: boolean = failedOnly) => {
      const mine = ++logRequest.current;
      setLoadingDeliveries(true);
      setLoadingMore(false);
      setDeliveriesError(null);
      try {
        const page = await api.admin.getWebhookDeliveries(hook.id, { limit: LOG_ENTRIES, failedOnly: onlyFailed });
        if (mine !== logRequest.current) return;
        setDeliveries(page.deliveries);
        setDeliveryTotal(page.total);
        setNextCursor(page.nextCursor);
      } catch (err) {
        if (mine !== logRequest.current) return;
        setDeliveriesError(adminErrorMessage(err, "Das Zustellprotokoll konnte nicht geladen werden."));
      } finally {
        if (mine === logRequest.current) setLoadingDeliveries(false);
      }
    },
    [hook.id, failedOnly],
  );

  /** The next older entries, added below the ones that are shown. */
  async function loadMoreDeliveries() {
    if (!nextCursor || deliveries === null) return;
    const mine = ++logRequest.current;
    setLoadingMore(true);
    setLoadingDeliveries(false);
    setDeliveriesError(null);
    try {
      const page = await api.admin.getWebhookDeliveries(hook.id, { limit: LOG_ENTRIES, cursor: nextCursor, failedOnly });
      if (mine !== logRequest.current) return;
      setDeliveries((shown) => {
        const known = new Set((shown ?? []).map((d) => d.id));
        return [...(shown ?? []), ...page.deliveries.filter((d) => !known.has(d.id))];
      });
      setDeliveryTotal(page.total);
      setNextCursor(page.nextCursor);
    } catch (err) {
      if (mine !== logRequest.current) return;
      setDeliveriesError(adminErrorMessage(err, "Die älteren Zustellungen konnten nicht geladen werden."));
    } finally {
      if (mine === logRequest.current) setLoadingMore(false);
    }
  }

  function toggleFailedOnly() {
    const next = !failedOnly;
    setFailedOnly(next);
    setDeliveries(null);
    void loadDeliveries(next);
  }

  async function handleTest() {
    setTesting(true);
    setTestResult(null);
    try {
      const r = await api.admin.testWebhook(hook.id);
      setTestResult(r);
      await onReload();
      // The test is an entry of the log: show it there too.
      if (deliveries !== null) void loadDeliveries();
    } catch (err) {
      setTestResult({
        success: false,
        statusCode: null,
        error: null,
        durationMs: null,
        requestError: adminErrorMessage(err, "Der Test konnte nicht gestartet werden. Bitte versuchen Sie es erneut."),
      });
    } finally {
      setTesting(false);
    }
  }

  function handleToggleExpand() {
    onToggleExpand();
    if (!expanded && deliveries === null) void loadDeliveries();
  }

  const shownEvents = hook.events.slice(0, 4).map(eventLabel);
  const moreEvents = hook.events.length - shownEvents.length;
  const lastFailed = hook.lastError !== null && hook.lastError !== "";
  const lastResponse = responseText(hook.lastStatusCode);
  const test = testResult && !testResult.requestError ? describeDelivery(testResult) : null;

  return (
    <div className="rounded-md bg-[var(--color-surface-container-lowest)] border border-[var(--color-surface-container)] overflow-hidden">
      <div className="p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 sm:gap-3">
          <div className="flex-1 min-w-0">
            <h3 className="font-display text-sm font-semibold text-[var(--color-on-surface)] break-words">
              {hook.name}
            </h3>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[var(--color-on-surface-variant)]">
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={cn(
                    "w-2 h-2 rounded-full flex-shrink-0",
                    hook.active ? "bg-[var(--color-status-confirmed)]" : "bg-[var(--color-outline)]",
                  )}
                />
                {hook.active ? "Aktiv" : "Pausiert"}
              </span>
              {hook.lastTriggeredAt && (
                <span className={lastFailed ? "text-[var(--color-error)]" : undefined}>
                  {/* A test sets this line but is not counted below: say that it was one. */}
                  {hook.lastDeliveryTest
                    ? lastFailed
                      ? "Letzter Test fehlgeschlagen"
                      : "Letzter Test zugestellt"
                    : lastFailed
                      ? hook.lastDeliveryRetrying
                        ? "Letzter Versuch fehlgeschlagen, wird erneut versucht"
                        : hook.lastDeliveryStoppedByPause
                          ? "Letzter Versuch fehlgeschlagen, wegen der Pause kein weiterer Versuch"
                          : "Zuletzt fehlgeschlagen"
                      : "Zuletzt zugestellt"}
                  {lastResponse && ` (${lastResponse})`}
                </span>
              )}
            </p>
            <p className="text-xs text-[var(--color-on-surface-variant)] mt-1.5 font-mono break-all">
              {hook.method} {hook.url}
            </p>
            {hostWarning && (
              <p role="status" data-testid="webhook-host-warning" className="text-xs text-[var(--color-error)] mt-1.5 leading-relaxed">
                {hostWarning}
              </p>
            )}
            {hook.description && (
              <p className="text-xs text-[var(--color-on-surface-variant)] mt-1.5 line-clamp-2">
                {hook.description}
              </p>
            )}
            <p className="text-xs text-[var(--color-on-surface-variant)] mt-2">
              <span className="text-[var(--color-on-surface)]">Ereignisse:</span>{" "}
              {shownEvents.join(", ")}
              {moreEvents > 0 && ` und ${moreEvents} ${moreEvents === 1 ? "weiteres" : "weitere"}`}
            </p>
          </div>
          {canManage && (
            <div className="flex items-center gap-1 flex-shrink-0 -ml-2.5 sm:ml-0">
              <button
                type="button"
                onClick={handleTest}
                disabled={testing}
                title="Testereignis senden"
                aria-label={`Testereignis an ${hook.name} senden`}
                className={iconButton}
              >
                {testing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Play className="w-4 h-4" />
                )}
              </button>
              <button
                type="button"
                onClick={onToggleActive}
                title={hook.active ? "Pausieren" : "Aktivieren"}
                aria-label={hook.active ? `${hook.name} pausieren` : `${hook.name} aktivieren`}
                className={iconButton}
              >
                {hook.active ? (
                  <MinusCircle className="w-4 h-4" />
                ) : (
                  <PlusCircle className="w-4 h-4" />
                )}
              </button>
              <button
                type="button"
                onClick={onEdit}
                className="h-11 px-3 rounded-md text-xs font-medium text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors"
              >
                Bearbeiten
              </button>
              <button
                type="button"
                onClick={onDelete}
                title="Löschen"
                aria-label={`${hook.name} löschen`}
                className={cn(iconButton, "text-[var(--color-error)] hover:bg-[var(--color-error-container)]/40")}
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {testResult && (
          <div
            role="status"
            data-test-result=""
            className={cn(
              "mt-3 pl-3 pr-1 py-1 rounded-md flex items-start gap-2 text-xs",
              testResult.success
                ? "bg-[var(--color-status-confirmed)]/10 text-[var(--color-on-surface)]"
                : "bg-[var(--color-error-container)] text-[var(--color-on-error-container)]",
            )}
          >
            {testResult.success ? (
              <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-3.5 text-[var(--color-status-confirmed)]" />
            ) : (
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-3.5" />
            )}
            <div className="flex-1 min-w-0 py-3">
              <p className="font-medium">
                {testResult.success ? "Test erfolgreich" : "Test fehlgeschlagen"}
                {test?.response && ` · ${test.response}`}
                {testResult.durationMs != null && ` · ${testResult.durationMs} ms`}
              </p>
              {testResult.requestError && <p className="mt-0.5">{testResult.requestError}</p>}
              {testResult.event && (
                <p className="mt-0.5">
                  Gesendet wurde ein Beispiel für „{eventLabel(testResult.event)}“ (
                  <span className="font-mono">{testResult.event}</span>) mit erfundenen Daten.
                </p>
              )}
              {test?.reason && <p className="mt-0.5">{test.reason}</p>}
              {test?.raw && (
                <p className="mt-1 font-mono break-all">Gemeldet wurde: {test.raw}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setTestResult(null)}
              aria-label="Testergebnis schließen"
              className="w-11 h-11 flex-shrink-0 rounded-md flex items-center justify-center hover:bg-black/5"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 text-xs text-[var(--color-on-surface-variant)]">
          <p className="py-1">
            <span title="Gezählt wird jedes Ereignis einmal, mit seinem Ergebnis nach allen Wiederholungen. Testereignisse zählen nicht mit.">
              {hook.successCount.toLocaleString("de-DE")} {hook.successCount === 1 ? "Ereignis" : "Ereignisse"} zugestellt,{" "}
              {hook.failureCount.toLocaleString("de-DE")} fehlgeschlagen
            </span>
            {hook.lastTriggeredAt && (
              <>
                {" "}
                · zuletzt gesendet {deliveryTime(hook.lastTriggeredAt)}
                {hook.lastDeliveryTest && " (Test)"}
              </>
            )}
          </p>
          <button
            type="button"
            onClick={handleToggleExpand}
            aria-expanded={expanded}
            className="min-h-11 -my-1 flex items-center gap-1 font-medium hover:text-[var(--color-on-surface)]"
          >
            {expanded ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
            Details und Verlauf
          </button>
        </div>
      </div>

      {expanded && (
        <div className="border-t border-[var(--color-surface-container)] p-4 sm:p-5 space-y-5">
          <dl className="grid grid-cols-2 lg:grid-cols-4 gap-x-3 gap-y-3 text-xs">
            <MetaField label="Methode" value={hook.method} />
            <MetaField label="Content-Type" value={hook.contentType} />
            <MetaField label="Zeitlimit" value={`${hook.timeoutMs.toLocaleString("de-DE")} ms`} />
            <MetaField
              label="Wiederholungen"
              value={hook.retryEnabled ? `höchstens ${hook.maxRetries}` : "aus"}
              mono={false}
            />
            <MetaField
              label="Payload-Format"
              value={hook.payloadTemplate === "raw" ? "Raw (nur Daten)" : "Standard (mit Metadaten)"}
              mono={false}
            />
            <div className="col-span-2 lg:col-span-3">
              <MetaField label="Secret" value={hook.secret} />
              <p className="text-xs text-[var(--color-on-surface-variant)] mt-1">
                Das vollständige Secret wurde nur beim Anlegen angezeigt.
                {canManage && " Ist es verloren gegangen, erzeugen Sie ein neues."}
              </p>
              {canManage && (
                <button type="button" onClick={onRotate} className={textButton}>
                  <RefreshCw className="w-3.5 h-3.5" />
                  Secret neu erzeugen
                </button>
              )}
            </div>
          </dl>

          {Object.keys(hook.headers ?? {}).length > 0 && (
            <div>
              <h4 className={cn(groupLabel, "mb-1.5")}>Eigene Header</h4>
              <div className="space-y-1 font-mono text-xs">
                {Object.entries(hook.headers).map(([k, v]) => (
                  <div key={k} className="flex gap-2">
                    <span className="text-[var(--color-primary)] flex-shrink-0">{k}:</span>
                    <span className="text-[var(--color-on-surface-variant)] break-all">
                      {v}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="flex flex-wrap items-center justify-between gap-x-4">
              <h4 className={groupLabel}>Letzte Zustellungen</h4>
              <div className="flex flex-wrap items-center gap-x-4">
                <button
                  type="button"
                  onClick={toggleFailedOnly}
                  aria-pressed={failedOnly}
                  data-testid="deliveries-failed-only"
                  className={textButton}
                >
                  {failedOnly ? "Alle anzeigen" : "Nur fehlgeschlagene"}
                </button>
                <button type="button" onClick={() => loadDeliveries()} disabled={loadingDeliveries} className={textButton}>
                  <RefreshCw className={cn("w-3.5 h-3.5", loadingDeliveries && "animate-spin")} />
                  Aktualisieren
                </button>
              </div>
            </div>
            {deliveriesError && (
              <div role="alert" data-testid="deliveries-error" className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <p className="text-xs text-[var(--color-error)]">
                  {deliveriesError}
                  {deliveries !== null && " Sie sehen den Stand von vorhin."}
                </p>
                <button
                  type="button"
                  onClick={() => loadDeliveries()}
                  disabled={loadingDeliveries || loadingMore}
                  className={textButton}
                >
                  Erneut versuchen
                </button>
              </div>
            )}
            {deliveries === null ? (
              deliveriesError ? null : (
              <div className="flex justify-center py-4">
                <Loader2 className="w-4 h-4 animate-spin text-[var(--color-outline)]" />
              </div>
              )
            ) : deliveries.length === 0 ? (
              <p className="text-xs text-[var(--color-on-surface-variant)] py-2">
                {failedOnly ? "Keine fehlgeschlagenen Zustellungen." : "Noch keine Zustellungen."}
              </p>
            ) : (
              <>
                {/* Lines between the entries, no frame around each: the card
                    is the one frame (V2A-602). */}
                <ul data-testid="deliveries" className="divide-y divide-[var(--color-surface-container)]">
                  {deliveries.map((d) => (
                    <DeliveryRow
                      key={d.id}
                      delivery={d}
                      label={eventLabel(d.event)}
                      onResend={
                        canManage && d.sendable
                          ? async () => {
                              await api.admin.resendWebhookDelivery(hook.id, d.id);
                              await Promise.all([loadDeliveries(), onReload()]);
                            }
                          : null
                      }
                    />
                  ))}
                </ul>
                <div className="flex flex-wrap items-center gap-x-4 mt-1">
                  <p data-testid="deliveries-count" className="text-xs text-[var(--color-on-surface-variant)] py-2">
                    {deliveries.length >= deliveryTotal
                      ? `${deliveryTotal.toLocaleString("de-DE")} ${
                          failedOnly
                            ? deliveryTotal === 1
                              ? "fehlgeschlagene Zustellung"
                              : "fehlgeschlagene Zustellungen"
                            : deliveryTotal === 1
                              ? "Zustellung"
                              : "Zustellungen"
                        }`
                      : `${deliveries.length.toLocaleString("de-DE")} von ${deliveryTotal.toLocaleString("de-DE")} ${
                          failedOnly ? "fehlgeschlagenen Zustellungen" : "Zustellungen"
                        }, die neuesten zuerst`}
                  </p>
                  {nextCursor && (
                    <button
                      type="button"
                      onClick={loadMoreDeliveries}
                      disabled={loadingMore || loadingDeliveries}
                      data-testid="deliveries-more"
                      className={textButton}
                    >
                      {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      Ältere laden
                    </button>
                  )}
                </div>
              </>
            )}
            <p className="text-xs text-[var(--color-on-surface-variant)] mt-3 leading-relaxed">
              Jede Zustellung steht hier mit ihrer Anfrage (bis{" "}
              {DELIVERY_LOG_REQUEST_CHARS.toLocaleString("de-DE")} Zeichen) und der Antwort des Empfängers (bis{" "}
              {DELIVERY_LOG_RESPONSE_CHARS.toLocaleString("de-DE")} Zeichen). Zeiten sind die Ortszeit des
              Restaurants.
              {DELIVERY_LOG_RETENTION_DAYS !== null &&
                ` Einträge werden nach ${DELIVERY_LOG_RETENTION_DAYS} Tagen gelöscht.`}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

/** JSON with line breaks when the text is JSON, the text itself otherwise. */
function readable(body: string): string {
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}

function DeliveryRow({
  delivery,
  label,
  onResend,
}: {
  delivery: Delivery;
  label: string;
  /** null: a test, no whole body, or no right to. */
  onResend: (() => Promise<void>) | null;
}) {
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [resendError, setResendError] = useState<string | null>(null);
  const text = describeDelivery(delivery);
  const waiting = !delivery.success && !!delivery.nextAttemptAt;
  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="w-full min-h-11 py-2 text-left text-xs grid grid-cols-[auto_minmax(0,1fr)] xl:grid-cols-[auto_minmax(0,1fr)_minmax(0,1.3fr)_auto] gap-x-2.5 gap-y-0.5 items-center"
      >
        <span
          aria-hidden="true"
          className={cn(
            "w-2 h-2 rounded-full",
            delivery.success
              ? "bg-[var(--color-status-confirmed)]"
              : text.unsent
                ? "bg-[var(--color-outline)]"
                : "bg-[var(--color-error)]",
          )}
        />
        <span className="font-medium text-[var(--color-on-surface)] break-words">{label}</span>
        <span
          className={cn(
            "col-start-2 xl:col-start-auto",
            delivery.success ? "text-[var(--color-on-surface-variant)]" : "text-[var(--color-error)]",
          )}
        >
          {text.status}
          {text.response && ` · ${text.response}`}
          {` · ${delivery.attempt}. Versuch`}
        </span>
        <span className="col-start-2 xl:col-start-auto text-[var(--color-on-surface-variant)] tabular-nums xl:text-right">
          {deliveryTime(delivery.createdAt)}
        </span>
      </button>
      {open && (
        <div className="pl-[18px] pb-3 space-y-2.5 text-xs">
          {text.reason && <p className="text-[var(--color-on-surface)]">{text.reason}</p>}
          {text.raw && (
            <p className="text-[var(--color-on-surface-variant)]">
              Gemeldet wurde: <span className="font-mono break-all">{text.raw}</span>
            </p>
          )}
          {text.followUp && <p className="text-[var(--color-on-surface-variant)]">{text.followUp}</p>}
          {waiting && (
            <p className="text-[var(--color-on-surface-variant)]">
              Nächster Versuch: {deliveryTime(delivery.nextAttemptAt)}
            </p>
          )}
          {onResend && (
            <div>
              <button
                type="button"
                disabled={sending}
                className={textButton}
                onClick={async () => {
                  setSending(true);
                  setResendError(null);
                  try {
                    await onResend();
                  } catch (err) {
                    setResendError(adminErrorMessage(err, "Die Zustellung konnte nicht noch einmal gesendet werden."));
                  } finally {
                    setSending(false);
                  }
                }}
              >
                <RefreshCw className={cn("w-3.5 h-3.5", sending && "animate-spin")} />
                Noch einmal senden
              </button>
              {resendError && <p role="alert" className="text-[var(--color-error)]">{resendError}</p>}
            </div>
          )}
          <p className="text-[var(--color-on-surface-variant)]">
            Ereignis <span className="font-mono break-all">{delivery.event}</span>
            {delivery.durationMs != null && ` · Dauer ${delivery.durationMs.toLocaleString("de-DE")} ms`}
          </p>
          {delivery.bodiesHidden && (
            <p className="text-[var(--color-on-surface-variant)]">Den Inhalt sieht, wer die Gästeliste ansehen darf.</p>
          )}
          {delivery.requestBody && (
            <div>
              <p className="font-medium text-[var(--color-on-surface)] mb-1">Anfrage</p>
              <pre className="p-2 bg-[var(--color-surface-container)] rounded font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all max-h-72 overflow-y-auto">
                {readable(delivery.requestBody)}
              </pre>
            </div>
          )}
          {delivery.responseBody ? (
            <div>
              <p className="font-medium text-[var(--color-on-surface)] mb-1">Antwort des Empfängers</p>
              <pre className="p-2 bg-[var(--color-surface-container)] rounded font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all max-h-72 overflow-y-auto">
                {readable(delivery.responseBody)}
              </pre>
            </div>
          ) : (
            delivery.statusCode != null && !delivery.bodiesHidden && (
              <p className="text-[var(--color-on-surface-variant)]">Die Antwort des Empfängers hatte keinen Inhalt.</p>
            )
          )}
        </div>
      )}
    </li>
  );
}

function MetaField({ label, value, mono = true }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-[var(--color-on-surface-variant)] mb-0.5">{label}</dt>
      <dd className={cn("text-xs text-[var(--color-on-surface)]", mono ? "font-mono break-all" : "break-words")}>{value}</dd>
    </div>
  );
}

function formFromHook(hook: Webhook | null): FormState {
  if (!hook) return { ...EMPTY_FORM };
  return {
    name: hook.name,
    url: hook.url,
    description: hook.description ?? "",
    events: [...hook.events],
    active: hook.active,
    method: hook.method,
    payloadTemplate: hook.payloadTemplate,
    retryEnabled: hook.retryEnabled,
    maxRetries: String(hook.maxRetries),
    timeoutMs: String(hook.timeoutMs),
    contentType: hook.contentType,
    headers: Object.entries(hook.headers ?? {}).map(([key, value]) => ({ key, value })),
  };
}

/** What the form can tell without asking the server. The server checks everything again. */
function checkForm(form: FormState): FieldErrors {
  const errors: FieldErrors = {};
  if (!form.name.trim()) errors.name = "Bitte geben Sie einen Namen ein.";
  if (!form.url.trim()) errors.url = "Bitte geben Sie eine Adresse ein.";
  else {
    try {
      const u = new URL(form.url.trim());
      // The whole rule at once, as the server words it: an address in the own
      // network typed with http:// was refused twice, each time for one reason.
      if (u.protocol !== "https:") {
        errors.url =
          "Die Adresse muss öffentlich erreichbar sein und mit https:// beginnen. Adressen im eigenen Netz, localhost und IP-Adressen privater Bereiche sind nicht möglich.";
      }
    } catch {
      errors.url = "Bitte geben Sie eine vollständige Adresse ein, zum Beispiel https://example.com/webhooks/platzeo.";
    }
  }
  if (form.events.length === 0) errors.events = "Bitte wählen Sie mindestens ein Ereignis.";
  if (!parseNumberInput(form.timeoutMs, TIMEOUT_RULE).ok) {
    errors.timeoutMs = "Das Zeitlimit muss zwischen 1.000 und 30.000 Millisekunden liegen.";
  }
  if (form.retryEnabled) {
    if (!parseNumberInput(form.maxRetries, RETRIES_RULE).ok) {
      errors.maxRetries = "Die Zahl der Wiederholungen muss zwischen 0 und 10 liegen.";
    }
  }
  if (form.headers.some((h) => !h.key.trim() && h.value.trim())) {
    errors.headers = "Ein Header hat einen Wert, aber keinen Namen.";
  }
  return errors;
}

/** The sentence a save answered with when the host of the address gave no answer (V2M-1). */
function savedHostWarning(saved: unknown): string | null {
  const warning = (saved as { warning?: { message?: unknown } } | null)?.warning;
  return warning && typeof warning.message === "string" ? warning.message : null;
}

function WebhookModal({
  mode,
  editingHook,
  hostWarning,
  events,
  onClose,
  onRotate,
  onSaved,
}: {
  mode: "create" | "edit";
  editingHook: Webhook | null;
  /** What the last save said about the address of `editingHook`. */
  hostWarning?: string;
  events: EventOption[];
  onClose: () => void;
  onRotate: (hook: Webhook) => void;
  onSaved: (
    saved: { id: string; warning: string | null },
    created?: { secret: string; name: string },
  ) => Promise<void>;
}) {
  const [initial] = useState<FormState>(() => formFromHook(editingHook));
  const [form, setForm] = useState<FormState>(initial);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  /** An error that belongs to no field (no connection, no permission, …). */
  const [failure, setFailure] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  const dirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(initial), [form, initial]);

  /** Change fields and take back the error of each one that is being corrected. */
  function update(patch: Partial<FormState>) {
    setForm((f) => ({ ...f, ...patch }));
    setFailure(null);
    setErrors((e) => {
      const keys = Object.keys(patch).filter((k) => e[k]);
      if (keys.length === 0) return e;
      const next = { ...e };
      for (const k of keys) delete next[k];
      return next;
    });
  }

  function toggleEvent(key: string) {
    update({
      events: form.events.includes(key)
        ? form.events.filter((e) => e !== key)
        : [...form.events, key],
    });
  }

  function updateHeader(i: number, field: "key" | "value", v: string) {
    update({ headers: form.headers.map((h, idx) => (idx === i ? { ...h, [field]: v } : h)) });
  }

  /** Mark the fields and bring the first one into view. */
  function showErrors(found: FieldErrors) {
    setErrors(found);
    const first = FIELD_ORDER.find((k) => found[k]) ?? Object.keys(found)[0];
    if (!first) return;
    // After the render that puts the messages on the page.
    requestAnimationFrame(() => {
      const el = bodyRef.current?.querySelector<HTMLElement>(`[data-field="${first}"]`);
      if (!el) return;
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      el.querySelector<HTMLElement>("input, select, textarea, button")?.focus({ preventScroll: true });
    });
  }

  async function handleSubmit() {
    setFailure(null);
    const found = checkForm(form);
    if (Object.keys(found).length > 0) {
      showErrors(found);
      return;
    }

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
      // Kept as it was while retries are off, so switching them on again
      // brings the old number back.
      maxRetries: form.retryEnabled
        ? (numberValue(form.maxRetries, RETRIES_RULE) ?? 3)
        : (editingHook?.maxRetries ?? 3),
      timeoutMs: numberValue(form.timeoutMs, TIMEOUT_RULE) ?? 10000,
      contentType: form.contentType.trim() || "application/json",
      headers: headersObj,
    };

    setSaving(true);
    try {
      if (mode === "create") {
        const created = await api.admin.createWebhook(payload);
        await onSaved(
          { id: created.id, warning: savedHostWarning(created) },
          { secret: created.secret, name: created.name },
        );
      } else if (editingHook) {
        const updated = await api.admin.updateWebhook(editingHook.id, payload);
        await onSaved({ id: editingHook.id, warning: savedHostWarning(updated) });
      }
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors && Object.keys(e.fieldErrors).length > 0) {
        showErrors(e.fieldErrors);
      } else {
        setFailure(adminErrorMessage(e, "Der Webhook konnte nicht gespeichert werden. Bitte versuchen Sie es erneut."));
      }
    } finally {
      setSaving(false);
    }
  }

  const errorCount = Object.keys(errors).length;
  const footerError =
    failure ??
    (errorCount === 1
      ? Object.values(errors)[0]
      : errorCount > 1
        ? `Bitte prüfen Sie die ${errorCount} markierten Felder.`
        : null);

  return (
    <Modal
      open
      onClose={onClose}
      title={mode === "create" ? "Neuer Webhook" : "Webhook bearbeiten"}
      className="max-w-2xl"
      dirty={dirty}
      footer={
        <DialogFooter error={footerError}>
          <Button variant="ghost" className="h-11" onClick={onClose} disabled={saving}>
            Abbrechen
          </Button>
          <Button className="h-11" onClick={handleSubmit} disabled={saving}>
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            {mode === "create" ? "Erstellen" : "Speichern"}
          </Button>
        </DialogFooter>
      }
    >
      <div ref={bodyRef} className="space-y-5">
        <div data-field="name">
          <Input
            id="webhook-name"
            label="Name"
            placeholder="z. B. Kassensystem"
            value={form.name}
            maxLength={100}
            error={errors.name}
            onChange={(e) => update({ name: e.target.value })}
          />
        </div>

        <div data-field="url">
          <Input
            id="webhook-url"
            label="URL"
            type="url"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="https://example.com/webhooks/platzeo"
            value={form.url}
            error={errors.url}
            aria-describedby="webhook-url-hint"
            onChange={(e) => update({ url: e.target.value })}
          />
          {!errors.url && (
            <p id="webhook-url-hint" className="text-xs text-[var(--color-on-surface-variant)] mt-1">
              Öffentlich erreichbare Adresse, die mit https:// beginnt.
            </p>
          )}
          {!errors.url && hostWarning && editingHook && form.url.trim() === editingHook.url && (
            <p role="status" className="text-xs text-[var(--color-error)] mt-1 leading-relaxed">
              {hostWarning}
            </p>
          )}
        </div>

        <div data-field="description">
          <label htmlFor="webhook-description" className={groupLabel}>
            Beschreibung (optional)
          </label>
          <textarea
            id="webhook-description"
            className="input-underline pointer-coarse:min-h-11 w-full py-2 text-sm pointer-coarse:text-base text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent mt-1 resize-none"
            rows={2}
            maxLength={1000}
            placeholder="Wofür wird dieser Webhook verwendet?"
            value={form.description}
            onChange={(e) => update({ description: e.target.value })}
          />
          {errors.description && <p className="text-xs text-[var(--color-error)] mt-0.5">{errors.description}</p>}
        </div>

        <fieldset data-field="events">
          <legend className={cn(groupLabel, "mb-2")}>Ereignisse</legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {events.map((ev) => {
              const active = form.events.includes(ev.key);
              return (
                <button
                  key={ev.key}
                  type="button"
                  role="checkbox"
                  aria-checked={active}
                  onClick={() => toggleEvent(ev.key)}
                  className={cn(
                    "min-h-11 flex items-center gap-2.5 px-2 py-2 rounded-md text-xs text-left transition-colors",
                    active
                      ? "bg-[var(--color-primary)]/10 text-[var(--color-primary)]"
                      : "text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)]",
                  )}
                >
                  {/* The check box is the mark of a choice; the row has no frame (V2A-602). */}
                  <span
                    aria-hidden="true"
                    className={cn(
                      "w-4 h-4 flex-shrink-0 rounded-sm border flex items-center justify-center",
                      active
                        ? "bg-[var(--color-primary)] border-[var(--color-primary)] text-[var(--color-on-primary)]"
                        : "border-[var(--color-outline)]",
                    )}
                  >
                    {active && <Check className="w-3 h-3" />}
                  </span>
                  <div className="min-w-0">
                    <div className="font-medium truncate">{ev.label}</div>
                    <div className="font-mono text-[11px] opacity-70 truncate">
                      {ev.key}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
          {errors.events && (
            <p className="text-xs text-[var(--color-error)] mt-1.5">{errors.events}</p>
          )}
        </fieldset>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div data-field="method">
            <Select
              id="webhook-method"
              label="HTTP-Methode"
              value={form.method}
              error={errors.method}
              onChange={(e) => update({ method: e.target.value })}
              options={[
                { value: "POST", label: "POST" },
                { value: "PUT", label: "PUT" },
                { value: "PATCH", label: "PATCH" },
              ]}
            />
          </div>
          <div data-field="payloadTemplate">
            <Select
              id="webhook-payload"
              label="Payload-Format"
              value={form.payloadTemplate}
              error={errors.payloadTemplate}
              onChange={(e) => update({ payloadTemplate: e.target.value as "standard" | "raw" })}
              options={[
                { value: "standard", label: "Standard (mit Metadaten)" },
                { value: "raw", label: "Raw (nur Daten)" },
              ]}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div data-field="contentType">
            <Input
              id="webhook-content-type"
              label="Content-Type"
              value={form.contentType}
              maxLength={50}
              error={errors.contentType}
              onChange={(e) => update({ contentType: e.target.value })}
            />
          </div>
          <div data-field="timeoutMs">
            <NumberInput
              id="webhook-timeout"
              label="Zeitlimit (ms)"
              {...TIMEOUT_RULE}
              text={form.timeoutMs}
              error={errors.timeoutMs}
              onText={(text) => update({ timeoutMs: text })}
            />
          </div>
        </div>

        <div data-field="headers">
          <div className="flex items-center justify-between gap-3">
            <div className={groupLabel}>Eigene Header</div>
            <button
              type="button"
              onClick={() => update({ headers: [...form.headers, { key: "", value: "" }] })}
              className={textButton}
            >
              <Plus className="w-3.5 h-3.5" />
              Header hinzufügen
            </button>
          </div>
          {form.headers.length === 0 ? (
            <p className="text-xs text-[var(--color-on-surface-variant)]">
              Keine zusätzlichen Header.
            </p>
          ) : (
            <div className="space-y-1">
              {form.headers.map((h, i) => (
                <div key={i} className="flex gap-2 items-center">
                  <input
                    aria-label={`Name von Header ${i + 1}`}
                    className="input-underline pointer-coarse:min-h-11 flex-1 min-w-0 py-2 text-xs pointer-coarse:text-base font-mono bg-transparent"
                    placeholder="Authorization"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={h.key}
                    onChange={(e) => updateHeader(i, "key", e.target.value)}
                  />
                  <input
                    aria-label={`Wert von Header ${i + 1}`}
                    className="input-underline pointer-coarse:min-h-11 flex-1 min-w-0 py-2 text-xs pointer-coarse:text-base font-mono bg-transparent"
                    placeholder="Bearer …"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={h.value}
                    onChange={(e) => updateHeader(i, "value", e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => update({ headers: form.headers.filter((_, idx) => idx !== i) })}
                    aria-label={`Header ${i + 1} entfernen`}
                    className={cn(iconButton, "flex-shrink-0 text-[var(--color-error)] hover:bg-[var(--color-error-container)]/40")}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
          {errors.headers && (
            <p className="text-xs text-[var(--color-error)] mt-1.5">{errors.headers}</p>
          )}
        </div>

        <div className="rounded-md bg-[var(--color-surface-container-low)] px-4 py-2">
          <label data-field="retryEnabled" className="min-h-11 flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={form.retryEnabled}
              onChange={(e) => update({ retryEnabled: e.target.checked })}
            />
            <span>Fehlgeschlagene Zustellungen wiederholen</span>
          </label>
          {form.retryEnabled && (
            <div data-field="maxRetries" className="pb-2">
              <NumberInput
                id="webhook-retries"
                label="Wiederholungen (0 bis 10)"
                {...RETRIES_RULE}
                text={form.maxRetries}
                error={errors.maxRetries}
                onText={(text) => update({ maxRetries: text })}
              />
            </div>
          )}
          <label data-field="active" className="min-h-11 flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={form.active}
              onChange={(e) => update({ active: e.target.checked })}
            />
            <span>Webhook aktiv</span>
          </label>
        </div>

        <PayloadPreview form={form} />

        {mode === "edit" && editingHook && (
          <div className="pt-4 border-t border-[var(--color-surface-container)]">
            <div className={groupLabel}>Secret</div>
            <p className="text-xs font-mono text-[var(--color-on-surface)] break-all mt-1">{editingHook.secret}</p>
            <p className="text-xs text-[var(--color-on-surface-variant)] mt-1">
              Das vollständige Secret wurde nur beim Anlegen angezeigt. Ist es verloren gegangen, erzeugen Sie
              ein neues.
            </p>
            <button type="button" onClick={() => onRotate(editingHook)} className={textButton}>
              <RefreshCw className="w-3.5 h-3.5" />
              Secret neu erzeugen
            </button>
          </div>
        )}
      </div>
    </Modal>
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
    { key: "X-platzeo-Event", value: activeEvent ?? "-" },
    { key: "X-platzeo-Delivery", value: PREVIEW_DELIVERY_ID },
    { key: "X-platzeo-Payload-Version", value: String(WEBHOOK_PAYLOAD_VERSION) },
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
      <div className="flex items-center justify-between gap-3">
        <div className={groupLabel}>Payload-Vorschau</div>
        {preview && (
          <button type="button" onClick={copyBody} className={textButton}>
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5" />
                Kopiert
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                Body kopieren
              </>
            )}
          </button>
        )}
      </div>

      {form.events.length === 0 ? (
        <p className="text-xs text-[var(--color-on-surface-variant)]">
          Wählen Sie oben ein Ereignis, um die Vorschau zu sehen.
        </p>
      ) : (
        <>
          {form.events.length > 1 && (
            <div className="mb-2 max-w-xs">
              <Select
                id="webhook-preview-event"
                aria-label="Ereignis der Vorschau"
                value={activeEvent ?? ""}
                onChange={(e) => setSelectedEvent(e.target.value)}
                options={form.events.map((ev) => ({ value: ev, label: ev }))}
                className="font-mono text-xs min-h-11"
              />
            </div>
          )}

          <div className="rounded-md border border-[var(--color-surface-container)] overflow-hidden">
            <div className="px-3 py-2 bg-[var(--color-surface-container-low)] text-xs font-mono text-[var(--color-on-surface-variant)] break-all">
              <span className="font-semibold text-[var(--color-on-surface)]">{form.method}</span>{" "}
              {form.url || "https://example.com/…"}
            </div>
            <div className="px-3 py-2 border-t border-[var(--color-surface-container)] bg-[var(--color-surface-container-lowest)]">
              <div className="text-xs font-medium text-[var(--color-on-surface-variant)] mb-1">
                Header
              </div>
              <div className="font-mono text-[11px] leading-relaxed space-y-0.5">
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
              <div className="text-xs font-medium text-[var(--color-on-surface-variant)] mb-1">
                Body
              </div>
              <pre className="font-mono text-[11px] leading-relaxed text-[var(--color-on-surface)] whitespace-pre-wrap break-all">
                {preview?.body}
              </pre>
            </div>
          </div>
          <p className="mt-2 text-xs text-[var(--color-on-surface-variant)]">
            Beispieldaten. Echte Zustellungen enthalten die tatsächlichen IDs und Zeitstempel.
          </p>
        </>
      )}
    </div>
  );
}

function SecretRevealModal({
  secret,
  rotated,
  name,
  onClose,
}: {
  secret: string;
  rotated: boolean;
  name: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  /** Closing without having copied asks once: the secret cannot be shown again. */
  const [asking, setAsking] = useState(false);
  const everCopied = useRef(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(secret);
      everCopied.current = true;
      setCopied(true);
      setCopyFailed(false);
      setAsking(false);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopyFailed(true);
    }
  }

  function requestClose() {
    if (everCopied.current || asking) onClose();
    else setAsking(true);
  }

  return (
    <Modal
      open
      onClose={requestClose}
      title={rotated ? "Neues Secret" : "Webhook erstellt"}
      className="max-w-md"
      footer={
        <DialogFooter
          error={
            asking
              ? "Das Secret wird nicht noch einmal angezeigt. Haben Sie es gespeichert?"
              : copyFailed
                ? "Das Kopieren hat nicht geklappt. Bitte markieren Sie das Secret und kopieren Sie es von Hand."
                : null
          }
        >
          <Button variant="secondary" className="h-11" onClick={copy}>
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
          <Button className="h-11" onClick={requestClose}>
            {asking ? "Trotzdem schließen" : "Schließen"}
          </Button>
        </DialogFooter>
      }
    >
      <p className="text-sm text-[var(--color-on-surface)] leading-relaxed">
        {rotated
          ? `Das Secret von „${name}“ wurde neu erzeugt. Das bisherige gilt nicht mehr.`
          : `„${name}“ ist angelegt.`}{" "}
        Das Secret wird nur jetzt vollständig angezeigt. Bitte kopieren Sie es und bewahren Sie es sicher auf.
        Später sehen Sie nur noch einen Ausschnitt.
      </p>

      <div
        data-secret=""
        className="mt-4 p-3 bg-[var(--color-surface-container-low)] rounded-md font-mono text-xs break-all select-all"
      >
        {secret}
      </div>

      <p className="mt-4 text-xs text-[var(--color-on-surface-variant)] leading-relaxed">
        Mit dem Secret prüfen Sie den Header <code>X-platzeo-Signature</code>: HMAC-SHA256 über{" "}
        <code>&#123;timestamp&#125;.&#123;body&#125;</code>.
      </p>
    </Modal>
  );
}
