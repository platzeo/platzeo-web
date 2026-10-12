export interface ProgramUnitSource {
  mode: "stamp" | "points";
  unitNameSingular: string | null;
  unitNamePlural: string | null;
}

const MODE_DEFAULTS = {
  stamp: { singular: "Stempel", plural: "Stempel" },
  points: { singular: "Punkt", plural: "Punkte" },
} as const;

export function unitSingular(p: ProgramUnitSource): string {
  return p.unitNameSingular?.trim() || MODE_DEFAULTS[p.mode].singular;
}

export function unitPlural(p: ProgramUnitSource): string {
  return p.unitNamePlural?.trim() || MODE_DEFAULTS[p.mode].plural;
}

/** Choose singular or plural based on a count. */
export function unitLabel(p: ProgramUnitSource, count: number): string {
  return count === 1 ? unitSingular(p) : unitPlural(p);
}

/** "3 Stempel", "1 Stern", "42 Sterne" etc. */
export function formatUnits(p: ProgramUnitSource, count: number): string {
  return `${count} ${unitLabel(p, count)}`;
}

/**
 * The count after "ab" (dative): "ab 1 Punkt", "ab 100 Punkten", "ab 5
 * Stempeln", "ab 100 Seemeilen". A German plural takes an -n in the dative
 * unless it ends in -n or -s already ("Seemeilen", "Coins").
 */
export function unitLabelDative(p: ProgramUnitSource, count: number): string {
  if (count === 1) return unitSingular(p);
  return dativePlural(unitPlural(p));
}

/**
 * A German plural in the dative, as after "ab" and "von": "Punkten",
 * "Stempeln", "Mühlrädern"; "Seemeilen" and "Coins" stay as they are.
 */
export function dativePlural(plural: string): string {
  return /[ns]$/i.test(plural) ? plural : `${plural}n`;
}

/** "1 Punkt", "100 Punkten": the count with its unit after "ab". */
export function formatUnitsDative(p: ProgramUnitSource, count: number): string {
  return `${count} ${unitLabelDative(p, count)}`;
}
