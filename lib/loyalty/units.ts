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
