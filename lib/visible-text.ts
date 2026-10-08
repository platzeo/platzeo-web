/**
 * Does a text show anything?
 *
 * A name that is only blanks is refused everywhere by `trim()`. A name made
 * of characters that take no room is not: a zero-width space or joiner, a
 * word joiner, a byte-order mark, a soft hyphen, a direction mark, or one of
 * the letters that are defined as blank (the Hangul fillers, the braille
 * blank). Such a name looks empty in every list (finding V2M-D7).
 *
 * One check for all of them, to be used wherever a name must be readable.
 * It does not change the text: a real name with a joiner inside (emoji
 * sequences and several scripts need them) stays as it was typed.
 */

// Everything that draws nothing: white space and separators, control and
// format characters, marks that only combine with a letter before them, and
// the blank letters.
const DRAWS_NOTHING = /[\s\p{Z}\p{Cc}\p{Cf}\p{Mn}\p{Me}ᅟᅠㅤﾠ⠀᠎]/gu;

export function hasVisibleCharacter(text: string): boolean {
  return text.replace(DRAWS_NOTHING, "") !== "";
}
