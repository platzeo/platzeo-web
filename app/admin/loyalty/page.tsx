"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/components/access-provider";
import { useAdminStore } from "@/lib/store";
import { useUnsavedChanges } from "@/lib/use-unsaved-changes";
import { cn } from "@/lib/utils";
import { CardsTab } from "./_components/cards-tab";
import { IssueTab } from "./_components/issue-tab";
import { ProgramTab } from "./_components/program-tab";
import { RedeemTab } from "./_components/redeem-tab";
import { Note } from "./_components/shared";
import { cardListUrl, loyaltyError, loyaltyRequest } from "./_components/request";
import type { CardCounts, CardList, Program } from "./_components/types";

const TABS = [
  { id: "redeem", label: "Einlösen" },
  { id: "cards", label: "Karten" },
  { id: "issue", label: "Ausgeben" },
  { id: "program", label: "Programm" },
] as const;

type Tab = (typeof TABS)[number]["id"];

export default function LoyaltyPage() {
  const { can } = useAccess();
  const { showNotice } = useAdminStore();
  const [activeTab, setActiveTab] = useState<Tab | null>(null);
  const [program, setProgram] = useState<Program | null>(null);
  // The page only knows how many cards there are. The list itself is loaded
  // page by page by the tab that shows it (finding LF-08).
  const [counts, setCounts] = useState<CardCounts>({ all: 0, active: 0, blocked: 0, expired: 0, withBalance: 0 });
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toggling, setToggling] = useState(false);
  const [askOff, setAskOff] = useState(false);
  const [programDirty, setProgramDirty] = useState(false);
  const [pendingTab, setPendingTab] = useState<Tab | null>(null);
  /** A card number the "Einlösen" tab should open at once (from "Ausgeben"). */
  const [openCode, setOpenCode] = useState<string | null>(null);

  const guard = useUnsavedChanges(programDirty && activeTab === "program");

  const loadCounts = useCallback(async () => {
    try {
      setCounts((await loyaltyRequest<CardList>(cardListUrl({ limit: 0 }))).counts);
    } catch (err) {
      showNotice({ tone: "error", text: loyaltyError(err) });
    }
  }, [showNotice]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [p, c] = await Promise.all([
          loyaltyRequest<Program>("/api/admin/loyalty/program"),
          loyaltyRequest<CardList>(cardListUrl({ limit: 0 })),
        ]);
        if (cancelled) return;
        setProgram(p);
        setCounts(c.counts);
        // The till first; a programme that is not running yet starts with its settings.
        setActiveTab(p.active ? "redeem" : "program");
      } catch (err) {
        if (!cancelled) setLoadError(loyaltyError(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (loadError) {
    return (
      <>
        <AdminHeader title="Treueprogramm" />
        <div className="px-4 sm:px-8 py-6">
          <p role="alert" className="text-sm text-[var(--color-error)]">
            {loadError}
          </p>
        </div>
      </>
    );
  }

  if (!program || !activeTab) {
    return (
      <>
        <AdminHeader title="Treueprogramm" />
        <div className="flex-1 flex items-center justify-center py-16">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--color-on-surface-variant)]" />
        </div>
      </>
    );
  }

  const access = program.meta.access;
  const canManage = can("loyalty.manage") && access === "full";
  const canIssue = can("loyalty.cards.issue") && access === "full";

  async function setActive(active: boolean) {
    setToggling(true);
    setAskOff(false);
    try {
      const next = await loyaltyRequest<Program>("/api/admin/loyalty/program", { method: "PUT", body: { active } });
      setProgram(next);
      showNotice({ text: active ? "Treueprogramm eingeschaltet." : "Treueprogramm ausgeschaltet." });
    } catch (err) {
      showNotice({ tone: "error", text: loyaltyError(err) });
    } finally {
      setToggling(false);
    }
  }

  function switchTab(tab: Tab) {
    if (tab === activeTab) return;
    if (activeTab === "program" && programDirty) {
      setPendingTab(tab);
      return;
    }
    setActiveTab(tab);
  }

  const question = guard.pendingHref !== null || pendingTab !== null;

  return (
    <>
      <AdminHeader title="Treueprogramm" subtitle={`Kennung der Karten: ${program.slug}`} />

      <div className="px-4 sm:px-8 py-4 sm:py-6 flex-1 flex flex-col gap-5 max-w-5xl w-full">
        {access !== "full" && (
          <div data-testid="loyalty-frozen">
          <Note tone="warning">
            Das Zusatzmodul Treueprogramm ist nicht gebucht. Karten und Guthaben bleiben sichtbar, aber es können keine
            Karten ausgegeben, keine {program.mode === "stamp" ? "Stempel" : "Punkte"} gutgeschrieben und keine
            Einstellungen geändert werden.{" "}
            {access === "redeem_only"
              ? "Bereits verdiente Belohnungen können noch eingelöst werden. "
              : "Auch Einlösungen sind nicht mehr möglich. "}
            {can("billing.read") ? (
              <Link href="/admin/billing" className="font-medium text-[var(--color-primary)] underline whitespace-nowrap">
                Zur Abrechnung
              </Link>
            ) : (
              "Bitte wenden Sie sich an die Inhaberin oder den Inhaber."
            )}
          </Note>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <div className="flex-1 min-w-[14rem]">
            <p className="font-display font-semibold" data-testid="loyalty-state">
              Das Treueprogramm ist {program.active ? "eingeschaltet" : "ausgeschaltet"}
            </p>
            <p className="text-sm text-[var(--color-on-surface-variant)]">
              {program.active
                ? program.signupPublic
                  ? "Gäste können sich selbst anmelden, und das Team gibt Karten aus."
                  : "Das Team gibt Karten aus. Die Anmeldung für Gäste ist geschlossen."
                : "Es werden keine Karten ausgegeben und keine Gutschriften eingetragen. Bestehende Karten bleiben gültig."}
            </p>
          </div>
          {canManage &&
            (askOff ? (
              <div className="flex flex-wrap items-center gap-2" role="alertdialog" aria-label="Treueprogramm ausschalten">
                <span className="text-sm">Wirklich ausschalten?</span>
                <Button variant="destructive" onClick={() => setActive(false)} disabled={toggling}>
                  Ja, ausschalten
                </Button>
                <Button variant="ghost" onClick={() => setAskOff(false)}>
                  Abbrechen
                </Button>
              </div>
            ) : (
              <Button
                variant={program.active ? "secondary" : "primary"}
                onClick={() => (program.active ? setAskOff(true) : setActive(true))}
                disabled={toggling}
              >
                {toggling && <Loader2 className="w-4 h-4 animate-spin" />}
                {program.active ? "Ausschalten" : "Einschalten"}
              </Button>
            ))}
        </div>

        <div className="flex sm:-ml-5 border-b border-[var(--color-surface-container)]" role="tablist" aria-label="Treueprogramm">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={activeTab === t.id}
              onClick={() => switchTab(t.id)}
              className={cn(
                "flex-1 sm:flex-none min-h-11 px-1 sm:px-5 text-[13px] sm:text-sm font-medium border-b-2 -mb-px transition-colors",
                activeTab === t.id
                  ? "border-[var(--color-primary)] text-[var(--color-primary)]"
                  : "border-transparent text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        {question && (
          <div
            role="alertdialog"
            aria-label="Ungespeicherte Änderungen"
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-md bg-[var(--color-error-container)] text-[var(--color-on-error-container)]"
          >
            <p className="text-sm font-medium">Die Änderungen am Programm sind noch nicht gespeichert. Verwerfen?</p>
            <div className="flex gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => {
                  guard.stay();
                  setPendingTab(null);
                }}
                className="h-11 px-4 rounded-md text-sm font-medium bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)]"
              >
                Weiter bearbeiten
              </button>
              <button
                type="button"
                onClick={() => {
                  if (pendingTab) {
                    setProgramDirty(false);
                    setActiveTab(pendingTab);
                    setPendingTab(null);
                  } else {
                    guard.leave();
                  }
                }}
                className="h-11 px-4 rounded-md text-sm font-medium underline underline-offset-2"
              >
                Verwerfen
              </button>
            </div>
          </div>
        )}

        <div role="tabpanel">
          {activeTab === "redeem" && (
            <RedeemTab
              key={openCode ?? "till"}
              program={program}
              initialCode={openCode}
              onChanged={loadCounts}
            />
          )}
          {activeTab === "cards" && (
            <CardsTab program={program} counts={counts} onCounts={setCounts} onIssue={() => switchTab("issue")} />
          )}
          {activeTab === "issue" &&
            (!can("loyalty.cards.issue") ? (
              <p className="text-sm text-[var(--color-on-surface-variant)]">
                Zum Ausgeben von Karten fehlt Ihnen die Berechtigung.
              </p>
            ) : !canIssue ? (
              <p className="text-sm text-[var(--color-on-surface-variant)]">
                Neue Karten können erst wieder mit dem Zusatzmodul Treueprogramm ausgegeben werden.
              </p>
            ) : !program.active ? (
              <p className="text-sm text-[var(--color-on-surface-variant)]">
                Das Treueprogramm ist ausgeschaltet. Schalten Sie es ein, um Karten auszugeben.
              </p>
            ) : (
              <IssueTab
                program={program}
                onIssued={loadCounts}
                onOpenCard={(cardNumber) => {
                  setOpenCode(cardNumber);
                  setActiveTab("redeem");
                }}
              />
            ))}
          {activeTab === "program" && (
            <>
              {!can("loyalty.manage") && (
                <div className="mb-4">
                  <Note>Sie können die Einstellungen ansehen. Ändern können sie Inhaber und Leitung.</Note>
                </div>
              )}
              <ProgramTab
                key={program.id}
                program={program}
                cardCount={counts.all}
                cardsWithBalance={counts.withBalance}
                readOnly={!canManage}
                onSaved={setProgram}
                onDirty={setProgramDirty}
              />
            </>
          )}
        </div>
      </div>
    </>
  );
}
