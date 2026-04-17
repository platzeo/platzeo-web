"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Loader2,
  Plus,
  Trash2,
  Eye,
  EyeOff,
  ExternalLink,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  FilePlus,
  Pencil,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { DocIcon, DOC_ICON_NAMES } from "@/components/marketing/doc-icon";

type Article = {
  id: string;
  categoryId: string;
  slug: string;
  title: string;
  summary: string | null;
  sortOrder: number;
  published: boolean;
  updatedAt: string;
};

type Category = {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  icon: string | null;
  sortOrder: number;
  published: boolean;
  articles: Article[];
};

function slugify(s: string) {
  return s
    .toLowerCase()
    .trim()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export default function PlatformDocumentationPage() {
  const [tree, setTree] = useState<Category[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);

  // Category editor state
  const [editingCat, setEditingCat] = useState<Category | null>(null);
  const [newCat, setNewCat] = useState(false);

  async function reload() {
    try {
      const res = await fetch("/api/platform/documentation", {
        credentials: "include",
      });
      if (!res.ok) throw new Error("Laden fehlgeschlagen");
      const data: Category[] = await res.json();
      setTree(data);
      setOpen((prev) => {
        const next = { ...prev };
        for (const c of data) if (next[c.id] === undefined) next[c.id] = true;
        return next;
      });
    } catch (e) {
      setError((e as Error).message);
    }
  }

  useEffect(() => {
    reload();
  }, []);

  async function saveCategory(payload: Partial<Category> & { slug: string; title: string }) {
    setBusy(true);
    setError(null);
    try {
      const isNew = !payload.id;
      const res = await fetch(
        isNew
          ? "/api/platform/documentation/categories"
          : `/api/platform/documentation/categories/${payload.id}`,
        {
          method: isNew ? "POST" : "PUT",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      if (!res.ok) {
        const b = await res.json().catch(() => ({}));
        throw new Error(b.error || "Speichern fehlgeschlagen");
      }
      setEditingCat(null);
      setNewCat(false);
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteCategory(id: string) {
    if (
      !confirm(
        "Kategorie wirklich löschen? Alle zugehörigen Artikel werden ebenfalls entfernt.",
      )
    )
      return;
    setBusy(true);
    try {
      await fetch(`/api/platform/documentation/categories/${id}`, {
        method: "DELETE",
        credentials: "include",
      });
      await reload();
    } finally {
      setBusy(false);
    }
  }

  async function toggleArticlePublished(a: Article) {
    setBusy(true);
    try {
      await fetch(`/api/platform/documentation/articles/${a.id}`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ published: !a.published }),
      });
      await reload();
    } finally {
      setBusy(false);
    }
  }

  async function deleteArticle(id: string) {
    if (!confirm("Artikel wirklich löschen?")) return;
    setBusy(true);
    try {
      await fetch(`/api/platform/documentation/articles/${id}`, {
        method: "DELETE",
        credentials: "include",
      });
      await reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex-1 flex flex-col">
      <header className="pl-14 pr-4 md:px-8 py-4 sm:py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)] flex items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-lg sm:text-xl font-semibold text-[var(--color-on-surface)]">
            Dokumentation
          </h1>
          <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
            Hilfeartikel und Kategorien bearbeiten
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/dokumentation"
            target="_blank"
            className="inline-flex items-center gap-1.5 text-xs text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Öffentliche Ansicht
          </Link>
          <Button size="sm" onClick={() => setNewCat(true)}>
            <FolderPlus className="w-4 h-4" /> Kategorie
          </Button>
        </div>
      </header>

      <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 space-y-4 max-w-4xl w-full">
        {error && (
          <div className="text-xs text-[var(--color-error)] bg-[var(--color-error-container)]/30 rounded-md px-3 py-2">
            {error}
          </div>
        )}

        {newCat && (
          <CategoryForm
            initial={null}
            busy={busy}
            onCancel={() => setNewCat(false)}
            onSave={saveCategory}
          />
        )}

        {tree === null ? (
          <div className="flex items-center gap-2 text-sm text-[var(--color-on-surface-variant)]">
            <Loader2 className="w-4 h-4 animate-spin" />
            Lädt...
          </div>
        ) : tree.length === 0 ? (
          <div className="text-center py-12 text-sm text-[var(--color-on-surface-variant)]">
            Noch keine Kategorien. Legen Sie oben rechts die erste an.
          </div>
        ) : (
          tree.map((cat) => (
            <section
              key={cat.id}
              className="bg-[var(--color-surface-container-lowest)] rounded-lg overflow-hidden"
              style={{ boxShadow: "var(--shadow-ambient)" }}
            >
              <div className="px-4 sm:px-6 py-3 border-b border-[var(--color-surface-container)] flex items-center gap-3">
                <button
                  onClick={() => setOpen((o) => ({ ...o, [cat.id]: !o[cat.id] }))}
                  className="text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]"
                  aria-label={open[cat.id] ? "Einklappen" : "Ausklappen"}
                >
                  {open[cat.id] ? (
                    <ChevronDown className="w-4 h-4" />
                  ) : (
                    <ChevronRight className="w-4 h-4" />
                  )}
                </button>
                <DocIcon
                  name={cat.icon}
                  className="w-4 h-4 text-[var(--color-primary)]"
                />
                <div className="flex-1 min-w-0">
                  <h2 className="font-display text-sm font-semibold text-[var(--color-on-surface)] truncate">
                    {cat.title}
                    {!cat.published && (
                      <span className="ml-2 text-[10px] font-normal uppercase tracking-wider text-[var(--color-on-surface-variant)]">
                        Entwurf
                      </span>
                    )}
                  </h2>
                  <p className="text-xs text-[var(--color-on-surface-variant)] truncate">
                    /{cat.slug} · {cat.articles.length} Artikel
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <Link
                    href={`/platform/documentation/new?categoryId=${cat.id}`}
                    className="h-8 px-3 inline-flex items-center gap-1.5 text-xs rounded-md text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)] hover:text-[var(--color-on-surface)]"
                  >
                    <FilePlus className="w-3.5 h-3.5" /> Artikel
                  </Link>
                  <button
                    onClick={() => setEditingCat(cat)}
                    className="h-8 w-8 inline-flex items-center justify-center rounded-md text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)] hover:text-[var(--color-on-surface)]"
                    title="Kategorie bearbeiten"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => deleteCategory(cat.id)}
                    className="h-8 w-8 inline-flex items-center justify-center rounded-md text-[var(--color-on-surface-variant)] hover:bg-[var(--color-error-container)]/30 hover:text-[var(--color-error)]"
                    title="Kategorie löschen"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {editingCat?.id === cat.id && (
                <div className="px-4 sm:px-6 py-4 border-b border-[var(--color-surface-container)] bg-[var(--color-surface-container-low)]/40">
                  <CategoryForm
                    initial={editingCat}
                    busy={busy}
                    onCancel={() => setEditingCat(null)}
                    onSave={saveCategory}
                  />
                </div>
              )}

              {open[cat.id] && (
                <ul className="divide-y divide-[var(--color-surface-container)]">
                  {cat.articles.length === 0 ? (
                    <li className="px-4 sm:px-6 py-6 text-xs text-[var(--color-on-surface-variant)] text-center">
                      Noch keine Artikel in dieser Kategorie.
                    </li>
                  ) : (
                    cat.articles.map((a) => (
                      <li
                        key={a.id}
                        className="px-4 sm:px-6 py-3 flex items-center gap-3 hover:bg-[var(--color-surface-container-low)]/40"
                      >
                        <div className="flex-1 min-w-0">
                          <Link
                            href={`/platform/documentation/${a.id}`}
                            className="text-sm text-[var(--color-on-surface)] hover:text-[var(--color-primary)] truncate block"
                          >
                            {a.title}
                            {!a.published && (
                              <span className="ml-2 text-[10px] font-normal uppercase tracking-wider text-[var(--color-on-surface-variant)]">
                                Entwurf
                              </span>
                            )}
                          </Link>
                          <p className="text-xs text-[var(--color-on-surface-variant)] truncate">
                            /dokumentation/{a.slug}
                          </p>
                        </div>
                        <button
                          onClick={() => toggleArticlePublished(a)}
                          className="h-8 w-8 inline-flex items-center justify-center rounded-md text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)] hover:text-[var(--color-on-surface)]"
                          title={a.published ? "Auf Entwurf setzen" : "Veröffentlichen"}
                        >
                          {a.published ? (
                            <Eye className="w-3.5 h-3.5" />
                          ) : (
                            <EyeOff className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <Link
                          href={`/platform/documentation/${a.id}`}
                          className="h-8 w-8 inline-flex items-center justify-center rounded-md text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)] hover:text-[var(--color-on-surface)]"
                          title="Artikel bearbeiten"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </Link>
                        <button
                          onClick={() => deleteArticle(a.id)}
                          className="h-8 w-8 inline-flex items-center justify-center rounded-md text-[var(--color-on-surface-variant)] hover:bg-[var(--color-error-container)]/30 hover:text-[var(--color-error)]"
                          title="Artikel löschen"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </li>
                    ))
                  )}
                </ul>
              )}
            </section>
          ))
        )}
      </main>
    </div>
  );
}

// ── Inline category form (create + edit) ──────────────────────────────

function CategoryForm({
  initial,
  busy,
  onCancel,
  onSave,
}: {
  initial: Category | null;
  busy: boolean;
  onCancel: () => void;
  onSave: (p: {
    id?: string;
    slug: string;
    title: string;
    description: string;
    icon: string;
    sortOrder: number;
    published: boolean;
  }) => void;
}) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [slug, setSlug] = useState(initial?.slug ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [icon, setIcon] = useState(initial?.icon ?? "BookOpen");
  const [sortOrder, setSortOrder] = useState(initial?.sortOrder ?? 0);
  const [published, setPublished] = useState(initial?.published ?? true);

  useEffect(() => {
    if (!initial && title && !slug) setSlug(slugify(title));
  }, [title, slug, initial]);

  return (
    <div
      className={
        initial
          ? "space-y-4"
          : "bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-6 space-y-4"
      }
      style={initial ? undefined : { boxShadow: "var(--shadow-ambient)" }}
    >
      <h3 className="font-display text-sm font-semibold text-[var(--color-on-surface)]">
        {initial ? "Kategorie bearbeiten" : "Neue Kategorie"}
      </h3>
      <div className="grid md:grid-cols-2 gap-4">
        <Input
          label="Titel"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <Input
          label="Slug"
          value={slug}
          onChange={(e) => setSlug(slugify(e.target.value))}
        />
      </div>
      <Input
        label="Beschreibung"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
      <div className="grid md:grid-cols-3 gap-4 items-end">
        <Select
          label="Icon"
          value={icon}
          onChange={(e) => setIcon(e.target.value)}
          options={DOC_ICON_NAMES.map((n) => ({ value: n, label: n }))}
        />
        <Input
          label="Sortierung"
          type="number"
          value={sortOrder}
          onChange={(e) => setSortOrder(Number(e.target.value) || 0)}
        />
        <label className="flex items-center gap-2 text-sm text-[var(--color-on-surface)] pb-2">
          <input
            type="checkbox"
            checked={published}
            onChange={(e) => setPublished(e.target.checked)}
          />
          Veröffentlicht
        </label>
      </div>
      <div className="flex items-center justify-end gap-2 pt-2">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
          Abbrechen
        </Button>
        <Button
          size="sm"
          disabled={busy || !title || !slug}
          onClick={() =>
            onSave({
              id: initial?.id,
              slug,
              title,
              description,
              icon,
              sortOrder,
              published,
            })
          }
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Speichern"}
        </Button>
      </div>
    </div>
  );
}
