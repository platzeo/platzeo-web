/**
 * A name must show something (finding V2M-D7): characters that take no room
 * are not a name, a real name that contains one is.
 */
import { describe, expect, it } from "vitest";
import { hasVisibleCharacter } from "@/lib/visible-text";

describe("hasVisibleCharacter", () => {
  it.each([
    ["nothing", ""],
    ["blanks", "   "],
    ["a tab and a line break", "\t\n"],
    ["a no-break space", " "],
    ["a zero-width space", "​"],
    ["a zero-width joiner and a word joiner", "‍⁠"],
    ["a byte-order mark", "﻿"],
    ["a soft hyphen", "­"],
    ["blanks and zero-width spaces", " ​ ​"],
    ["a left-to-right mark", "‎"],
    ["the Hangul filler", "ㅤ"],
    ["the halfwidth Hangul filler", "ﾠ"],
    ["the braille blank", "⠀"],
    ["a combining accent on its own", "́"],
    ["a variation selector on its own", "️"],
  ])("%s shows nothing", (_what, text) => {
    expect(hasVisibleCharacter(text)).toBe(false);
  });

  it.each([
    ["a name", "Tablet Tresen"],
    ["one letter", "a"],
    ["a digit", "7"],
    ["a name with a zero-width space inside", "Tab​let"],
    ["an emoji", "\u{1F4F1}"],
    ["an emoji sequence with a joiner", "\u{1F468}‍\u{1F373}"],
    ["CJK", "厨房"],
    ["a letter with a combining accent", "é"],
    ["a dash", "-"],
  ])("%s shows something", (_what, text) => {
    expect(hasVisibleCharacter(text)).toBe(true);
  });
});
