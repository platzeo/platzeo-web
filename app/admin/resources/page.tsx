"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Clock, Gamepad2, Loader2, Pencil, Plus, Tag, Trash2 } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useAccess } from "@/components/access-provider";
import { api, ApiError } from "@/lib/api";
import { adminErrorMessage } from "@/lib/admin-errors";
import { priceLabelFor } from "@/lib/resource-pricing";
import { useAdminStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { BookingsTab } from "./_components/bookings-tab";
import { CategoryForm } from "./_components/category-form";
import { ResourceForm } from "./_components/resource-form";
import { ICON_BUTTON, TOUCH, categoryIcon, plural, type Category, type ResourceRow } from "./_lib/shared";

type Tab = "resources" | "categories" | "bookings";

/** The activity that is about to be deleted, with what the server knows about its bookings. */
type ResourceQuestion = { resource: ResourceRow; coming: number };

export default function ResourcesPage() {
  const { can } = useAccess();
  const { showNotice } = useAdminStore();
  const canManage = can("resources.manage");
  const canReadBookings = can("resources.bookings.read");

  const [tab, setTab] = useState<Tab>("resources");
  // A link from the floor plan opens the bookings of one activity.
  const [linkedResourceId, setLinkedResourceId] = useState<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("tab") === "bookings") setTab("bookings");
    else if (params.get("tab") === "categories") setTab("categories");
    setLinkedResourceId(params.get("resourceId"));
  }, []);
  const [categories, setCategories] = useState<Category[]>([]);
  const [resources, setResources] = useState<ResourceRow[]>([]);
  const [openRequests, setOpenRequests] = useState(0);
  // `loading` = first load only (full spinner); `refreshing` = silent
  // background refetch after a mutation (content + scroll stay put).
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const loadedRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const [resEditor, setResEditor] = useState(false);
  const [editingRes, setEditingRes] = useState<ResourceRow | null>(null);
  const [catEditor, setCatEditor] = useState(false);
  const [editingCat, setEditingCat] = useState<Category | null>(null);

  const [resQuestion, setResQuestion] = useState<ResourceQuestion | null>(null);
  const [catQuestion, setCatQuestion] = useState<Category | null>(null);
  const [busy, setBusy] = useState<"delete" | "deactivate" | null>(null);
  const [questionError, setQuestionError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const initial = !loadedRef.current;
    if (initial) setLoading(true);
    else setRefreshing(true);
    try {
      const [cats, res] = await Promise.all([api.admin.listResourceCategories(), api.admin.listResources()]);
      setCategories(cats);
      setResources(res);
      setError(null);
      loadedRef.current = true;
      setLoaded(true);
    } catch (e) {
      setError(adminErrorMessage(e, "Die Aktivitäten konnten nicht geladen werden."));
    } finally {
      if (initial) setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  function openResource(r: ResourceRow | null) {
    setEditingRes(r);
    setResEditor(true);
  }

  function openCategory(c: Category | null) {
    setEditingCat(c);
    setCatEditor(true);
  }

  function askDeleteResource(r: ResourceRow) {
    setQuestionError(null);
    setResQuestion({ resource: r, coming: r.comingBookings ?? 0 });
  }

  async function deleteResource() {
    if (!resQuestion || busy) return;
    setBusy("delete");
    setQuestionError(null);
    try {
      const result = await api.admin.deleteResource(resQuestion.resource.id, resQuestion.coming > 0);
      const cancelled = Number(result.cancelledBookings ?? 0);
      const mailed = Number(result.guestsNotified ?? 0);
      showNotice({
        text:
          cancelled > 0
            ? `Aktivität gelöscht. ${plural(cancelled, "Buchung", "Buchungen")} storniert, ${plural(mailed, "Gast", "Gäste")} per E-Mail informiert.`
            : "Aktivität gelöscht.",
      });
      setResQuestion(null);
      void reload();
    } catch (err) {
      // Somebody booked in the meantime: show the new number and ask again.
      if (err instanceof ApiError && err.code === "RESOURCE_HAS_BOOKINGS") {
        setResQuestion({ resource: resQuestion.resource, coming: Number(err.body.count ?? 1) });
        setQuestionError("Inzwischen gibt es kommende Buchungen für diese Aktivität. Bitte bestätigen Sie erneut.");
      } else {
        setQuestionError(adminErrorMessage(err, "Die Aktivität konnte nicht gelöscht werden."));
      }
    } finally {
      setBusy(null);
    }
  }

  async function deactivateResource() {
    if (!resQuestion || busy) return;
    setBusy("deactivate");
    setQuestionError(null);
    try {
      await api.admin.updateResource(resQuestion.resource.id, { isActive: false });
      showNotice({ text: "Aktivität deaktiviert. Sie ist nicht mehr buchbar, die Buchungen bleiben." });
      setResQuestion(null);
      void reload();
    } catch (err) {
      setQuestionError(adminErrorMessage(err, "Die Aktivität konnte nicht deaktiviert werden."));
    } finally {
      setBusy(null);
    }
  }

  async function deleteCategory() {
    if (!catQuestion || busy) return;
    setBusy("delete");
    setQuestionError(null);
    try {
      await api.admin.deleteResourceCategory(catQuestion.id);
      showNotice({ text: "Kategorie gelöscht." });
      setCatQuestion(null);
      void reload();
    } catch (err) {
      setQuestionError(adminErrorMessage(err, "Die Kategorie konnte nicht gelöscht werden."));
    } finally {
      setBusy(null);
    }
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: "resources", label: "Aktivitäten" },
    { id: "categories", label: "Kategorien" },
    ...(canReadBookings
      ? [{ id: "bookings" as Tab, label: openRequests > 0 ? `Buchungen · ${openRequests} offen` : "Buchungen" }]
      : []),
  ];
  const inCategory = (id: string) => resources.filter((r) => r.categoryId === id).length;
  const catQuestionCount = catQuestion ? inCategory(catQuestion.id) : 0;

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <AdminHeader
        title="Aktivitäten"
        subtitle="Billard, Dart und anderes, das Gäste stundenweise buchen"
        action={
          !canManage ? null : tab === "resources" ? (
            <Button
              size="sm"
              variant="primary"
              className={cn(TOUCH, "pointer-coarse:min-w-11")}
              aria-label="Aktivität anlegen"
              onClick={() => openResource(null)}
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Aktivität</span>
            </Button>
          ) : tab === "categories" ? (
            <Button
              size="sm"
              variant="primary"
              className={cn(TOUCH, "pointer-coarse:min-w-11")}
              aria-label="Kategorie anlegen"
              onClick={() => openCategory(null)}
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Kategorie</span>
            </Button>
          ) : null
        }
      />
      <div className="px-2 sm:px-8 pt-2 border-b border-[var(--color-surface-container)]">
        <div role="tablist" aria-label="Bereiche" className="flex items-center gap-1 overflow-x-auto">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={cn(
                "min-h-11 px-3 sm:px-4 py-2 text-sm font-medium whitespace-nowrap border-b-2 transition-colors",
                tab === t.id
                  ? "border-[var(--color-primary)] text-[var(--color-on-surface)]"
                  : "border-transparent text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]",
              )}
            >
              {t.label}
            </button>
          ))}
          {refreshing && (
            <Loader2
              className="w-3.5 h-3.5 animate-spin ml-2 flex-shrink-0 text-[var(--color-on-surface-variant)]"
              aria-label="Wird aktualisiert"
            />
          )}
        </div>
      </div>
      <main className="flex-1 px-4 sm:px-8 py-6 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center py-16 text-[var(--color-on-surface-variant)]">
            <Loader2 className="w-5 h-5 animate-spin mr-2" />
            Lade …
          </div>
        ) : (
          <>
            {error && (
              <div
                role="alert"
                className="rounded-lg bg-[var(--color-error-container)] text-[var(--color-on-error-container)] p-4 text-sm mb-4 flex flex-wrap items-center justify-between gap-3 max-w-5xl mx-auto"
              >
                <span>{error}</span>
                <Button size="sm" variant="secondary" className={TOUCH} onClick={() => void reload()}>
                  Erneut versuchen
                </Button>
              </div>
            )}
            {!loaded ? null : tab === "resources" ? (
              resources.length === 0 ? (
                <EmptyState
                  icon={<Gamepad2 className="w-7 h-7 text-[var(--color-on-surface-variant)]" />}
                  title="Noch keine Aktivitäten"
                  hint={
                    canManage
                      ? "Legen Sie zum Beispiel einen Billardtisch oder eine Dartscheibe an. Wenn Sie mehrere Arten anbieten, legen Sie vorher Kategorien an."
                      : "Sobald Aktivitäten angelegt sind, stehen sie hier."
                  }
                  action={
                    canManage && (
                      <Button variant="primary" className={TOUCH} onClick={() => openResource(null)}>
                        <Plus className="w-4 h-4" />
                        Aktivität anlegen
                      </Button>
                    )
                  }
                />
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 max-w-5xl mx-auto">
                  {resources.map((r) => {
                    const cat = categories.find((c) => c.id === r.categoryId);
                    const priceLbl = priceLabelFor(r.priceMode, r.priceCents);
                    return (
                      <article
                        key={r.id}
                        className="bg-[var(--color-surface-container-lowest)] rounded-xl p-5 flex flex-col"
                        style={{ boxShadow: "var(--shadow-ambient)" }}
                      >
                        <div className="mb-2 min-w-0">
                          <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] [overflow-wrap:anywhere]">
                            {r.name}
                          </h3>
                          <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
                            {cat ? cat.name : "Ohne Kategorie"} · {r.quantity > 1 ? `${r.quantity}× · ` : ""}
                            höchstens {r.maxPartySize} Personen
                          </p>
                        </div>
                        <p className="text-sm mb-2 flex flex-wrap items-center gap-x-2">
                          <span
                            aria-hidden="true"
                            className="w-2 h-2 rounded-full flex-shrink-0"
                            style={{
                              background: r.isActive ? "var(--color-status-confirmed)" : "var(--color-status-cancelled)",
                            }}
                          />
                          <span className={r.isActive ? "text-[var(--color-on-surface)]" : "text-[var(--color-on-surface-variant)]"}>
                            {!r.isActive
                              ? "Inaktiv, nicht buchbar"
                              : r.isOnlineBookable
                                ? cat && !cat.isActive
                                  ? "Aktiv, aber die Kategorie ist inaktiv: nicht auf der Buchungsseite"
                                  : "Aktiv, online buchbar"
                                : "Aktiv, nur intern buchbar"}
                          </span>
                          {(r.comingBookings ?? 0) > 0 && (
                            <span className="text-[var(--color-on-surface-variant)]">
                              · {plural(r.comingBookings ?? 0, "kommende Buchung", "kommende Buchungen")}
                            </span>
                          )}
                        </p>
                        <p className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-[var(--color-on-surface-variant)] mb-3">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" aria-hidden="true" />
                            {r.minDurationMinutes === r.maxDurationMinutes
                              ? `${r.minDurationMinutes} Min.`
                              : `${r.minDurationMinutes} bis ${r.maxDurationMinutes} Min.`}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>Beginn alle {r.slotIntervalMinutes} Min.</span>
                          {priceLbl && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-medium text-[var(--color-on-surface)]">{priceLbl}</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span>{r.confirmationMode === "request" ? "Auf Anfrage" : "Sofort bestätigt"}</span>
                        </p>
                        {r.description && (
                          <p className="text-sm text-[var(--color-on-surface-variant)] line-clamp-2 mb-3">{r.description}</p>
                        )}
                        {canManage && (
                          <div className="flex gap-1 mt-auto -ml-2">
                            <Button size="sm" variant="ghost" className={TOUCH} onClick={() => openResource(r)}>
                              <Pencil className="w-3.5 h-3.5" />
                              Bearbeiten
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className={ICON_BUTTON}
                              aria-label={`${r.name} löschen`}
                              title="Löschen"
                              onClick={() => askDeleteResource(r)}
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )
            ) : tab === "categories" ? (
              categories.length === 0 ? (
                <EmptyState
                  icon={<Tag className="w-7 h-7 text-[var(--color-on-surface-variant)]" />}
                  title="Noch keine Kategorien"
                  hint="Kategorien fassen Aktivitäten auf der Buchungsseite zusammen, zum Beispiel Billard oder Dart."
                  action={
                    canManage && (
                      <Button variant="primary" className={TOUCH} onClick={() => openCategory(null)}>
                        <Plus className="w-4 h-4" />
                        Kategorie anlegen
                      </Button>
                    )
                  }
                />
              ) : (
                <ul className="space-y-2 max-w-2xl mx-auto">
                  {categories.map((c) => {
                    const Icon = categoryIcon(c.icon);
                    const count = inCategory(c.id);
                    return (
                      <li
                        key={c.id}
                        className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 flex items-center justify-between gap-3"
                        style={{ boxShadow: "var(--shadow-ambient)" }}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <Icon
                            className="w-5 h-5 flex-shrink-0 text-[var(--color-on-surface-variant)]"
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <p className="font-medium text-[var(--color-on-surface)] [overflow-wrap:anywhere]">{c.name}</p>
                            <p className="text-xs text-[var(--color-on-surface-variant)] [overflow-wrap:anywhere]">
                              {plural(count, "Aktivität", "Aktivitäten")}
                              {c.isActive ? "" : " · Inaktiv, nicht auf der Buchungsseite"}
                              {c.description ? ` · ${c.description}` : ""}
                            </p>
                          </div>
                        </div>
                        {canManage && (
                          <div className="flex items-center gap-1 shrink-0">
                            <Button
                              size="sm"
                              variant="ghost"
                              className={ICON_BUTTON}
                              aria-label={`Kategorie ${c.name} bearbeiten`}
                              title="Bearbeiten"
                              onClick={() => openCategory(c)}
                            >
                              <Pencil className="w-4 h-4" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className={ICON_BUTTON}
                              aria-label={`Kategorie ${c.name} löschen`}
                              title="Löschen"
                              onClick={() => {
                                setQuestionError(null);
                                setCatQuestion(c);
                              }}
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )
            ) : null}
            {loaded && canReadBookings && (
              <BookingsTab
                active={tab === "bookings"}
                resources={resources}
                initialResourceId={linkedResourceId}
                onOpenRequests={setOpenRequests}
                onChanged={reload}
              />
            )}
          </>
        )}
      </main>

      <ResourceForm
        open={resEditor}
        resource={editingRes}
        categories={categories}
        onClose={() => setResEditor(false)}
        onSaved={(_saved, created) => {
          setResEditor(false);
          showNotice({ text: created ? "Aktivität angelegt." : "Aktivität gespeichert." });
          void reload();
        }}
      />

      <CategoryForm
        open={catEditor}
        category={editingCat}
        activityCount={editingCat ? inCategory(editingCat.id) : 0}
        onClose={() => setCatEditor(false)}
        onSaved={(created) => {
          setCatEditor(false);
          showNotice({ text: created ? "Kategorie angelegt." : "Kategorie gespeichert." });
          void reload();
        }}
      />

      {/* Deleting an activity: what goes with it, and the gentler way */}
      <Modal
        open={!!resQuestion}
        onClose={() => {
          if (!busy) setResQuestion(null);
        }}
        title="Aktivität löschen?"
        footer={
          resQuestion && (
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" className={TOUCH} disabled={!!busy} onClick={() => setResQuestion(null)}>
                Abbrechen
              </Button>
              {resQuestion.resource.isActive && (
                <Button variant="secondary" className={TOUCH} disabled={!!busy} onClick={() => void deactivateResource()}>
                  {busy === "deactivate" && <Loader2 className="w-4 h-4 animate-spin" />}
                  Deaktivieren
                </Button>
              )}
              <Button variant="destructive" className={TOUCH} disabled={!!busy} onClick={() => void deleteResource()}>
                {busy === "delete" && <Loader2 className="w-4 h-4 animate-spin" />}
                {resQuestion.coming > 0 ? "Löschen und Gäste informieren" : "Löschen"}
              </Button>
            </div>
          )
        }
      >
        {resQuestion && (
          <div className="space-y-3 text-sm text-[var(--color-on-surface)] [overflow-wrap:anywhere]">
            <p>
              <strong>{resQuestion.resource.name}</strong> wird mit allen Buchungen gelöscht, auch den vergangenen. Das
              lässt sich nicht rückgängig machen.
            </p>
            {resQuestion.coming > 0 && (
              <p>
                Es gibt noch{" "}
                <strong>{plural(resQuestion.coming, "kommende Buchung", "kommende Buchungen")}</strong>.{" "}
                {resQuestion.coming === 1 ? "Sie wird" : "Sie werden"} storniert. Jeder Gast mit E-Mail-Adresse erhält die
                Nachricht „Ihre Buchung wurde storniert“.
              </p>
            )}
            {resQuestion.resource.isActive && (
              <p className="text-[var(--color-on-surface-variant)]">
                Mit „Deaktivieren“ ist die Aktivität nicht mehr buchbar, und die bestehenden Buchungen bleiben.
              </p>
            )}
            {questionError && (
              <p role="alert" className="text-[var(--color-error)]">
                {questionError}
              </p>
            )}
          </div>
        )}
      </Modal>

      {/* Deleting a category: its activities stay */}
      <Modal
        open={!!catQuestion}
        onClose={() => {
          if (!busy) setCatQuestion(null);
        }}
        title="Kategorie löschen?"
        footer={
          catQuestion && (
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" className={TOUCH} disabled={!!busy} onClick={() => setCatQuestion(null)}>
                Abbrechen
              </Button>
              <Button variant="destructive" className={TOUCH} disabled={!!busy} onClick={() => void deleteCategory()}>
                {busy === "delete" && <Loader2 className="w-4 h-4 animate-spin" />}
                Löschen
              </Button>
            </div>
          )
        }
      >
        {catQuestion && (
          <div className="space-y-3 text-sm text-[var(--color-on-surface)] [overflow-wrap:anywhere]">
            <p>
              <strong>{catQuestion.name}</strong> wird gelöscht.
            </p>
            <p>
              {catQuestionCount === 0
                ? "Die Kategorie enthält keine Aktivitäten."
                : `${catQuestionCount === 1 ? "Die Aktivität dieser Kategorie bleibt" : `Die ${catQuestionCount} Aktivitäten dieser Kategorie bleiben`} mit allen Buchungen erhalten. ${catQuestionCount === 1 ? "Sie steht" : "Sie stehen"} danach ohne Kategorie auf der Buchungsseite.`}
            </p>
            {questionError && (
              <p role="alert" className="text-[var(--color-error)]">
                {questionError}
              </p>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

function EmptyState({
  icon,
  title,
  hint,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  hint: string;
  action?: React.ReactNode;
}) {
  return (
    <div
      className="rounded-xl bg-[var(--color-surface-container-lowest)] p-8 sm:p-12 text-center max-w-xl mx-auto"
      style={{ boxShadow: "var(--shadow-ambient)" }}
    >
      <div className="w-14 h-14 rounded-full bg-[var(--color-surface-container-high)] flex items-center justify-center mx-auto mb-4">
        {icon}
      </div>
      <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)] mb-2">{title}</h2>
      <p className="text-sm text-[var(--color-on-surface-variant)] mb-6">{hint}</p>
      {action}
    </div>
  );
}
