import type { Tool } from "./types";

function labelFor(t: "wall" | "divider" | "area") {
  if (t === "wall") return "Wand";
  if (t === "divider") return "Trennlinie";
  return "Bereich";
}

/**
 * The line that says what the current tool expects. With a mouse it names
 * clicks and keys; on a finger-first device it names taps and the buttons
 * that stand in for Enter and Esc.
 */
export function toolHint(
  tool: Tool,
  draftType: "wall" | "divider" | "area" | null,
  draftPoints: number,
  coarse: boolean,
): string | null {
  if (draftType && draftPoints === 0) {
    return coarse
      ? `${labelFor(draftType)}: Tippen Sie auf den Startpunkt.`
      : `${labelFor(draftType)}: Klicken Sie auf den Startpunkt · Esc bricht ab`;
  }
  if (draftType) {
    if (coarse) {
      const finish = draftType === "area"
        ? "Doppeltipp, Tipp auf den Startpunkt oder „Fertig“ beendet"
        : "Doppeltipp oder „Fertig“ beendet";
      return `${labelFor(draftType)}: weiter tippen · ${finish}`;
    }
    const finish = draftType === "area"
      ? "Doppelklick, Enter oder Klick auf den Startpunkt beendet"
      : "Doppelklick, Enter oder Rechtsklick beendet";
    return `${labelFor(draftType)}: weiter klicken · ${finish} · Shift = 0/45/90° · Esc bricht ab`;
  }
  const press = coarse ? "Tippen" : "Klicken";
  if (tool === "door") return `Tür: ${press} Sie auf die Stelle, an der sie stehen soll.`;
  if (tool === "label") return `Beschriftung: ${press} Sie auf die Stelle, an der sie stehen soll.`;
  if (tool === "eraser") return `Radiergummi: ${press} Sie auf das Element, das Sie löschen möchten.`;
  return null;
}

