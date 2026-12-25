// Apart from lib/table-state.ts, which brings the availability rules of the
// server: the live plan needs only this.

/** Every table a reservation uses: its own and the ones combined with it. */
export function reservationTableIds(
  res: { tableId?: string | null; combinedTableIds?: unknown } | null | undefined,
): string[] {
  if (!res) return [];
  const combined = Array.isArray(res.combinedTableIds) ? (res.combinedTableIds as string[]) : [];
  return [...new Set([...(res.tableId ? [res.tableId] : []), ...combined])];
}
