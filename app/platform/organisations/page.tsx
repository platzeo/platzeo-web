"use client";

import { useCallback, useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";
import { Loader2, Plus, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { useAccess } from "@/components/access-provider";
import { FOUNDING_PARTNER_DISCOUNT, PLAN_LIST, planName } from "@/lib/billing/plans";
import { matchesSearch } from "@/lib/search";
import { fmtDate, platformRequest, plural, restaurantStatusText } from "@/components/platform/format";
import { Cell, Row, Rows } from "@/components/platform/rows";

type Organisation = {
  id: string;
  name: string;
  plan: string;
  billingEmail: string;
  createdAt: string;
  restaurantCount: number;
  archivedCount: number;
  ownerCount: number;
  countedThisMonth: number;
  periodLabel: string;
  hasLiveSubscription: boolean;
  /** 30 % off the plan for as long as the subscription runs (S3PR-03). */
  foundingPartner: boolean;
};

type Restaurant = { id: string; name: string; city: string | null; status: string; orgId: string | null };
type User = { id: string; firstName: string; lastName: string; email: string; role: string; orgId: string | null };
type Member = {
  userId: string;
  firstName: string;
  lastName: string;
  email: string;
  role: string;
  accountLevel: string;
};

const PLANS = PLAN_LIST.map((p) => ({ value: p.id, label: p.name }));

const linkClass =
  "text-[var(--color-primary)] underline decoration-[var(--color-outline-variant)] underline-offset-2 hover:decoration-[var(--color-primary)]";

const personLabel = (p: { firstName: string; lastName: string; email: string }) =>
  `${p.firstName} ${p.lastName}`.trim() || p.email;

function message(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export default function OrganisationsPage() {
  const ids = useId();
  const { canAccount } = useAccess();
  const mayManage = canAccount("platform.organisations.manage");
  const mayManageUsers = canAccount("platform.users.manage");
  const mayMove = canAccount("platform.restaurants.manage");
  const mayManageBilling = canAccount("platform.billing.manage");

  const [orgs, setOrgs] = useState<Organisation[] | null>(null);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  // Create
  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState({ name: "", billingEmail: "", plan: "starter" });
  const [createErrors, setCreateErrors] = useState<Record<string, string>>({});
  const [createError, setCreateError] = useState<string | null>(null);
  const [createBusy, setCreateBusy] = useState(false);

  // Detail
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ name: "", billingEmail: "", plan: "starter" });
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailNotice, setDetailNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<Member[]>([]);
  const [ownerChoice, setOwnerChoice] = useState("");
  const [orphanChoice, setOrphanChoice] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteName, setDeleteName] = useState("");
  const [confirmFounding, setConfirmFounding] = useState(false);

  const load = useCallback(async () => {
    try {
      // The side lists are extras; without them the page still works.
      const [o, r, u] = await Promise.all([
        platformRequest<Organisation[]>("/api/platform/organisations"),
        platformRequest<Restaurant[]>("/api/platform/restaurants").catch(() => [] as Restaurant[]),
        platformRequest<User[]>("/api/platform/users").catch(() => [] as User[]),
      ]);
      setOrgs(o ?? []);
      setRestaurants(r ?? []);
      setUsers(u ?? []);
      setLoadError(null);
    } catch (err) {
      setLoadError(message(err, "Die Organisationen konnten nicht geladen werden."));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = orgs?.find((o) => o.id === selectedId) ?? null;
  const restaurantsOf = (orgId: string) => restaurants.filter((r) => r.orgId === orgId);
  const ownersOf = (orgId: string) => users.filter((u) => u.orgId === orgId && u.role === "org_owner");
  const orphans = restaurants.filter((r) => !r.orgId);

  const shown = useMemo(() => {
    if (!orgs) return [];
    return orgs.filter((o) => matchesSearch(search, [o.name, o.billingEmail, planName(o.plan)]));
  }, [orgs, search]);

  // People who could own the selected organisation: members of its
  // restaurants, owners first. Platform accounts keep their role.
  const loadCandidates = useCallback(
    async (orgId: string) => {
      setCandidates([]);
      try {
        const lists = await Promise.all(
          restaurants
            .filter((r) => r.orgId === orgId)
            .map((r) => platformRequest<Member[]>(`/api/platform/restaurants/${r.id}/users`)),
        );
        const byId = new Map<string, Member>();
        for (const member of lists.flat()) {
          if (member.accountLevel === "platform_admin" || member.accountLevel === "platform_support") continue;
          const known = byId.get(member.userId);
          if (!known || (member.role === "restaurant_owner" && known.role !== "restaurant_owner")) {
            byId.set(member.userId, member);
          }
        }
        setCandidates(
          [...byId.values()].sort(
            (a, b) =>
              Number(b.role === "restaurant_owner") - Number(a.role === "restaurant_owner") ||
              `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, "de"),
          ),
        );
      } catch {
        // Without the list nobody can be picked; the dialog says how to invite.
      }
    },
    [restaurants],
  );

  function open(org: Organisation) {
    setSelectedId(org.id);
    setEditForm({ name: org.name, billingEmail: org.billingEmail, plan: org.plan });
    setEditErrors({});
    setDetailError(null);
    setDetailNotice(null);
    setOwnerChoice("");
    setOrphanChoice("");
    setConfirmDelete(false);
    setDeleteName("");
    setConfirmFounding(false);
    void loadCandidates(org.id);
  }

  function close() {
    if (busy) return;
    setSelectedId(null);
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setCreateBusy(true);
    setCreateError(null);
    setCreateErrors({});
    try {
      const res = await fetch("/api/platform/organisations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(createForm),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setCreateErrors((body?.errors as Record<string, string>) ?? {});
        setCreateError(body?.error ?? "Die Organisation konnte nicht angelegt werden.");
        return;
      }
      setShowCreate(false);
      setCreateForm({ name: "", billingEmail: "", plan: "starter" });
      setNotice(`${body.name} ist angelegt. Die Testphase läuft 14 Tage.`);
      await load();
    } catch {
      setCreateError("Der Server ist nicht erreichbar. Bitte versuchen Sie es erneut.");
    } finally {
      setCreateBusy(false);
    }
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setBusy("edit");
    setDetailError(null);
    setDetailNotice(null);
    setEditErrors({});
    try {
      const res = await fetch(`/api/platform/organisations/${selected.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editForm.name,
          billingEmail: editForm.billingEmail,
          // With a running subscription the plan follows Stripe.
          ...(selected.hasLiveSubscription ? {} : { plan: editForm.plan }),
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setEditErrors((body?.errors as Record<string, string>) ?? {});
        setDetailError(body?.error ?? "Die Änderungen konnten nicht gespeichert werden.");
        return;
      }
      await load();
      setDetailNotice("Änderungen gespeichert.");
    } catch {
      setDetailError("Der Server ist nicht erreichbar. Bitte versuchen Sie es erneut.");
    } finally {
      setBusy(null);
    }
  }

  async function act(key: string, run: () => Promise<string | null>) {
    setBusy(key);
    setDetailError(null);
    setDetailNotice(null);
    try {
      const done = await run();
      await load();
      if (done) setDetailNotice(done);
    } catch (err) {
      setDetailError(message(err, "Das hat nicht geklappt. Bitte versuchen Sie es erneut."));
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!selected) return;
    setBusy("delete");
    setDetailError(null);
    try {
      // The typed name goes along: the server checks it again (S3PR-06).
      await platformRequest(`/api/platform/organisations/${selected.id}`, {
        method: "DELETE",
        json: { confirmName: deleteName },
      });
      const name = selected.name;
      setSelectedId(null);
      setNotice(`${name} ist mit allen Restaurants und Daten gelöscht.`);
      await load();
    } catch (err) {
      setDetailError(message(err, "Die Organisation konnte nicht gelöscht werden."));
    } finally {
      setBusy(null);
    }
  }

  if (!orgs) {
    return (
      <div className="flex-1 flex items-center justify-center px-4">
        {loadError ? (
          <p role="alert" className="text-sm text-[var(--color-error)]">{loadError}</p>
        ) : (
          <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
        )}
      </div>
    );
  }

  const selectedRestaurants = selected ? restaurantsOf(selected.id) : [];
  const selectedOwners = selected ? ownersOf(selected.id) : [];
  const freeCandidates = candidates.filter((c) => !selectedOwners.some((u) => u.id === c.userId));
  const chosenOwner = freeCandidates.find((c) => c.userId === ownerChoice) ?? null;
  // Deleting takes the restaurants and all their data along (S3PR-06); a
  // running subscription has to end first.
  const deletable = !!selected && !selected.hasLiveSubscription;
  const nameTyped = !!selected && deleteName.trim() !== "" && deleteName.trim() === selected.name.trim();

  return (
    <div className="flex-1 flex flex-col min-w-0">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 md:px-8 py-4 sm:py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <div className="min-w-0">
          <h1 className="font-display text-lg sm:text-xl font-semibold text-[var(--color-on-surface)]">Organisationen</h1>
          <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
            {plural(orgs.length, "Organisation", "Organisationen")}
          </p>
        </div>
        {mayManage && (
          <Button
            size="sm"
            variant="primary"
            className="max-sm:h-11"
            onClick={() => {
              setCreateError(null);
              setCreateErrors({});
              setShowCreate(true);
            }}
          >
            <Plus className="w-3.5 h-3.5" />
            Organisation erstellen
          </Button>
        )}
      </header>

      <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 min-w-0">
        <div className="max-w-[1240px] space-y-6">
          {notice && (
            <p role="status" className="flex items-start justify-between gap-3 text-sm text-[var(--color-primary)]">
              <span className="min-w-0 break-words">{notice}</span>
              <button type="button" aria-label="Meldung schließen" onClick={() => setNotice(null)} className="flex-shrink-0 inline-flex items-center justify-center pointer-coarse:-my-3 pointer-coarse:h-11 pointer-coarse:w-11 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </p>
          )}
          {loadError && (
            <p role="alert" className="text-sm text-[var(--color-error)]">{loadError}</p>
          )}

          <div className="relative w-full sm:w-72">
            <label htmlFor={`${ids}-search`} className="sr-only">
              Organisationen suchen
            </label>
            <Search className="pointer-events-none absolute left-0 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--color-outline)]" aria-hidden />
            <input
              id={`${ids}-search`}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Name, Rechnungs-E-Mail, Tarif"
              autoComplete="off"
              className="input-underline w-full min-h-11 sm:pointer-fine:min-h-0 py-2 pl-6 text-sm pointer-coarse:text-base text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent"
            />
          </div>

          {orgs.length === 0 ? (
            <p className="text-sm text-[var(--color-on-surface-variant)] max-w-[60ch]">
              Noch keine Organisation. Sobald sich ein Restaurant registriert oder Sie eine anlegen, steht sie hier.
            </p>
          ) : shown.length === 0 ? (
            <p role="status" className="text-sm text-[var(--color-on-surface-variant)]">
              Keine Organisation passt zu „{search.trim()}“.
            </p>
          ) : (
            <Rows
              wide="xl"
              label="Organisationen"
              columns="minmax(0,1.6fr) 5rem minmax(0,1.3fr) minmax(0,1fr) 6.5rem 5rem"
              head={["Organisation", "Tarif", "Restaurants", `Online-Reservierungen im ${orgs[0]?.periodLabel ?? "Monat"}`, "Angelegt am", ""]}
            >
              {shown.map((org) => {
                const own = restaurantsOf(org.id).filter((r) => r.status !== "archived");
                return (
                  <Row key={org.id}>
                    <Cell className="break-words">
                      <span className="font-medium">{org.name}</span>
                      <span className="block text-xs text-[var(--color-on-surface-variant)] break-all">{org.billingEmail}</span>
                      {org.restaurantCount > 0 && org.ownerCount === 0 && (
                        <span className="block text-xs text-[var(--color-status-pending)]" data-testid="org-no-owner">
                          Kein Organisationsinhaber
                        </span>
                      )}
                    </Cell>
                    <Cell label="Tarif">{planName(org.plan)}</Cell>
                    <Cell label="Restaurants" className="break-words">
                      {org.restaurantCount === 0
                        ? "keines"
                        : own.length > 0
                          ? own.map((r) => r.name).join(", ")
                          : org.restaurantCount}
                      {org.archivedCount > 0 && (
                        <span className="block text-xs text-[var(--color-on-surface-variant)]">
                          dazu {org.archivedCount} archiviert
                        </span>
                      )}
                    </Cell>
                    <Cell label={`Online-Reservierungen im ${org.periodLabel}`} className="tabular-nums">
                      {org.countedThisMonth.toLocaleString("de-DE")}
                    </Cell>
                    <Cell label="Angelegt am">{fmtDate(org.createdAt)}</Cell>
                    <Cell>
                      <button
                        type="button"
                        onClick={() => open(org)}
                        aria-label={`${org.name} öffnen`}
                        className="min-h-11 sm:pointer-fine:min-h-0 text-sm text-[var(--color-primary)] hover:underline underline-offset-2 cursor-pointer"
                      >
                        Öffnen
                      </button>
                    </Cell>
                  </Row>
                );
              })}
            </Rows>
          )}
        </div>
      </main>

      {/* ── Create ── */}
      <Modal
        open={showCreate}
        onClose={() => !createBusy && setShowCreate(false)}
        title="Organisation erstellen"
        dirty={!!(createForm.name || createForm.billingEmail)}
        error={createError}
      >
        <form onSubmit={create} className="space-y-5" noValidate>
          <Input
            label="Name"
            value={createForm.name}
            onChange={(e) => setCreateForm((f) => ({ ...f, name: e.target.value }))}
            placeholder="z. B. Gastro GmbH"
            error={createErrors.name}
          />
          <Input
            label="Rechnungs-E-Mail"
            type="email"
            value={createForm.billingEmail}
            onChange={(e) => setCreateForm((f) => ({ ...f, billingEmail: e.target.value }))}
            placeholder="rechnung@beispiel.de"
            error={createErrors.billingEmail}
          />
          <Select
            label="Tarif"
            value={createForm.plan}
            onChange={(e) => setCreateForm((f) => ({ ...f, plan: e.target.value }))}
            options={PLANS}
            error={createErrors.plan}
          />
          <p className="text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
            Die Organisation beginnt mit einer Testphase von 14 Tagen. Der Tarif ist vorgemerkt und wird erst
            berechnet, wenn die Inhaberin oder der Inhaber ihn in der Abrechnung bucht.
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setShowCreate(false)} disabled={createBusy} className="max-sm:h-11">
              Abbrechen
            </Button>
            <Button type="submit" size="sm" disabled={createBusy || !createForm.name.trim() || !createForm.billingEmail.trim()} className="max-sm:h-11">
              {createBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Erstellen
            </Button>
          </div>
        </form>
      </Modal>

      {/* ── Detail ── */}
      <Modal
        open={!!selected}
        onClose={close}
        title={selected?.name ?? "Organisation"}
        className="max-w-2xl"
        error={detailError}
      >
        {selected && (
          <div className="space-y-7 text-sm">
            {detailNotice && (
              <p role="status" className="text-[var(--color-primary)]">
                {detailNotice}
              </p>
            )}

            <form onSubmit={saveEdit} className="space-y-5" noValidate>
              <Input
                label="Name"
                value={editForm.name}
                onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                disabled={!mayManage}
                error={editErrors.name}
              />
              <Input
                label="Rechnungs-E-Mail"
                type="email"
                value={editForm.billingEmail}
                onChange={(e) => setEditForm((f) => ({ ...f, billingEmail: e.target.value }))}
                disabled={!mayManage}
                error={editErrors.billingEmail}
              />
              {selected.hasLiveSubscription ? (
                <p className="leading-relaxed text-[var(--color-on-surface-variant)]" data-testid="org-plan-follows-subscription">
                  <span className="text-[var(--color-on-surface)]">Tarif: {planName(selected.plan)}.</span> Diese
                  Organisation hat ein laufendes Abonnement. Der Tarif folgt dem Abonnement; gewechselt wird er
                  von der Inhaberin oder dem Inhaber auf der Abrechnungsseite.
                </p>
              ) : (
                <div>
                  <Select
                    label="Tarif"
                    value={editForm.plan}
                    onChange={(e) => setEditForm((f) => ({ ...f, plan: e.target.value }))}
                    options={PLANS}
                    disabled={!mayManage}
                    error={editErrors.plan}
                  />
                  <p className="mt-1.5 text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
                    Ohne Abonnement ist der Tarif nur vorgemerkt. Er bestimmt, wie viele Restaurants die
                    Organisation haben kann; ein kleinerer Tarif nimmt überzählige Restaurants sofort offline.
                  </p>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-[var(--color-on-surface-variant)]">
                  Angelegt am {fmtDate(selected.createdAt)} ·{" "}
                  <Link href={`/platform/billing?org=${selected.id}`} className={linkClass}>
                    Abrechnung öffnen
                  </Link>
                </p>
                {mayManage && (
                  <Button type="submit" size="sm" disabled={busy !== null} className="max-sm:h-11">
                    {busy === "edit" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Speichern
                  </Button>
                )}
              </div>
            </form>

            {/* Who owns the organisation */}
            <section data-testid="org-owner-section" aria-labelledby={`${ids}-owners`} className="space-y-2">
              <h3 id={`${ids}-owners`} className="font-medium text-[var(--color-on-surface)]">
                Organisationsinhaber
              </h3>
              {selectedOwners.length > 0 ? (
                <ul className="space-y-1">
                  {selectedOwners.map((u) => (
                    <li key={u.id} className="text-[var(--color-on-surface)] break-words">
                      {personLabel(u)}
                      <span className="text-[var(--color-on-surface-variant)]"> · {u.email}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="leading-relaxed text-[var(--color-on-surface-variant)]">
                  Kein Organisationsinhaber. Solange das so ist, kann niemand aus der Organisation ein
                  weiteres Restaurant anlegen oder die Übersicht der Organisation öffnen.
                </p>
              )}
              {mayManageUsers &&
                (freeCandidates.length > 0 ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-end gap-3">
                      <div className="min-w-0 flex-1">
                        <Select
                          id="org-owner-assign"
                          label="Inhaber eintragen"
                          value={ownerChoice}
                          disabled={busy !== null}
                          onChange={(e) => setOwnerChoice(e.target.value)}
                          options={[
                            { value: "", label: "Person auswählen …" },
                            ...freeCandidates.map((c) => ({
                              value: c.userId,
                              label: `${personLabel(c)} (${c.email}${c.role === "restaurant_owner" ? ", Inhaber eines Restaurants" : ""})`,
                            })),
                          ]}
                        />
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="max-sm:h-11"
                        disabled={!chosenOwner || busy !== null}
                        onClick={() =>
                          chosenOwner &&
                          void act("owner", async () => {
                            await platformRequest(`/api/platform/users/${chosenOwner.userId}`, {
                              method: "PUT",
                              json: { accountRole: "org_owner", orgId: selected.id },
                            });
                            setOwnerChoice("");
                            return `${personLabel(chosenOwner)} ist jetzt Organisationsinhaber.`;
                          })
                        }
                      >
                        {busy === "owner" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        Als Inhaber eintragen
                      </Button>
                    </div>
                    <p className="text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
                      {chosenOwner
                        ? `${personLabel(chosenOwner)} erhält damit Inhaberrechte in allen Restaurants dieser Organisation, kann Restaurants hinzufügen und archivieren und verwaltet Abonnement und Nutzer.`
                        : "Zur Auswahl stehen die Teammitglieder der Restaurants dieser Organisation. Eingetragen wird erst mit dem Knopf."}
                    </p>
                  </div>
                ) : (
                  selectedOwners.length === 0 && (
                    <p className="text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
                      In den Restaurants dieser Organisation gibt es noch kein Teammitglied, das Inhaber
                      werden könnte. Laden Sie unter „Nutzer“ jemanden mit der Rolle Organisationsinhaber ein.
                    </p>
                  )
                ))}
            </section>

            {/* Founding partner (S3PR-03) */}
            <section data-testid="org-founding-partner" aria-labelledby={`${ids}-founding`} className="space-y-2">
              <h3 id={`${ids}-founding`} className="font-medium text-[var(--color-on-surface)]">
                Gründungspartner
              </h3>
              <p className="leading-relaxed text-[var(--color-on-surface-variant)]">
                {selected.foundingPartner
                  ? `${selected.name} ist Gründungspartner und zahlt ${FOUNDING_PARTNER_DISCOUNT} weniger für den monatlichen Tarif, solange das Abonnement läuft. Treueprogramm und Reservierungspakete kosten den vollen Preis.`
                  : `Gründungspartner zahlen ${FOUNDING_PARTNER_DISCOUNT} weniger für den monatlichen Tarif, solange ihr Abonnement läuft. Treueprogramm und Reservierungspakete sind ausgenommen.`}
              </p>
              {mayManageBilling &&
                (confirmFounding ? (
                  <div className="space-y-3">
                    <p className="leading-relaxed text-[var(--color-on-surface)]" data-testid="org-founding-confirm">
                      {selected.foundingPartner
                        ? selected.hasLiveSubscription
                          ? `Der Rabatt wird vom laufenden Abonnement genommen. Ab der nächsten Rechnung zahlt ${selected.name} den vollen Tarifpreis.`
                          : `${selected.name} ist danach kein Gründungspartner mehr. Ein später gebuchter Tarif kostet den vollen Preis.`
                        : selected.hasLiveSubscription
                          ? `${selected.name} wird Gründungspartner. Das laufende Abonnement erhält den Rabatt von ${FOUNDING_PARTNER_DISCOUNT} ab der nächsten Rechnung; bereits bezahlte Zeit wird nicht erstattet.`
                          : `${selected.name} wird Gründungspartner. Der Rabatt von ${FOUNDING_PARTNER_DISCOUNT} gilt, sobald die Organisation einen Tarif bucht.`}{" "}
                      Die Änderung wird im Protokoll vermerkt.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="ghost" onClick={() => setConfirmFounding(false)} disabled={busy !== null} className="max-sm:h-11">
                        Abbrechen
                      </Button>
                      <Button
                        size="sm"
                        variant={selected.foundingPartner ? "destructive" : "primary"}
                        disabled={busy !== null}
                        className="max-sm:h-11"
                        onClick={() =>
                          void act("founding", async () => {
                            const next = !selected.foundingPartner;
                            await platformRequest(`/api/platform/organisations/${selected.id}/billing`, {
                              method: "PATCH",
                              json: { foundingPartner: next },
                            });
                            setConfirmFounding(false);
                            return next
                              ? `${selected.name} ist jetzt Gründungspartner.`
                              : `${selected.name} ist kein Gründungspartner mehr.`;
                          })
                        }
                      >
                        {busy === "founding" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        {selected.foundingPartner ? "Rabatt entfernen" : "Als Gründungspartner eintragen"}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setConfirmFounding(true)}
                    disabled={busy !== null}
                    className="max-sm:h-11"
                  >
                    {selected.foundingPartner ? "Gründungspartner-Rabatt entfernen" : "Als Gründungspartner eintragen"}
                  </Button>
                ))}
            </section>

            {/* Restaurants */}
            <section aria-labelledby={`${ids}-restaurants`} className="space-y-2">
              <h3 id={`${ids}-restaurants`} className="font-medium text-[var(--color-on-surface)]">
                Restaurants{" "}
                <span className="font-normal text-[var(--color-on-surface-variant)]">{selectedRestaurants.length}</span>
              </h3>
              {selectedRestaurants.length === 0 ? (
                <p className="text-[var(--color-on-surface-variant)]">Kein Restaurant.</p>
              ) : (
                <ul className="space-y-1">
                  {selectedRestaurants.map((r) => (
                    <li key={r.id} className="break-words">
                      <Link href={`/platform/restaurants/${r.id}`} className={linkClass}>
                        {r.name}
                      </Link>
                      <span className="text-[var(--color-on-surface-variant)]">
                        {r.city ? ` · ${r.city}` : ""}
                        {r.status !== "active" ? ` · ${restaurantStatusText(r.status)}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {selectedRestaurants.length > 0 && (
                <p className="text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
                  Jedes Restaurant gehört zu einer Organisation. In eine andere wechselt es auf seiner Seite
                  unter „Einstellungen“.
                </p>
              )}
              {mayMove && orphans.length > 0 && (
                <div className="flex flex-wrap items-end gap-3 pt-1">
                  <div className="min-w-0 flex-1">
                    <Select
                      label="Restaurant ohne Organisation zuordnen"
                      value={orphanChoice}
                      disabled={busy !== null}
                      onChange={(e) => setOrphanChoice(e.target.value)}
                      options={[
                        { value: "", label: "Restaurant auswählen …" },
                        ...orphans.map((r) => ({ value: r.id, label: `${r.name}${r.city ? ` (${r.city})` : ""}` })),
                      ]}
                    />
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="max-sm:h-11"
                    disabled={!orphanChoice || busy !== null}
                    onClick={() =>
                      void act("orphan", async () => {
                        const name = orphans.find((r) => r.id === orphanChoice)?.name ?? "Das Restaurant";
                        await platformRequest(`/api/platform/restaurants/${orphanChoice}`, {
                          method: "PUT",
                          json: { orgId: selected.id },
                        });
                        setOrphanChoice("");
                        return `${name} gehört jetzt zu ${selected.name}.`;
                      })
                    }
                  >
                    {busy === "orphan" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Zuordnen
                  </Button>
                </div>
              )}
            </section>

            {/* Delete */}
            {mayManage && (
              <section aria-labelledby={`${ids}-delete`} className="space-y-2 border-t border-[var(--color-surface-container)] pt-5">
                <h3 id={`${ids}-delete`} className="font-medium text-[var(--color-on-surface)]">
                  Organisation löschen
                </h3>
                {!deletable ? (
                  <p className="leading-relaxed text-[var(--color-on-surface-variant)]" data-testid="org-delete-blocked">
                    Das geht erst, wenn das laufende Abonnement beendet ist. Die Inhaberin oder der Inhaber
                    kündigt es unter „Abrechnung“; gelöscht werden kann die Organisation, sobald es abgelaufen ist.
                  </p>
                ) : confirmDelete ? (
                  <div className="space-y-3" data-testid="org-delete-confirm">
                    <p className="leading-relaxed text-[var(--color-on-surface)]">
                      {selectedRestaurants.length > 0
                        ? `${selected.name} wird mit ${plural(selectedRestaurants.length, "Restaurant", "Restaurants")} endgültig gelöscht: Gäste, Reservierungen, Treuekarten, Veranstaltungen, Aktivitäten, Einstellungen, Bilder und das Änderungsprotokoll. `
                        : `${selected.name} wird endgültig gelöscht. `}
                      Ebenso die Abrechnungsdaten und Konten, die zu nichts anderem gehören. Konten mit einem
                      Restaurant in einer anderen Organisation bleiben. Das lässt sich nicht rückgängig machen.
                    </p>
                    <p className="text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
                      Rechnungen bei Stripe bleiben dort erhalten. Wer die Daten behalten möchte, lädt sie vorher in den
                      Einstellungen des Restaurants unter „Datenexport“ herunter.
                    </p>
                    <Input
                      label={`Zur Bestätigung den Namen eingeben: ${selected.name}`}
                      value={deleteName}
                      onChange={(e) => setDeleteName(e.target.value)}
                      autoComplete="off"
                      disabled={busy !== null}
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setConfirmDelete(false);
                          setDeleteName("");
                        }}
                        disabled={busy !== null}
                        className="max-sm:h-11"
                      >
                        Abbrechen
                      </Button>
                      <Button size="sm" variant="destructive" onClick={remove} disabled={busy !== null || !nameTyped} className="max-sm:h-11">
                        {busy === "delete" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        Endgültig löschen
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <p className="leading-relaxed text-[var(--color-on-surface-variant)]">
                      Löscht die Organisation mit allen Restaurants und deren Daten, etwa wenn die Kundin oder der
                      Kunde die Löschung verlangt.
                    </p>
                    <Button size="sm" variant="destructive" onClick={() => setConfirmDelete(true)} disabled={busy !== null} className="max-sm:h-11">
                      Löschen
                    </Button>
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
