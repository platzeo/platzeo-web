/**
 * Heading levels of a help article (finding V2A-104): the page shows the
 * title as h1, so the article's own headings start at h2 whichever level the
 * author wrote first, and no level is skipped.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DocContent } from "@/components/marketing/doc-content";

const tags = (source: string, title?: string) =>
  [...renderToStaticMarkup(createElement(DocContent, { source, title })).matchAll(/<(h[1-6])[ >]/g)].map((m) => m[1]);

describe("DocContent headings", () => {
  it("starts the sections at h2 when the first heading repeats the title and is dropped", () => {
    const source = "# Tisch-Status\n\nText\n\n## Farben\n\nText\n\n### Im Raumplan\n\nText\n\n## Aktionen";
    expect(tags(source, "Tisch-Status")).toEqual(["h2", "h3", "h2"]);
  });

  it("keeps an opening heading that is not the title as h2 with its sections below", () => {
    const source = "# Willkommen\n\nText\n\n## Registrieren\n\n### Passwort";
    expect(tags(source, "Account anlegen")).toEqual(["h2", "h3", "h4"]);
  });

  it("does the same in the editor's preview, which has no title", () => {
    expect(tags("## Nur Abschnitte\n\n### Darunter")).toEqual(["h2", "h3"]);
    expect(tags("### Ganz unten")).toEqual(["h2"]);
  });

  it("keeps the look of the written level", () => {
    const out = renderToStaticMarkup(createElement(DocContent, { source: "# T\n\n## Abschnitt", title: "T" }));
    expect(out).toMatch(/<h2 class="[^"]*text-xl[^"]*">Abschnitt<\/h2>/);
  });
});
