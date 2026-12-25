import Link from "next/link";

/**
 * Lightweight, XSS-safe renderer for the markdown-ish text that platform
 * admins write in the doc editor. Intentionally small - supports:
 *   # / ## / ###     headings
 *   - / *            bullets (consecutive lines become one list)
 *   1.               numbered lists
 *   > text           blockquotes
 *   ```              code blocks (fenced, no language)
 *   **bold**         inline bold
 *   *italic*         inline italic
 *   `code`           inline code
 *   [text](url)      links (absolute or /-relative only)
 *   ![text](/path)   a picture of this site, on a line of its own
 *   blank line       paragraph break
 *
 * All output is React — no dangerouslySetInnerHTML, so any user text is
 * escaped automatically. Unknown syntax falls back to plain text.
 */

type Block =
  | { kind: "h"; level: 1 | 2 | 3; text: string }
  | { kind: "p"; text: string }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; start: number; items: string[] }
  | { kind: "quote"; text: string }
  | { kind: "code"; text: string }
  | { kind: "image"; src: string; alt: string };

function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trimEnd();

    if (line.trim() === "") {
      i++;
      continue;
    }

    // Code fence
    if (line.trim().startsWith("```")) {
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        buf.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // skip closing fence
      blocks.push({ kind: "code", text: buf.join("\n") });
      continue;
    }

    const image = /^!\[([^\]]*)\]\((\/[^/\s)][^\s)]*)\)$/.exec(line.trim());
    if (image) {
      blocks.push({ kind: "image", alt: image[1], src: image[2] });
      i++;
      continue;
    }

    // Headings
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) {
      blocks.push({
        kind: "h",
        level: h[1].length as 1 | 2 | 3,
        text: h[2],
      });
      i++;
      continue;
    }

    // Blockquote
    if (line.startsWith(">")) {
      const buf: string[] = [line.replace(/^>\s?/, "")];
      i++;
      while (i < lines.length && lines[i].startsWith(">")) {
        buf.push(lines[i].replace(/^>\s?/, ""));
        i++;
      }
      blocks.push({ kind: "quote", text: buf.join(" ") });
      continue;
    }

    // Bulleted list
    if (/^[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^[-*]\s+/, ""));
        i++;
      }
      blocks.push({ kind: "ul", items });
      continue;
    }

    // Numbered list
    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      // A list goes on after a picture with the number that is written there.
      const start = parseInt(line, 10);
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\d+\.\s+/, ""));
        i++;
      }
      blocks.push({ kind: "ol", start, items });
      continue;
    }

    // Paragraph (until blank / block start)
    const buf: string[] = [line];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^(#{1,3}\s|[-*]\s|\d+\.\s|>|```)/.test(lines[i])
    ) {
      buf.push(lines[i].trimEnd());
      i++;
    }
    blocks.push({ kind: "p", text: buf.join(" ") });
  }

  return blocks;
}

const INLINE = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;

function renderInline(text: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  const re = new RegExp(INLINE.source, "g");

  while ((match = re.exec(text)) !== null) {
    if (match.index > last) {
      out.push(text.slice(last, match.index));
    }
    const tok = match[0];
    const key = out.length;

    if (tok.startsWith("**")) {
      out.push(<strong key={key}>{tok.slice(2, -2)}</strong>);
    } else if (tok.startsWith("`")) {
      out.push(
        <code
          key={key}
          className="rounded bg-[var(--color-surface-container-low)] px-1.5 py-0.5 font-mono text-[0.875em] text-[var(--color-on-surface)]"
        >
          {tok.slice(1, -1)}
        </code>,
      );
    } else if (tok.startsWith("[")) {
      const m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(tok)!;
      const [, label, href] = m;
      const safe = href.startsWith("/") || /^https?:\/\//i.test(href);
      if (safe) {
        const external = /^https?:\/\//i.test(href);
        out.push(
          external ? (
            <a
              key={key}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-[var(--color-primary)] underline underline-offset-4 transition-opacity hover:opacity-75"
            >
              {label}
            </a>
          ) : (
            <Link
              key={key}
              href={href}
              className="font-medium text-[var(--color-primary)] underline underline-offset-4 transition-opacity hover:opacity-75"
            >
              {label}
            </Link>
          ),
        );
      } else {
        out.push(label);
      }
    } else if (tok.startsWith("*")) {
      out.push(<em key={key}>{tok.slice(1, -1)}</em>);
    }

    last = match.index + tok.length;
  }

  if (last < text.length) out.push(text.slice(last));
  return out;
}

const HEADING_CLASS = {
  1: "pt-6 text-[1.75rem] font-extrabold leading-[1.15] tracking-[-0.022em] text-[var(--color-on-surface)] first:pt-0 lg:text-[2rem]",
  2: "pt-5 text-xl font-bold leading-tight tracking-[-0.01em] text-[var(--color-primary)] first:pt-0 lg:text-[1.375rem]",
  3: "pt-3 text-lg font-bold leading-snug text-[var(--color-on-surface)] first:pt-0",
} as const;
const HEADING_TAG = ["h2", "h3", "h4"] as const;

/**
 * The article page shows the article's title as the page's h1, so the
 * headings of the text start at h2. Which written level that is depends on
 * the text: an article that opens with its own title as `#` loses that line
 * and has `##` as its highest level left, another one starts its sections
 * with `#`. The highest level that is left becomes h2 and the others follow,
 * so no level is skipped under the h1. The look stays with the written level.
 */
export function DocContent({ source, title }: { source: string; title?: string }) {
  const blocks = parseBlocks(source);
  // Most articles open with their own title as a heading. The page has just
  // shown it, so it is not repeated.
  const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9äöüß]+/g, "");
  if (title && blocks[0]?.kind === "h" && plain(blocks[0].text) === plain(title)) blocks.shift();
  const top = blocks.reduce((min, b) => (b.kind === "h" && b.level < min ? b.level : min), 3);
  return (
    <div className="space-y-5 [overflow-wrap:anywhere]">
      {blocks.map((b, i) => {
        switch (b.kind) {
          case "h": {
            const Tag = HEADING_TAG[b.level - top];
            return (
              <Tag key={i} className={HEADING_CLASS[b.level]}>
                {renderInline(b.text)}
              </Tag>
            );
          }
          case "p":
            return <p key={i}>{renderInline(b.text)}</p>;
          case "ul":
            return (
              <ul key={i} className="list-disc space-y-1.5 pl-6 marker:text-[var(--color-outline-variant)]">
                {b.items.map((it, j) => (
                  <li key={j}>{renderInline(it)}</li>
                ))}
              </ul>
            );
          case "ol":
            return (
              <ol key={i} start={b.start} className="list-decimal space-y-1.5 pl-6">
                {b.items.map((it, j) => (
                  <li key={j}>{renderInline(it)}</li>
                ))}
              </ol>
            );
          case "quote":
            return (
              <blockquote key={i} className="pl-5 font-medium text-[var(--color-on-surface)]">
                {renderInline(b.text)}
              </blockquote>
            );
          case "image":
            return (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={i} src={b.src} alt={b.alt} loading="lazy" className="h-auto w-full max-w-sm rounded-md border border-[var(--color-outline-variant)]" />
            );
          case "code":
            return (
              <pre
                key={i}
                className="overflow-x-auto rounded-md bg-[var(--color-inverse-surface)] p-4 font-mono text-sm leading-relaxed text-[var(--color-inverse-on-surface)] [overflow-wrap:normal]"
              >
                <code>{b.text}</code>
              </pre>
            );
        }
      })}
    </div>
  );
}
