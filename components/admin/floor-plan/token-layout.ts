// What is written on a table at the size it is drawn. At fit zoom on a
// tablet a two-seater is 33 × 24 px, on a phone 24 × 17 px: the name and a
// second line (the seats, or the minutes of the timer) do not both fit, and
// stacked anyway they pushed each other onto the border.

export type TokenTextInput = {
  /** Drawn size of the table. */
  wPx: number;
  hPx: number;
  round: boolean;
  /** Characters in the second line ("2–4P", "25′", "+117′"). */
  subLength: number;
  /** The table's timer: none, a slot that is running, or one that is over. */
  timer: "none" | "running" | "overtime";
};

export type TokenText = {
  /** Font size of the name. */
  nameSize: number;
  /** Font size of the second line. */
  subSize: number;
  /**
   * Where the second line goes: under the name, below the table (the
   * minutes of a timer when the table is too small for them), or nowhere.
   * Whether there is room below the table is the caller's to check.
   */
  sub: "inside" | "below" | "none";
  /** Space between the two lines when both are inside. */
  gap: number;
  /** Draw the timer's progress ring along the border. */
  ring: boolean;
  /** Width of that ring. */
  ringWidth: number;
};

const BORDER = 2;
// Average width of a character of these short labels, in em.
const CHAR_EM = 0.6;

/** Estimated width of a second line of `length` characters at `size` px. */
export function subTextWidth(length: number, size: number): number {
  return length * CHAR_EM * size;
}
// Below this the minutes leave: next to a table this small their label
// would be larger than the table and its neighbours' names.
const MIN_FOR_MINUTES = 10;

/**
 * True when two centred lines of `height` in total, the second one `width`
 * wide, stay clear of the border. `pad` is what the border (and the ring)
 * take on every side. On a round table the corners of the second line have
 * to stay inside the circle.
 */
function fits(input: TokenTextInput, height: number, width: number, pad: number): boolean {
  const { wPx, hPx, round } = input;
  if (height > hPx - 2 * pad || width > wPx - 2 * pad) return false;
  if (!round) return true;
  const radius = Math.min(wPx, hPx) / 2 - pad;
  return (width / 2) ** 2 + (height / 2) ** 2 <= radius ** 2;
}

export function tokenTextLayout(input: TokenTextInput): TokenText {
  const { hPx, wPx, timer, subLength } = input;
  const smaller = Math.min(wPx, hPx);
  const nameSize = Math.max(9, smaller * 0.18);
  const ringWidth = Math.max(2, smaller * 0.05);

  if (timer === "none") {
    const subSize = Math.max(8, nameSize * 0.78);
    const inside = fits(input, nameSize + 2 + subSize, subTextWidth(subLength, subSize), BORDER);
    return { nameSize, subSize, sub: inside ? "inside" : "none", gap: 2, ring: false, ringWidth };
  }

  // A party that has overstayed gets its minutes larger.
  const subSize = timer === "overtime" ? Math.max(10, nameSize) : Math.max(9, nameSize * 0.78);
  const subWidth = subTextWidth(subLength, subSize);
  const ringPad = BORDER + 1 + ringWidth;
  if (fits(input, nameSize + 2 + subSize, subWidth, ringPad)) {
    return { nameSize, subSize, sub: "inside", gap: 2, ring: true, ringWidth };
  }
  // Too small for all three: the minutes say more than the ring.
  if (fits(input, nameSize + 1 + subSize, subWidth, BORDER)) {
    return { nameSize, subSize, sub: "inside", gap: 1, ring: false, ringWidth };
  }
  // The name keeps the table, the minutes stand below it. The ring stays
  // while the name is clear of it.
  const ring = hPx - 2 * ringPad >= nameSize;
  return { nameSize, subSize, sub: smaller >= MIN_FOR_MINUTES ? "below" : "none", gap: 0, ring, ringWidth };
}

/** Width of a name in em, by its letters: "Stammtisch" is not ten times an "m". */
export function nameWidth(name: string): number {
  let em = 0;
  for (const c of name) {
    em += /[ijl.,:;'|!\u2019]/.test(c) ? 0.34 : /[frt \-()/]/.test(c) ? 0.46 : /[mwMW@]/.test(c) ? 0.98 : /[A-ZÄÖÜ0-9&]/.test(c) ? 0.74 : 0.64;
  }
  return em;
}

/** The ways a name can stand: on one line, or broken after a space or a hyphen. */
function waysToWrite(name: string): string[][] {
  const words = name.trim().split(/(?<=-)|\s+/).filter(Boolean);
  const join = (part: string[]) => part.reduce((line, word) => (line === "" || line.endsWith("-") ? line + word : `${line} ${word}`), "");
  const ways = [[join(words)]];
  for (let i = 1; i < words.length; i++) {
    ways.push([join(words.slice(0, i)), join(words.slice(i))]);
    for (let j = i + 1; j < words.length; j++) ways.push([join(words.slice(0, i)), join(words.slice(i, j)), join(words.slice(j))]);
  }
  return ways;
}

/** Under this nobody reads a name; what does not fit then is cut. */
const SMALLEST_NAME = 5;
const NAME_SPACE = 3;

export type NameText = {
  lines: string[];
  size: number;
  /** Not even the smallest size fits: the name is cut to this width. */
  cutTo?: number;
};

/**
 * The name inside its table: as large as `size` where it fits, else broken
 * into lines or written smaller, whichever is larger. `below` is the height
 * of what stands under it (a second line, an icon above counts the same).
 * On a round table every corner of a line stays inside the circle.
 */
export function fitName(
  name: string,
  box: { wPx: number; hPx: number; round: boolean },
  size: number,
  below = 0,
): NameText {
  const w = box.wPx - 2 * NAME_SPACE;
  const h = box.hPx - 2 * NAME_SPACE;
  const radius = Math.min(w, h) / 2;
  const inside = (lines: string[], at: number) => {
    const total = lines.length * at + below;
    if (total > h) return false;
    return lines.every((line, i) => {
      const half = (nameWidth(line) * at) / 2;
      if (2 * half > w) return false;
      if (!box.round) return true;
      const top = i * at - total / 2;
      return half ** 2 + Math.max(Math.abs(top), Math.abs(top + at)) ** 2 <= radius ** 2;
    });
  };
  let best: NameText | null = null;
  for (const lines of waysToWrite(name)) {
    for (let at = size; at >= SMALLEST_NAME; at -= 0.5) {
      if (!inside(lines, at)) continue;
      // A line more has to make it clearly larger.
      if (!best || at > best.size * 1.15) best = { lines, size: at };
      break;
    }
  }
  if (best) return best;
  const reach = (SMALLEST_NAME + below) / 2;
  const cutTo = box.round ? Math.min(w, 2 * Math.sqrt(Math.max(0, radius ** 2 - reach ** 2))) : w;
  return { lines: [name], size: SMALLEST_NAME, cutTo: Math.max(0, cutTo) };
}
