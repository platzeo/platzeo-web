/**
 * The plain-text part of a mail, derived from its HTML.
 *
 * Every mail of this app is written as HTML (lib/email/templates.ts). A mail
 * without a text part is shown empty by text-only clients and screen readers
 * of some clients, and spam filters count it against the sender. This turns
 * the HTML the templates produce into readable text: one line per paragraph
 * and table row, links written out, entities decoded.
 *
 * It is not a general HTML converter. It knows the few elements the
 * templates use.
 */

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  middot: "·",
  hellip: "…",
  euro: "€",
  auml: "ä",
  ouml: "ö",
  uuml: "ü",
  Auml: "Ä",
  Ouml: "Ö",
  Uuml: "Ü",
  szlig: "ß",
  eacute: "é",
  egrave: "è",
  agrave: "à",
  bdquo: "„",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’",
  copy: "©",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === "#") {
      const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED[name] ?? whole;
  });
}

export function htmlToText(html: string): string {
  let text = html;
  // What never belongs to the text: comments (Outlook's conditional tables),
  // the head with its style sheet, images (the logo's alt text says nothing).
  text = text.replace(/<!--[\s\S]*?-->/g, "");
  text = text.replace(/<head[\s\S]*?<\/head>/gi, "");
  text = text.replace(/<(style|script)[\s\S]*?<\/\1>/gi, "");
  text = text.replace(/<img\b[^>]*>/gi, "");

  // Links: "label (address)". A link whose label is the address, a phone
  // number or an e-mail address is written once.
  text = text.replace(/<a\b[^>]*?href\s*=\s*"([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_whole, href: string, inner: string) => {
    const label = decodeEntities(inner.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    const address = decodeEntities(href).trim();
    if (!label) return "";
    if (!address || address === "#" || /^(tel|mailto):/i.test(address)) return label;
    if (label === address || label === address.replace(/^https?:\/\//, "")) return address;
    return `${label}: ${address}`;
  });

  // Whitespace of the source means nothing; the elements below make the lines.
  text = text.replace(/\s+/g, " ");
  text = text.replace(/<br\s*\/?>/gi, "\n");
  text = text.replace(/<\/(h[1-6]|table)>/gi, "\n\n");
  text = text.replace(/<\/(p|div|tr|li)>/gi, "\n");
  text = text.replace(/<[^>]+>/g, "");
  text = decodeEntities(text);

  const lines = text.split("\n").map((line) => line.replace(/[ \t ]+/g, " ").trim());
  const out: string[] = [];
  for (const line of lines) {
    // At most one empty line in a row, none at the start.
    if (line === "" && (out.length === 0 || out[out.length - 1] === "")) continue;
    out.push(line);
  }
  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return out.join("\n") + "\n";
}
