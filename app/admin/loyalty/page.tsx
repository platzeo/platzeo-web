"use client";

import { useState, useEffect, useCallback } from "react";
import {
  Gift,
  Settings as SettingsIcon,
  Users,
  UserPlus,
  Scan,
  Loader2,
  Check,
  Download,
} from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

interface Program {
  id: string;
  slug: string;
  active: boolean;
  mode: "stamp" | "points";
  stampsRequired: number;
  pointsPerVisit: number;
  rewardTitle: string;
  rewardDescription: string | null;
  terms: string | null;
  expiryMonths: number | null;
  primaryColor: string | null;
  cardSequence: number;
}

interface CardRow {
  id: string;
  cardNumber: string;
  stampCount: number;
  pointsBalance: number;
  status: "active" | "blocked" | "expired";
  issuedAt: string;
  firstName: string;
  lastName: string;
  email: string;
  hasAccount: boolean;
}

const TABS = [
  { id: "program",  label: "Programm",  icon: SettingsIcon },
  { id: "cards",    label: "Karten",    icon: Users },
  { id: "issue",    label: "Ausgeben",  icon: UserPlus },
  { id: "scan",     label: "Einlösen",  icon: Scan },
] as const;

type Tab = (typeof TABS)[number]["id"];

export default function LoyaltyPage() {
  const [activeTab, setActiveTab] = useState<Tab>("program");
  const [program, setProgram] = useState<Program | null>(null);
  const [cards, setCards] = useState<CardRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);

  const loadProgram = useCallback(async () => {
    const res = await fetch("/api/admin/loyalty/program");
    if (res.ok) setProgram(await res.json());
  }, []);

  const loadCards = useCallback(async () => {
    const res = await fetch("/api/admin/loyalty/cards");
    if (res.ok) setCards(await res.json());
  }, []);

  useEffect(() => {
    (async () => {
      await loadProgram();
      await loadCards();
      setLoading(false);
    })();
  }, [loadProgram, loadCards]);

  async function saveProgram(patch: Partial<Program>) {
    if (!program) return;
    setSaving(true);
    const res = await fetch("/api/admin/loyalty/program", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      setProgram(await res.json());
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 1500);
    }
    setSaving(false);
  }

  if (loading) {
    return (
      <>
        <AdminHeader title="Treueprogramm" />
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--color-on-surface-variant)]" />
        </div>
      </>
    );
  }

  return (
    <>
      <AdminHeader title="Treueprogramm" subtitle={program ? `Kennung: ${program.slug}` : undefined} />

      <div className="px-4 sm:px-8 py-4 sm:py-6 flex-1 flex flex-col gap-4 sm:gap-6 max-w-5xl w-full">
        {/* Activation banner */}
        {program && (
          <div className="bg-[var(--color-surface-container-lowest)] border border-[var(--color-surface-container)] rounded-xl p-4 sm:p-5 flex items-center gap-4">
            <Gift className="w-8 h-8 text-[var(--color-primary)] shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="font-semibold">Treueprogramm {program.active ? "aktiv" : "inaktiv"}</div>
              <div className="text-sm text-[var(--color-on-surface-variant)]">
                {program.active
                  ? "Gäste können Karten anfordern und Wallet-Passes laden."
                  : "Aktiviere das Programm, um Karten auszugeben."}
              </div>
            </div>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={program.active}
                onChange={(e) => saveProgram({ active: e.target.checked })}
                className="w-5 h-5 accent-[var(--color-primary)]"
              />
              <span className="text-sm">{program.active ? "Aktiv" : "Aus"}</span>
            </label>
          </div>
        )}

        {/* Tabs */}
        <div className="flex gap-1 border-b border-[var(--color-surface-container)] overflow-x-auto">
          {TABS.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id)}
                className={cn(
                  "flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap",
                  activeTab === t.id
                    ? "border-[var(--color-primary)] text-[var(--color-primary)]"
                    : "border-transparent text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]"
                )}
              >
                <Icon className="w-4 h-4" />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Tab content */}
        {activeTab === "program" && program && (
          <ProgramTab key={program.id} program={program} onSave={saveProgram} saving={saving} savedFlash={savedFlash} />
        )}
        {activeTab === "cards" && <CardsTab cards={cards} onReload={loadCards} />}
        {activeTab === "issue" && program?.active && (
          <IssueTab onIssued={() => { loadCards(); setActiveTab("cards"); }} />
        )}
        {activeTab === "issue" && !program?.active && (
          <div className="text-sm text-[var(--color-on-surface-variant)]">
            Aktiviere das Programm, um Karten auszugeben.
          </div>
        )}
        {activeTab === "scan" && (
          <div className="text-sm text-[var(--color-on-surface-variant)] bg-[var(--color-surface-container-lowest)] border border-[var(--color-surface-container)] rounded-xl p-6">
            Der Scanner wird in einem kommenden Update freigeschaltet. Bis dahin
            kannst du Karten ausgeben und physisch verteilen.
          </div>
        )}
      </div>
    </>
  );
}

// ────────────────────────────────────────────────────────────────────
// Program tab
// ────────────────────────────────────────────────────────────────────

function ProgramTab({
  program,
  onSave,
  saving,
  savedFlash,
}: {
  program: Program;
  onSave: (patch: Partial<Program>) => void;
  saving: boolean;
  savedFlash: boolean;
}) {
  const [local, setLocal] = useState(program);

  function field<K extends keyof Program>(key: K, value: Program[K]) {
    setLocal((p) => ({ ...p, [key]: value }));
  }

  return (
    <div className="space-y-6">
      <div className="bg-[var(--color-surface-container-lowest)] border border-[var(--color-surface-container)] rounded-xl p-5 space-y-4">
        <div className="font-semibold">Belohnungsart</div>
        <div className="flex flex-col sm:flex-row gap-3">
          <label className={cn(
            "flex-1 border rounded-lg p-4 cursor-pointer",
            local.mode === "stamp" ? "border-[var(--color-primary)] bg-[var(--color-primary)]/5" : "border-[var(--color-surface-container)]"
          )}>
            <input type="radio" checked={local.mode === "stamp"} onChange={() => field("mode", "stamp")} className="sr-only" />
            <div className="font-medium">Stempelkarte</div>
            <div className="text-sm text-[var(--color-on-surface-variant)]">Nach N Besuchen gibt&apos;s die Belohnung.</div>
          </label>
          <label className={cn(
            "flex-1 border rounded-lg p-4 cursor-pointer",
            local.mode === "points" ? "border-[var(--color-primary)] bg-[var(--color-primary)]/5" : "border-[var(--color-surface-container)]"
          )}>
            <input type="radio" checked={local.mode === "points"} onChange={() => field("mode", "points")} className="sr-only" />
            <div className="font-medium">Punkte</div>
            <div className="text-sm text-[var(--color-on-surface-variant)]">Pro Besuch werden Punkte gutgeschrieben.</div>
          </label>
        </div>

        {local.mode === "stamp" ? (
          <div>
            <label className="block text-sm font-medium mb-1">Stempel bis zur Belohnung</label>
            <Input type="number" min={1} max={100} value={local.stampsRequired}
              onChange={(e) => field("stampsRequired", parseInt(e.target.value || "10"))} />
          </div>
        ) : (
          <div>
            <label className="block text-sm font-medium mb-1">Punkte pro Besuch</label>
            <Input type="number" min={0} max={10000} value={local.pointsPerVisit}
              onChange={(e) => field("pointsPerVisit", parseInt(e.target.value || "1"))} />
          </div>
        )}
      </div>

      <div className="bg-[var(--color-surface-container-lowest)] border border-[var(--color-surface-container)] rounded-xl p-5 space-y-4">
        <div className="font-semibold">Belohnung</div>
        <div>
          <label className="block text-sm font-medium mb-1">Titel</label>
          <Input value={local.rewardTitle} onChange={(e) => field("rewardTitle", e.target.value)}
            placeholder="z. B. 1 Hauptgericht gratis" />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Beschreibung</label>
          <textarea
            className="w-full border border-[var(--color-surface-container)] rounded-md px-3 py-2 text-sm bg-[var(--color-surface-container-lowest)]"
            rows={3}
            value={local.rewardDescription ?? ""}
            onChange={(e) => field("rewardDescription", e.target.value || null)}
          />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Gültigkeit (Monate)</label>
          <Input type="number" min={0} max={240}
            value={local.expiryMonths ?? ""}
            placeholder="leer = unbegrenzt"
            onChange={(e) => field("expiryMonths", e.target.value ? parseInt(e.target.value) : null)} />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">AGB / Feindruck</label>
          <textarea
            className="w-full border border-[var(--color-surface-container)] rounded-md px-3 py-2 text-sm bg-[var(--color-surface-container-lowest)]"
            rows={2}
            value={local.terms ?? ""}
            onChange={(e) => field("terms", e.target.value || null)}
          />
        </div>
      </div>

      <div className="flex items-center gap-3">
        <Button
          onClick={() => onSave({
            mode: local.mode,
            stampsRequired: local.stampsRequired,
            pointsPerVisit: local.pointsPerVisit,
            rewardTitle: local.rewardTitle,
            rewardDescription: local.rewardDescription,
            terms: local.terms,
            expiryMonths: local.expiryMonths,
          })}
          disabled={saving}
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
          Speichern
        </Button>
        {savedFlash && <span className="text-sm text-[var(--color-primary)] flex items-center gap-1"><Check className="w-4 h-4" /> Gespeichert</span>}
      </div>
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────
// Cards tab
// ────────────────────────────────────────────────────────────────────

function CardsTab({ cards, onReload }: { cards: CardRow[]; onReload: () => void }) {
  if (cards.length === 0) {
    return (
      <div className="text-sm text-[var(--color-on-surface-variant)] bg-[var(--color-surface-container-lowest)] border border-[var(--color-surface-container)] rounded-xl p-6">
        Noch keine Karten ausgegeben. Wechsle auf &quot;Ausgeben&quot;, um die erste Karte zu erstellen.
      </div>
    );
  }

  async function setStatus(id: string, status: CardRow["status"]) {
    await fetch(`/api/admin/loyalty/cards/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    onReload();
  }

  return (
    <div className="bg-[var(--color-surface-container-lowest)] border border-[var(--color-surface-container)] rounded-xl overflow-hidden">
      <table className="w-full text-sm">
        <thead className="bg-[var(--color-surface-container-low)] text-left">
          <tr>
            <th className="px-4 py-3 font-medium">Karte</th>
            <th className="px-4 py-3 font-medium">Gast</th>
            <th className="px-4 py-3 font-medium">Fortschritt</th>
            <th className="px-4 py-3 font-medium">Status</th>
            <th className="px-4 py-3"></th>
          </tr>
        </thead>
        <tbody>
          {cards.map((c) => (
            <tr key={c.id} className="border-t border-[var(--color-surface-container)]">
              <td className="px-4 py-3 font-mono text-xs">{c.cardNumber}</td>
              <td className="px-4 py-3">
                <div>{c.firstName} {c.lastName}</div>
                <div className="text-xs text-[var(--color-on-surface-variant)]">{c.email}{c.hasAccount && " · 🔗"}</div>
              </td>
              <td className="px-4 py-3">
                {c.stampCount > 0 ? `${c.stampCount} Stempel` : c.pointsBalance > 0 ? `${c.pointsBalance} Punkte` : "—"}
              </td>
              <td className="px-4 py-3">
                <Badge>{c.status}</Badge>
              </td>
              <td className="px-4 py-3 text-right">
                {c.status === "active" ? (
                  <button onClick={() => setStatus(c.id, "blocked")} className="text-xs text-[var(--color-error)] hover:underline">
                    Sperren
                  </button>
                ) : (
                  <button onClick={() => setStatus(c.id, "active")} className="text-xs text-[var(--color-primary)] hover:underline">
                    Freigeben
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────
// Issue tab
// ────────────────────────────────────────────────────────────────────

function IssueTab({ onIssued }: { onIssued: () => void }) {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [sendEmail, setSendEmail] = useState(true);
  const [consent, setConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [issued, setIssued] = useState<{ cardNumber: string; cardId: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!consent) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/loyalty/cards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ firstName, lastName, email, phone: phone || undefined, sendEmail }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error ?? "Fehler");
      } else {
        const body = await res.json();
        setIssued({ cardNumber: body.cardNumber, cardId: body.cardId });
        setFirstName(""); setLastName(""); setEmail(""); setPhone("");
        onIssued();
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={submit} className="bg-[var(--color-surface-container-lowest)] border border-[var(--color-surface-container)] rounded-xl p-5 space-y-4 max-w-xl">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-sm font-medium mb-1">Vorname</label>
          <Input value={firstName} onChange={(e) => setFirstName(e.target.value)} required />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Nachname</label>
          <Input value={lastName} onChange={(e) => setLastName(e.target.value)} required />
        </div>
      </div>
      <div>
        <label className="block text-sm font-medium mb-1">E-Mail</label>
        <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
      </div>
      <div>
        <label className="block text-sm font-medium mb-1">Telefon (optional)</label>
        <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} className="mt-1" />
        <span>E-Mail mit Wallet-Buttons an den Gast senden</span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1" required />
        <span>Der Gast hat dem Erhalt der Treuekarte zugestimmt.</span>
      </label>
      {error && <div className="text-sm text-[var(--color-error)]">{error}</div>}
      <Button type="submit" disabled={submitting || !consent}>
        {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
        Karte ausgeben
      </Button>
      {issued && (
        <div className="bg-[var(--color-primary)]/10 border border-[var(--color-primary)]/30 rounded-lg p-4 text-sm space-y-2">
          <div className="font-medium">Karte ausgegeben: <span className="font-mono">{issued.cardNumber}</span></div>
          <a href={`/admin/loyalty/cards/${issued.cardId}/print`} target="_blank" className="inline-flex items-center gap-1 text-[var(--color-primary)] hover:underline">
            <Download className="w-4 h-4" /> Druckvorlage öffnen
          </a>
        </div>
      )}
    </form>
  );
}
