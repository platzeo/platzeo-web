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
