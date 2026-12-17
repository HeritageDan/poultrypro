export type CostType = 'direct' | 'overhead' | 'capital';
export interface Expense { amount: number; type: CostType; usefulLifeDays?: number; residual?: number; allocatedDays?: number }

/** Capital items are never expensed in full: only straight-line depreciation for days in use counts. */
export function capitalAllocation(e: Expense): number {
  if (e.type !== 'capital' || !e.usefulLifeDays || !e.allocatedDays) return 0;
  const perDay = (e.amount - (e.residual ?? 0)) / e.usefulLifeDays;
  return Math.round(Math.min(perDay * e.allocatedDays, e.amount - (e.residual ?? 0)));
}
export function totalBatchCost(expenses: Expense[]): { direct: number; overhead: number; depreciation: number; total: number } {
  let direct = 0, overhead = 0, depreciation = 0;
  for (const e of expenses) {
    if (e.type === 'direct') direct += e.amount;
    else if (e.type === 'overhead') overhead += e.amount;
    else depreciation += capitalAllocation(e);
  }
  return { direct, overhead, depreciation, total: direct + overhead + depreciation };
}
