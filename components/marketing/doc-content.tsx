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
 *   blank line       paragraph break
 *
 * All output is React — no dangerouslySetInnerHTML, so any user text is
 * escaped automatically. Unknown syntax falls back to plain text.
 */

type Block =
  | { kind: "h"; level: 1 | 2 | 3; text: string }
  | { kind: "p"; text: string }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; items: string[] }
  | { kind: "quote"; text: string }
  | { kind: "code"; text: string };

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
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\d+\.\s+/, ""));
        i++;
      }
      blocks.push({ kind: "ol", items });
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
          className="px-1.5 py-0.5 rounded-sm bg-[var(--color-surface-container-high)] text-[0.9em] font-mono"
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
              className="text-[var(--color-primary)] hover:underline"
            >
              {label}
            </a>
          ) : (
            <Link
              key={key}
              href={href}
              className="text-[var(--color-primary)] hover:underline"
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

export function DocContent({ source }: { source: string }) {
  const blocks = parseBlocks(source);
  return (
    <div className="space-y-5">
      {blocks.map((b, i) => {
        switch (b.kind) {
          case "h":
            if (b.level === 1)
              return (
                <h1
                  key={i}
                  className="font-display text-3xl font-bold text-[var(--color-on-surface)] mt-8 first:mt-0"
                >
                  {renderInline(b.text)}
                </h1>
              );
            if (b.level === 2)
              return (
                <h2
                  key={i}
                  className="font-display text-2xl font-bold text-[var(--color-on-surface)] mt-8 first:mt-0"
                >
                  {renderInline(b.text)}
                </h2>
              );
            return (
              <h3
                key={i}
                className="font-display text-lg font-semibold text-[var(--color-on-surface)] mt-6 first:mt-0"
              >
                {renderInline(b.text)}
              </h3>
            );
          case "p":
            return (
              <p
                key={i}
                className="text-[var(--color-on-surface-variant)] leading-relaxed"
              >
                {renderInline(b.text)}
              </p>
            );
          case "ul":
            return (
              <ul key={i} className="list-disc pl-6 space-y-1.5">
                {b.items.map((it, j) => (
                  <li
                    key={j}
                    className="text-[var(--color-on-surface-variant)] leading-relaxed"
                  >
                    {renderInline(it)}
                  </li>
                ))}
              </ul>
            );
          case "ol":
            return (
              <ol key={i} className="list-decimal pl-6 space-y-1.5">
                {b.items.map((it, j) => (
                  <li
                    key={j}
                    className="text-[var(--color-on-surface-variant)] leading-relaxed"
                  >
                    {renderInline(it)}
                  </li>
                ))}
              </ol>
            );
          case "quote":
            return (
              <blockquote
                key={i}
                className="pl-4 border-l-2 border-[var(--color-primary)]/40 italic text-[var(--color-on-surface-variant)]"
              >
                {renderInline(b.text)}
              </blockquote>
            );
          case "code":
            return (
              <pre
                key={i}
                className="bg-[var(--color-surface-container-high)] rounded-md p-4 overflow-x-auto text-sm font-mono text-[var(--color-on-surface)]"
              >
                <code>{b.text}</code>
              </pre>
            );
        }
      })}
    </div>
  );
}
