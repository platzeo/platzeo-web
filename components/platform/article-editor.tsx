"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Loader2, ExternalLink, Eye, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { useUnsavedChanges } from "@/lib/use-unsaved-changes";
import { DocContent } from "@/components/marketing/doc-content";

type Category = { id: string; title: string; slug: string };

type ArticleFields = {
  categoryId: string;
  slug: string;
  title: string;
  summary: string;
  body: string;
  sortOrder: number;
  published: boolean;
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

const MARKDOWN_HINT = `# Überschrift 1
## Überschrift 2
### Überschrift 3

**fett** und *kursiv* und \`inline code\`

- Aufzählung
- Punkt 2

1. Nummeriert
2. Punkt 2

> Hinweis

[Linktext](https://platzeo.de)

\`\`\`
Codeblock
\`\`\``;

export function ArticleEditor({
  articleId,
  initialCategoryId,
}: {
  articleId: string | null;
  initialCategoryId: string | null;
}) {
  const router = useRouter();
  const isNew = !articleId;

  const [cats, setCats] = useState<Category[]>([]);
  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<ArticleFields>({
    categoryId: initialCategoryId ?? "",
    slug: "",
    title: "",
    summary: "",
    body: "",
    sortOrder: 0,
    // A new article starts as a draft: the first save must not put a
    // half-written text on the public help site.
    published: false,
  });
  const [showPreview, setShowPreview] = useState(false);
  const [showHint, setShowHint] = useState(false);
  // Typed and not saved yet: leaving asks first.
  const [dirty, setDirty] = useState(false);

  // Every link that leads away asks first: the editor's own back link and
  // the entries of the sidebar alike (finding S2PB-04). Reload and closing
  // the tab get the browser's question.
  const unsaved = useUnsavedChanges(dirty);

  useEffect(() => {
    (async () => {
      const res = await fetch("/api/platform/documentation/categories", {
        credentials: "include",
      });
      if (res.ok) {
        const data: Category[] = await res.json();
        setCats(data);
        setFields((f) =>
          f.categoryId || data.length === 0
            ? f
            : { ...f, categoryId: data[0].id },
        );
      }
    })();
  }, []);

  useEffect(() => {
    if (isNew) return;
    (async () => {
      try {
        const res = await fetch(
          `/api/platform/documentation/articles/${articleId}`,
          { credentials: "include" },
        );
        if (!res.ok) throw new Error("Artikel nicht gefunden");
        const a = await res.json();
        setFields({
          categoryId: a.categoryId,
          slug: a.slug,
          title: a.title,
          summary: a.summary ?? "",
          body: a.body ?? "",
          sortOrder: a.sortOrder ?? 0,
          published: !!a.published,
        });
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setLoading(false);
      }
    })();
  }, [articleId, isNew]);

  function update<K extends keyof ArticleFields>(key: K, v: ArticleFields[K]) {
    setDirty(true);
    setFields((f) => {
      const next = { ...f, [key]: v };
      if (isNew && key === "title" && !f.slug) next.slug = slugify(String(v));
      return next;
    });
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(
        isNew
          ? "/api/platform/documentation/articles"
          : `/api/platform/documentation/articles/${articleId}`,
        {
          method: isNew ? "POST" : "PUT",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(fields),
        },
      );
      if (!res.ok) {
        const b = await res.json().catch(() => ({}));
        throw new Error(b.error || "Speichern fehlgeschlagen");
      }
      const saved = await res.json();
      setDirty(false);
      if (isNew) {
        router.push(`/platform/documentation/${saved.id}`);
      } else {
        router.refresh();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!confirm(`Den Artikel „${fields.title}“ endgültig löschen? Er verschwindet von der öffentlichen Hilfeseite.`)) return;
    setDeleting(true);
    try {
      await fetch(`/api/platform/documentation/articles/${articleId}`, {
        method: "DELETE",
        credentials: "include",
      });
      setDirty(false);
      router.push("/platform/documentation");
    } finally {
      setDeleting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <Loader2 className="w-5 h-5 animate-spin text-[var(--color-on-surface-variant)]" />
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col">
      <header className="px-4 md:px-8 py-4 sm:py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)] flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href="/platform/documentation"
            aria-label="Zurück zur Dokumentation"
            className="w-8 h-8 pointer-coarse:w-11 pointer-coarse:h-11 inline-flex shrink-0 items-center justify-center rounded-md text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)] hover:text-[var(--color-on-surface)]"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div className="min-w-0">
            <h1 className="font-display text-lg sm:text-xl font-semibold text-[var(--color-on-surface)] truncate">
              {isNew ? "Neuer Artikel" : fields.title || "Artikel"}
            </h1>
            <p className="text-xs text-[var(--color-on-surface-variant)] truncate">
              {isNew ? "Inhalt verfassen" : `/dokumentation/${fields.slug}`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {!isNew && fields.published && (
            <Link
              href={`/dokumentation/${fields.slug}`}
              target="_blank"
              className="inline-flex items-center gap-1.5 pointer-coarse:min-h-11 text-xs pointer-coarse:text-base text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Vorschau
            </Link>
          )}
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setShowPreview((p) => !p)}
          >
            <Eye className="w-4 h-4" /> {showPreview ? "Ausblenden" : "Vorschau"}
          </Button>
          {!isNew && (
            <Button
              size="sm"
              variant="destructive"
              onClick={remove}
              disabled={deleting}
            >
              {deleting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Trash2 className="w-4 h-4" />
              )}
            </Button>
          )}
          <Button
            size="sm"
            onClick={save}
            disabled={saving || !fields.title || !fields.slug || !fields.categoryId}
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : "Speichern"}
          </Button>
        </div>
      </header>

      <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 w-full">
        {error && (
          <div className="max-w-4xl text-xs text-[var(--color-error)] bg-[var(--color-error-container)]/30 rounded-md px-3 py-2 mb-4">
            {error}
          </div>
        )}

        <div className={showPreview ? "grid lg:grid-cols-2 gap-6" : "max-w-4xl"}>
          <section
            className="bg-[var(--color-surface-container-lowest)] rounded-lg p-5 sm:p-6 space-y-5"
            style={{ boxShadow: "var(--shadow-ambient)" }}
          >
            <div className="grid md:grid-cols-2 gap-4">
              <Input
                label="Titel"
                value={fields.title}
                onChange={(e) => update("title", e.target.value)}
              />
              <Input
                label="Slug"
                value={fields.slug}
                onChange={(e) => update("slug", slugify(e.target.value))}
              />
            </div>

            <div className="grid md:grid-cols-3 gap-4 items-end">
              <Select
                label="Kategorie"
                value={fields.categoryId}
                onChange={(e) => update("categoryId", e.target.value)}
                options={cats.map((c) => ({ value: c.id, label: c.title }))}
              />
              <Input
                label="Sortierung"
                type="number"
                value={fields.sortOrder}
                onChange={(e) => update("sortOrder", Number(e.target.value) || 0)}
              />
              <label className="flex items-center gap-2 text-sm text-[var(--color-on-surface)] pb-2">
                <input
                  type="checkbox"
                  checked={fields.published}
                  onChange={(e) => update("published", e.target.checked)}
                />
                Veröffentlicht
              </label>
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-sm font-medium text-[var(--color-on-surface-variant)]">
                Kurzbeschreibung
              </label>
              <textarea
                value={fields.summary}
                onChange={(e) => update("summary", e.target.value)}
                rows={2}
                className="input-underline pointer-coarse:min-h-11 w-full py-2 text-sm pointer-coarse:text-base text-[var(--color-on-surface)] bg-transparent resize-y"
              />
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex items-baseline justify-between">
                <label className="text-sm font-medium text-[var(--color-on-surface-variant)]">
                  Inhalt (Markdown)
                </label>
                <button
                  type="button"
                  aria-expanded={showHint}
                  onClick={() => setShowHint((v) => !v)}
                  className="pointer-coarse:min-h-11 text-xs text-[var(--color-primary)] underline underline-offset-2 cursor-pointer"
                >
                  {showHint ? "Syntax-Hilfe ausblenden" : "Syntax-Hilfe"}
                </button>
              </div>
              {showHint && (
                <pre className="whitespace-pre-wrap text-xs leading-relaxed text-[var(--color-on-surface-variant)] font-mono">
                  {MARKDOWN_HINT}
                  {"\n\nTabellen werden nicht unterstützt; nutzen Sie stattdessen eine Liste."}
                </pre>
              )}
              <textarea
                value={fields.body}
                onChange={(e) => update("body", e.target.value)}
                rows={24}
                className="input-underline pointer-coarse:min-h-11 w-full py-2 text-sm pointer-coarse:text-base text-[var(--color-on-surface)] bg-transparent font-mono resize-y leading-relaxed"
                placeholder={MARKDOWN_HINT}
              />
            </div>
          </section>

          {showPreview && (
            <section
              className="bg-[var(--color-surface-container-lowest)] rounded-lg p-5 sm:p-8 space-y-5 overflow-hidden"
              style={{ boxShadow: "var(--shadow-ambient)" }}
            >
              <div>
                <p className="text-xs text-[var(--color-on-surface-variant)] mb-2">Vorschau</p>
                <h2 className="font-display text-2xl font-bold text-[var(--color-on-surface)]">
                  {fields.title || "Ohne Titel"}
                </h2>
                {fields.summary && (
                  <p className="text-[var(--color-on-surface-variant)] mt-2">
                    {fields.summary}
                  </p>
                )}
              </div>
              <div className="border-t border-[var(--color-surface-container)] pt-4">
                <DocContent source={fields.body} />
              </div>
            </section>
          )}
        </div>
      </main>

      <Modal
        open={unsaved.pendingHref !== null}
        onClose={unsaved.stay}
        title="Ungespeicherte Änderungen"
        className="max-w-md"
      >
        <p className="text-sm text-[var(--color-on-surface)] leading-relaxed">
          Der Artikel hat ungespeicherte Änderungen. Wenn Sie die Seite verlassen, gehen sie verloren.
        </p>
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={unsaved.stay}>
            Auf der Seite bleiben
          </Button>
          <Button variant="destructive" onClick={unsaved.leave}>
            Verwerfen und verlassen
          </Button>
        </div>
      </Modal>
    </div>
  );
}
