/**
 * Which tables can be pushed together, and for how many guests.
 *
 * The tables say it themselves: `combinableWith` names the partners and
 * `combiSeatsLost` the seats that go when two of them meet. The table
 * pickers of the admin show these combinations and the online booking gives
 * them away, so a guest gets every arrangement staff could make.
 *
 * Pure: no database.
 */
import type { tables } from "@/lib/db/schema";

export type CombinableTable = Pick<
  typeof tables.$inferSelect,
  "id" | "minCapacity" | "maxCapacity" | "combinableWith" | "combiSeatsLost"
>;

export interface TableCombination<T> {
  /** Two or three tables; every one can be combined with every other. */
  tables: T[];
  minCapacity: number;
  maxCapacity: number;
}

/**
 * Every pair and every group of three among `all`. Two tables go together
 * when both name each other. Leave out the tables that cannot be used
 * (maintenance, not online) before.
 */
export function tableCombinations<T extends CombinableTable>(all: readonly T[]): TableCombination<T>[] {
  const position = new Map(all.map((t, i) => [t.id, i]));
  // Per table the partners behind it in the list, so each group comes once.
  const partners = all.map((table, i) => {
    const out: number[] = [];
    for (const id of new Set(table.combinableWith ?? [])) {
      const j = position.get(id);
      if (j !== undefined && j > i && all[j].combinableWith?.includes(table.id)) out.push(j);
    }
    return out.sort((a, b) => a - b);
  });
  const linked = partners.map((list) => new Set(list));
  const lost = (a: T, b: T) => (a.combiSeatsLost?.[b.id] ?? 0) + (b.combiSeatsLost?.[a.id] ?? 0);

  const out: TableCombination<T>[] = [];
  const add = (group: T[], seatsLost: number) =>
    out.push({
      tables: group,
      minCapacity: Math.max(1, group.reduce((sum, t) => sum + t.minCapacity, 0) - seatsLost),
      maxCapacity: group.reduce((sum, t) => sum + t.maxCapacity, 0) - seatsLost,
    });

  all.forEach((a, i) => {
    partners[i].forEach((j, at) => {
      const b = all[j];
      add([a, b], lost(a, b));
      for (const k of partners[i].slice(at + 1)) {
        if (!linked[j].has(k)) continue;
        const c = all[k];
        add([a, b, c], lost(a, b) + lost(a, c) + lost(b, c));
      }
    });
  });
  return out;
}

/** The combinations for a party of `partySize`, the smallest first, then the one with fewer tables. */
export function fittingCombinations<T extends CombinableTable>(
  combinations: readonly TableCombination<T>[],
  partySize: number,
): TableCombination<T>[] {
  return combinations
    .filter((c) => c.minCapacity <= partySize && c.maxCapacity >= partySize)
    .sort(
      (a, b) =>
        a.maxCapacity - b.maxCapacity || a.tables.length - b.tables.length || a.minCapacity - b.minCapacity,
    );
}
